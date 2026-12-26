import type { DocumentData, Firestore } from 'firebase-admin/firestore';
import { digest, openDatabase, type DB } from '../db.ts';
import { parseContributionInput } from '../contributions.ts';
import { validateChangeSet } from '../prepush-input.ts';
import { redact } from '../scanner.ts';
import { firebaseAccountId, syntheticAccounts } from './identity.ts';
import { restoreSnapshot } from './snapshot.ts';
import type { Workspace } from '../../shared/types.ts';

type Row = Record<string, string | number | bigint | Uint8Array | null>;
const indexedId = (value:unknown) => {
  if(typeof value!=='string'||!firebaseAccountId.test(value))throw new Error('Unexpected legacy record ID.');
  return value;
};
const key=(row:Row,column='id')=>indexedId(row[column]);
const json=(value:unknown):unknown=>JSON.parse(String(value));
const maxDocuments=440;
const maxBytes=6*1024*1024;
const maxRecord=800*1024;

function collectionData(db:DB) {
  const rows=(table:string)=>db.prepare('SELECT * FROM '+table).all() as Row[];
  const documents=new Map<string,DocumentData>();
  let bytes=0;
  function put(path:string,data:DocumentData) {
    const size=Buffer.byteLength(JSON.stringify(data));
    bytes+=size+Buffer.byteLength(path);
    if(documents.has(path))throw new Error('Duplicate operational document in the migration.');
    if(documents.size>=maxDocuments||bytes>maxBytes||size>maxRecord)
      throw new Error('The synthetic promotion exceeds the atomic document or data budget. The encrypted snapshot is retained.');
    documents.set(path,data);
  }
  function get(path:string) {
    const row=documents.get(path);
    if(!row)throw new Error('The native projection contains an unresolved relationship.');
    return row;
  }
  const organization=rows('workspaces');
  const memberships=rows('memberships');
  const users=syntheticAccounts(db) as Row[];
  const userDetails=rows('users');
  for(const u of userDetails){
    const user=key(u);
    put('accounts/'+user,{id:user,email:u.email,username:u.username,name:u.name,avatar:u.avatar,bio:u.bio,github:u.github,birthDate:u.birthDate});
    if(typeof u.username!=='string'||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(u.username))throw new Error('Invalid legacy username.');
    put('usernames/'+u.username,{uid:user});
  }
  for(const row of organization) {
    const w=key(row);
    put('workspaces/'+w,{id:w,name:row.name,kind:row.kind});
  }
  for(const row of memberships) {
    const w=key(row,'workspaceId'), user=key(row,'userId');
    const ws=get('workspaces/'+w) as Omit<Workspace,'role'>;
    get('accounts/'+user);
    put('workspaces/'+w+'/members/'+user,{userId:user,role:row.role});
    put('accounts/'+user+'/workspaces/'+w,{...ws,role:row.role});
  }

  const scanRefs=new Map<string,string>();
  const findingRefs=new Map<string,string>();
  const copyRefs=new Map<string,string>();
  const reviewRefs=new Map<string,string>();
  const draftRefs=new Map<string,string>();
  const scanRows=rows('scans');
  const repoBindings=new Map(rows('github_app_repositories').map(row=>[key(row,'repositoryId'),row]));
  for(const row of rows('repositories')){
    const ref='workspaces/'+key(row,'workspaceId');
    get(ref);
    const repoId=key(row);
    const binding=repoBindings.get(repoId);
    put(ref+'/repositories/'+repoId,{id:repoId,name:row.name,kind:row.kind,...(binding?{integration:'app'}:{})});
    put(ref+'/repositoryNames/'+digest(String(row.name).toLowerCase()),{id:repoId});
    if(binding)put(ref+'/privateGitHubRepositories/'+repoId,binding);
  }
  for(const row of scanRows){
    const {workspaceId: _workspaceId, scanKey: _scanKey,requestHash: _requestHash,context,...fields}=row;
    const ref='workspaces/'+key(row,'workspaceId');
    get(ref);
    const path=ref+'/scans/'+key(row);
    const interrupted=fields.state==='scanning';
    put(path,{...fields,source:redact(String(fields.source)),privateUserId:fields.privateUserId??'',context:context?json(context):null,
      ...(interrupted?{state:'failed',outcome:null,failure:'Interrupted on the legacy backend before promotion.'}:{})});
    scanRefs.set(key(row),path);
  }
  const related=(index:Map<string,string>,id:string)=>{
    const result=index.get(id);
    if(!result)throw new Error('The native projection contains an unresolved record reference.');
    return result;
  };
  for(const row of rows('findings')){
    const {scanId,...fields}=row;
    const path=related(scanRefs,indexedId(scanId))+'/findings/'+key(row);
    put(path,{...fields,evidence:redact(String(fields.evidence))});
    findingRefs.set(key(row),path);
  }
  for(const row of rows('reviews')){
    const actor=get('accounts/'+key(row,'userId'));
    const {findingId,userId: _userId,...fields}=row;
    put(related(findingRefs,indexedId(findingId))+'/reviews/'+row.version,{...fields,actor:actor.username});
  }
  for(const row of rows('working_copies')){
    const {userId,...copy}=row;
    const path=related(scanRefs,key(row,'scanId'))+'/copies/'+indexedId(userId);
    put(path,{...copy,source:redact(String(copy.source))});
    copyRefs.set(key(row),path);
  }
  for(const row of rows('checkpoint_versions')){
    const path=related(copyRefs,key(row,'copyId'));
    const parent=get(path);
    put(path+'/checkpoints/'+row.version,{id:parent.id,scanId:parent.scanId,source:redact(String(row.source)),version:row.version,updatedAt:row.updatedAt});
  }
  for(const row of rows('privileged_audit')){
    put('workspaces/'+key(row,'workspaceId')+'/audit/'+key(row),{actor:row.actorId,action:row.action,target:row.subjectId,createdAt:row.at});
  }
  for(const row of rows('github_app_grants')){
    const ref='workspaces/'+key(row,'workspaceId');
    const user=key(row,'userId');
    get(ref+'/members/'+user);
    // Preserve the original sealed grant and generation for custody. The provider bridge stays disabled.
    put(ref+'/privateGitHubGrants/'+user,{...row,authorization:'reauthorize'});
  }
  for(const row of rows('studio_executions')){
    const {proposalSource: _proposalSource,...fields}=row;
    const ref='workspaces/'+key(row,'workspaceId')+'/members/'+key(row,'userId');
    get(ref);
    related(scanRefs,key(row,'scanId'));
    put(ref+'/studioExecutionHistory/'+key(row),{...fields,stdout:redact(String(row.stdout)),stderr:redact(String(row.stderr)),
      historical:true,status:row.status==='running'?'unavailable':row.status});
  }

  for(const row of rows('prepush_reviews')){
    const ref='workspaces/'+key(row,'workspaceId')+'/members/'+key(row,'userId');
    get(ref);
    const path=ref+'/prepush/'+key(row);
    const input=validateChangeSet(json(row.input));
    put(path,{id:row.id,createdAt:row.createdAt,repository:input.repository,input});
    reviewRefs.set(key(row),path);
  }
  for(const [table,sub] of [['prepush_review_scans','scans'],['prepush_marks','marks'],['prepush_proposals','proposals']] as const){
    for(const row of rows(table)){
      const path=related(reviewRefs,key(row,'reviewId'));
      put(path+'/'+sub+'/'+(sub==='proposals'?key(row):digest(String(row.path))),sub==='proposals'?{...row,source:redact(String(row.source))}:row);
    }
  }
  for(const row of rows('contribution_drafts')){
    const ref='workspaces/'+key(row,'workspaceId')+'/members/'+key(row,'userId');
    get(ref);
    const path=ref+'/contributionDrafts/'+key(row);
    const saved=json(row.payload) as {input:unknown;evidence:string};
    const input=parseContributionInput(saved.input);
    put(path,{id:row.id,version:row.version,updatedAt:row.updatedAt,input,history:[],evidence:redact(saved.evidence??'')});
    draftRefs.set(key(row),path);
  }
  const outcomes=new Set(['published','rejected','uncertain','superseded','failed','invalidated','conflict','unknown']);
  for(const [table,index,parent,kind] of [
    ['contribution_publications',draftRefs,'draftId','contribution'],
    ['prepush_publications',reviewRefs,'reviewId','commit'],
  ] as const){
    for(const row of rows(table)){
      const path=related(index,key(row,parent));
      const sourceState=String(row.state);
      // Historical records have no runnable approval, payload, or provider token.
      const result=row.result?json(row.result) as Record<string,unknown>:null;
      const safeResult=result?Object.fromEntries(Object.entries(result)
        .filter(([name,value])=>['url','sha','author','number'].includes(name)&&
          (typeof value==='string'&&value.length<=240&&redact(value)===value||typeof value==='number'))):null;
      const payload=json(row.payload) as Record<string,unknown>;
      const repository=String(kind==='commit'?row.repository:payload.repository??'');
      put(path.split('/').slice(0,4).join('/')+'/publicationHistory/'+key(row),{
        id:row.id,kind,parentId:row[parent],repository:redact(repository),state:outcomes.has(sourceState)?sourceState:'archived',
        sourceState,createdAt:row.createdAt,result:safeResult,historical:true});
    }
  }
  put('metrics/activity',{accounts:users.length,organizations:organization.filter(row=>row.kind==='organization').length,scans:scanRows.length});
  return documents;
}

export async function promoteSnapshot(firestore:Firestore,run:string,key:Buffer,namespace:string) {
  if(process.env.GCLOUD_PROJECT!=='demo-codesentinel'||!/^127\.0\.0\.1:\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST??'')||
    !/^promoted-[a-z0-9-]{5,42}$/.test(namespace)||process.env.GOOGLE_APPLICATION_CREDENTIALS)throw new Error('Choose a fresh, isolated emulator promotion namespace.');
  const scratch=openDatabase(':memory:');
  try{
    await restoreSnapshot(firestore,run,key,scratch);
    const documents=collectionData(scratch);
    const root=firestore.collection('operational').doc(namespace);
    const manifest={status:'promoted',source:run,documents:documents.size,completedAt:new Date()};
    const batch=firestore.batch();
    batch.create(root,manifest);
    for(const [path,value] of documents)batch.create(root.firestore.doc(root.path+'/'+path),value);
    await batch.commit();
    return {namespace,documents:manifest.documents,source:run};
  }finally{scratch.close();}
}
