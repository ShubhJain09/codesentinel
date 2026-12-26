import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { FieldValue } from 'firebase-admin/firestore';
import type { DocumentReference, Firestore, Transaction } from 'firebase-admin/firestore';
import { accountFor, digest, id, now, type DB } from '../db.ts';
import { parseProfile } from '../accounts.ts';
import { parseContributionInput } from '../contributions.ts';
import type { ContributionDraft } from '../../shared/contributions.ts';
import { applyGitPatch, validateChangeSet } from '../prepush-input.ts';
import { languages, redact, runScanner, ScanFailure, SEMGREP_VERSION, validSource } from '../scanner.ts';
import { body, check, field, HttpError, limiter, normalizedEmail, normalizedUsername, requestSession, validPassword } from '../security.ts';
import { applicationIdForFirebase, firebaseAccountId, type FirebaseSessionIdentity } from './identity.ts';
import type { AcademicAccount, Finding, Language, ReviewStatus, Role, Scan, Workspace, WorkingCopy } from '../../shared/types.ts';

export const operationalPrefix = '/api/academic/v1/firebase/store';
const statuses = new Set<ReviewStatus>(['open','in_review','resolved','false_positive','accepted_risk']);
const roles = new Set<Role>(['owner','admin','member']);
const activeId = '(live_[a-f0-9-]{36})';
const workRoute = new RegExp('^/workspaces/'+activeId+'(/.*)$');
const accountProfile = ({id,name,username,email,bio,github,avatar,birthDate}:AcademicAccount) =>
  ({id,name,username,email,bio:bio??'',github:github??'',avatar:avatar??'',birthDate:birthDate??''});
type Profile = ReturnType<typeof accountProfile>;
type AuthInput = {db:DB; verify:(token:string)=>Promise<FirebaseSessionIdentity>; passwordProof?:((email:string,password:string)=>Promise<string>)|undefined};
type Scanner = { engine:string; engineReady:boolean; rulesDigest:string };
type Respond = (res:ServerResponse,status:number,data:unknown)=>unknown;
type WorkspaceDoc = Omit<Workspace,'role'>;
type StoredScan = Scan & { actorId:string; source:string; privateUserId:string };
type ProfileState = {account:Profile; workspaces:Workspace[]};
const publicScan = ({source: _source,actorId: _actor,privateUserId: _private,...scan}:StoredScan):Scan => scan;

function read<T>(record:{data:()=>unknown}):T|undefined { return record.data() as T|undefined; }

export const operationalNamespace='preview';

// Store supported Firebase records in the configured namespace and enforce workspace membership.
export function createOperationalStore(firestore:Firestore, namespace=operationalNamespace, options?:{viva:boolean}) {
  const root=firestore.collection('operational').doc(namespace);
  const totals=root.collection('metrics').doc('activity');
  const account=(user:string)=>root.collection('accounts').doc(user);
  const workspace=(workspaceId:string)=>root.collection('workspaces').doc(workspaceId);
  const membership=(ref:DocumentReference,user:string)=>ref.collection('members').doc(user);
  const affiliation=(user:string,w:string)=>account(user).collection('workspaces').doc(w);
  const username=(name:string)=>root.collection('usernames').doc(name);
  const audits=(ref:DocumentReference)=>ref.collection('audit');
  const authLimits=limiter();
  let activeScans=0;
  const browserProofs=new Map<string,{proof:string;expires:number}>();
  function rememberBrowserProof(token:string,proof:string) {
    for(const [key,candidate] of browserProofs)if(candidate.expires<=Date.now())browserProofs.delete(key);
    const key=digest('operational-browser:'+token);
    if(browserProofs.size>=256&&!browserProofs.has(key))return false;
    browserProofs.set(key,{proof,expires:Date.now()+290_000});
    return true;
  }

  async function verifyBrowserUser(token:string,user:AcademicAccount, verify:AuthInput['verify']) {
    const receipt=browserProofs.get(digest('operational-browser:'+token));
    if(!receipt||receipt.expires<=Date.now())return false;
    const identity=await verify(receipt.proof).catch(()=>null);
    return identity?.email===user.email&&applicationIdForFirebase(identity.uid,identity.projectId)===user.id;
  }
  async function current(tx:Transaction, user:string):Promise<Profile> {
    const entry=read<Profile>(await tx.get(account(user)));
    check(entry,404,'Initialize the Firestore preview for this account.');
    return entry;
  }

  async function member(tx:Transaction, ref:DocumentReference,user:string, minimum?:'admin'|'owner') {
    const [space,access]=await tx.getAll(ref,membership(ref,user));
    const info=space&&read<WorkspaceDoc>(space);
    const role=access?.get('role') as Role|undefined;
    check(info&&role&&roles.has(role),404,'Workspace not found.');
    if(minimum==='owner')check(role==='owner',403,'Only an organization owner can change roles.');
    if(minimum==='admin')check(role!=='member',403,'Workspace administrator access is required.');
    return {...info,role};
  }

  function createSpace(tx:Transaction,user:string, name:string, kind:Workspace['kind']) {
    const item={id:id(),name,kind,role:'owner'} satisfies Workspace;
    const ref=workspace(item.id);
    tx.create(ref,{id:item.id,name,kind});
    tx.create(membership(ref,user),{userId:user,role:item.role});
    tx.create(affiliation(user,item.id),item);
    return item;
  }

  function audit(tx:Transaction,ref:DocumentReference,actor:string,action:string,target:string) {
    tx.create(audits(ref).doc(),{actor,action,target,createdAt:now()});
  }

  function route(auth:AuthInput, scanner:Scanner, json:Respond) {
    return async (req:IncomingMessage,res:ServerResponse,url:URL) => {
      const method=req.method??'GET';
      const path=url.pathname.slice(operationalPrefix.length);
      authLimits('source:'+req.socket.remoteAddress,240,60_000);
      const token=requestSession(req);
      const user=accountFor(auth.db,token);
      check(user&&!user.mustChange&&token,401,'Sign in to the Firebase preview first.');
      const u=user.id;
      const revalidate=()=>check(accountFor(auth.db,token)?.id===u,401,'Your session has ended.');
      const matches=(identity:FirebaseSessionIdentity|null)=>identity?.email===user.email&&applicationIdForFirebase(identity.uid,identity.projectId)===u;
      const sessionKey=digest('operational-browser:'+token);
      if(path==='/browser'&&method==='POST'){
        check(auth.passwordProof,404,'Browser identity confirmation is unavailable.');
        authLimits('browser:'+u,5,60_000);
        const data=await body(req);
        const fresh=await auth.passwordProof(user.email,validPassword(data.password,1)).catch(()=>null);
        const identity=fresh?await auth.verify(fresh).catch(()=>null):null;
        check(fresh&&matches(identity),403,'Firebase password confirmation failed.');
        revalidate();
        check(rememberBrowserProof(token,fresh),429,'The preview is busy. Try again shortly.');
        return json(res,200,{connected:true});
      }
      if(path==='/browser'&&method==='DELETE'){
        browserProofs.delete(sessionKey);
        return json(res,200,{connected:false});
      }
      const supplied=req.headers.authorization;
      const receipt=browserProofs.get(sessionKey);
      const proof=supplied===undefined
        ? receipt&&receipt.expires>Date.now()?receipt.proof:undefined
        : /^Bearer ([A-Za-z0-9_.-]{1,10000})$/.exec(supplied)?.[1];
      const identity=proof?await auth.verify(proof).catch(()=>null):null;
      check(matches(identity)&&identity,401,'Confirm your Firebase identity for this workspace session.');
      revalidate();
      authLimits('actor:'+u,100,60_000);
      const send=(status:number,value:unknown)=>{revalidate();return json(res,status,value);};

      if(path==='/account'&&method==='POST') {
        const result=await firestore.runTransaction(async tx=>{
          const existing=read<Profile>(await tx.get(account(u)));
          if(existing){revalidate();return existing;}
          const profile=accountProfile(user);
          const alias=username(normalizedUsername(profile.username));
          check(!(await tx.get(alias)).exists,409,'Username is unavailable in the Firestore preview.');
          revalidate();
          tx.create(account(u),profile);
          tx.create(alias,{uid:u});
          createSpace(tx,u,profile.name+' / Personal','personal');
          tx.set(totals,{accounts:FieldValue.increment(1)},{merge:true});
          return profile;
        });
        return send(200,result);
      }
      if(path==='/session'&&method==='GET') {
        const result=await firestore.runTransaction(async tx=>{
          const profile=await current(tx,u);
          const workspaces=await tx.get(account(u).collection('workspaces').orderBy('name').limit(40));
          return {account:profile,workspaces:workspaces.docs.map(doc=>doc.data() as Workspace)} satisfies ProfileState;
        });
        return send(200,result);
      }
      if(path==='/profile'&&method==='PATCH') {
        const data=await body(req);
        const changes=parseProfile(data);
        const requested=changes.username;
        const result=await firestore.runTransaction(async tx=>{
          const profile=await current(tx,u);
          if(requested!==profile.username) {
            const claim=username(requested);
            check(!(await tx.get(claim)).exists,409,'Username is unavailable.');
            revalidate();
            tx.create(claim,{uid:u});
            tx.delete(username(profile.username));
          }
          revalidate();
          tx.update(account(u),changes);
          return {...profile,...changes};
        });
        return send(200,result);
      }
      if(path==='/workspaces'&&method==='POST') {
        check(!user.managed,403,'Managed accounts belong to their issuing organization.');
        const data=await body(req);
        const name=field(data.name,'organization name',2,70);
        authLimits('workspace:'+u,6,60_000);
        const item=await firestore.runTransaction(async tx=>{
          await current(tx,u);
          const workspaces=await tx.get(account(u).collection('workspaces').limit(40));
          check(workspaces.size<40,409,'Workspace limit reached.');
          revalidate();
          tx.set(totals,{organizations:FieldValue.increment(1)},{merge:true});
          return createSpace(tx,u,name,'organization');
        });
        return send(201,item);
      }
      if(path==='/invitations/accept'&&method==='POST') {
        const data=await body(req);
        const invite=field(data.token,'invitation',64,64);
        check(/^[a-f0-9]{64}$/.test(invite),400,'Enter a valid invitation.');
        check(identity.emailVerified,403,'Verify your email to accept invitations.');
        const invitation=root.collection('invitations').doc(digest(invite));
        const space=await firestore.runTransaction(async tx=>{
          const actor=await current(tx,u);
          const entry=(await tx.get(invitation)).data();
          check(entry&&entry.emailDigest===digest(normalizedEmail(actor.email))&&entry.expires>Date.now(),404,'Invitation is unavailable.');
          const ref=workspace(String(entry.workspaceId));
          const [info,access]=await tx.getAll(ref,membership(ref,u));
          check(info?.exists&&info.get('kind')==='organization'&&access,404,'Organization not found.');
          const item={...info.data() as WorkspaceDoc,role:(access.get('role')??'member') as Role};
          const all=await tx.get(account(u).collection('workspaces').limit(40));
          check(access.exists||all.size<40,409,'Workspace limit reached.');
          revalidate();
          if(!access.exists){
            tx.create(membership(ref,u),{userId:u,role:item.role});
            tx.create(affiliation(u,ref.id),item);
            audit(tx,ref,u,'membership.invitation.accept',u);
          }
          tx.delete(invitation);
          return item;
        });
        return send(200,space);
      }

      const match=workRoute.exec(path);
      check(match,404,'Firestore preview endpoint not found.');
      const ref=workspace(match[1]!);
      const action=match[2]!;
      const getSpace=(tx:Transaction, minimum?:'admin'|'owner')=>member(tx,ref,u,minimum);
      const scoped=<T>(fn:(tx:Transaction,space:Workspace)=>Promise<T>, minimum?:'admin'|'owner')=>
        firestore.runTransaction(async tx=>fn(tx,await getSpace(tx,minimum)));
      if(action==='/members'&&method==='GET') {
        return send(200,await scoped(async tx=>{
          const snapshot=await tx.get(ref.collection('members').limit(100));
          if(snapshot.empty)return [];
          const people=await tx.getAll(...snapshot.docs.map(item=>account(item.id)));
          return people.flatMap((doc,index)=>{
            const data=read<Profile>(doc);
            return data?[{id:data.id,name:data.name,username:data.username,role:snapshot.docs[index]!.get('role')}]:[];
          });
        }));
      }
      if(action==='/invitations'&&method==='POST') {
        const data=await body(req);
        const email=normalizedEmail(data.email);
        check(email.endsWith('@example.test'),400,'Use a synthetic email address for this preview.');
        authLimits('invitation:'+u,10,60_000);
        const invitation=randomBytes(32).toString('hex');
        const expires=Date.now()+24*3600_000;
        await scoped(async(tx,space)=>{
          check(space.kind==='organization',403,'Invitations require an organization workspace.');
          revalidate();
          tx.create(root.collection('invitations').doc(digest(invitation)),{emailDigest:digest(email),workspaceId:ref.id,expires});
          audit(tx,ref,u,'membership.invitation.create',digest(email));
        },'admin');
        return send(201,{token:invitation,expires});
      }
      const memberPath=new RegExp('^/members/'+activeId+'$').exec(action);
      if(memberPath&&method==='PATCH') {
        const data=await body(req);
        const role=data.role as Role;
        check(roles.has(role),400,'Choose a valid workspace role.');
        const target=memberPath[1]!;
        await scoped(async(tx,space)=>{
          check(space.kind==='organization',403,'Personal workspace roles are fixed.');
          const entry=await tx.get(membership(ref,target));
          check(entry.exists,404,'Workspace member not found.');
          if(entry.get('role')==='owner'&&role!=='owner') {
            const owners=await tx.get(ref.collection('members').where('role','==','owner').limit(2));
            check(owners.size>1,409,'Keep at least one organization owner.');
          }
          revalidate();
          tx.update(membership(ref,target),{role});
          tx.update(affiliation(target,ref.id),{role});
          audit(tx,ref,u,'membership.role.'+role,target);
        },'owner');
        return send(200,{updated:true});
      }
      if(action==='/audit'&&method==='GET') {
        return send(200,await scoped(async tx=>(await tx.get(audits(ref).orderBy('createdAt','desc').limit(50))).docs.map(doc=>doc.data()),'admin'));
      }
      const repositories=ref.collection('repositories');
      if(action==='/repositories'&&method==='GET') {
        return send(200,await scoped(async tx=>(await tx.get(repositories.orderBy('name').limit(100))).docs.map(doc=>doc.data())));
      }
      if(action==='/repositories'&&method==='POST') {
        const data=await body(req);
        const name=field(data.name,'repository name',2,120);
        const item={id:id(),name,kind:'local'};
        await scoped(async tx=>{
          const key=ref.collection('repositoryNames').doc(digest(name.toLowerCase()));
          check(!(await tx.get(key)).exists,409,'Repository record already exists.');
          revalidate();
          tx.create(key,{id:item.id});
          tx.create(repositories.doc(item.id),item);
          audit(tx,ref,u,'repository.create',item.id);
        },'admin');
        return send(201,item);
      }

      const scans=ref.collection('scans');
      const scanPath=new RegExp('^/scans/'+activeId+'(?:/(copy|checkpoints|findings/'+activeId+'(?:/reviews)?))?$').exec(action);
      const visible=(scan:StoredScan)=>!scan.privateUserId||scan.privateUserId===u;
      async function getScan(tx:Transaction,scanRef:DocumentReference) {
        const scan=read<StoredScan>(await tx.get(scanRef));
        check(scan&&visible(scan),404,'Scan not found.');
        return scan;
      }
      if(action==='/scans'&&method==='GET') {
        return send(200,await scoped(async tx=>{
          const filtered=scans.where('privateUserId','in',['',u]);
          // The isolated, bounded viva runs before cloud composite indexes are deployed.
          const result=await tx.get((options?.viva?filtered:filtered.orderBy('startedAt','desc')).limit(100));
          return result.docs.map(doc=>publicScan(doc.data() as StoredScan)).sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
        }));
      }
      if(action==='/scans'&&method==='POST') {
        const data=await body(req);
        check(scanner.engineReady,503,'Pinned Semgrep is unavailable.');
        const repositoryId=data.repositoryId==null?null:field(data.repositoryId,'repository',41,41);
        const parentScanId=data.copyFrom==null?null:field(data.copyFrom,'parent scan',41,41);
        check(!repositoryId||firebaseAccountId.test(repositoryId),404,'Repository not found.');
        check(!parentScanId||firebaseAccountId.test(parentScanId),404,'Working copy not found.');
        check(activeScans<2,429,'Both scan slots are in use.');
        authLimits('scanner:'+u,12,60_000);
        activeScans++;
        try {
          const scan=await scoped(async tx=>{
            const previous=parentScanId?await getScan(tx,scans.doc(parentScanId)):undefined;
            const copy=parentScanId?read<WorkingCopy>(await tx.get(scans.doc(parentScanId).collection('copies').doc(u))):undefined;
            if(parentScanId)check(copy,404,'Working copy not found.');
            const source=copy?.source??data.source;
            const language=(previous?.language??data.language) as Language;
            check(validSource(source)&&Object.hasOwn(languages,language),400,'Provide supported source within 32 KiB and 800 lines.');
            const repo=previous?previous.repositoryId:repositoryId;
            if(repo)check((await tx.get(repositories.doc(repo))).exists,404,'Repository not found.');
            const fileName=previous?.fileName??field(data.fileName,'file name',1,120);
            const record:StoredScan={id:id(),actorId:u,privateUserId:copy?u:'',repositoryId:repo,
              language,fileName,sha256:digest(source),profile:copy?'working-copy':'uploaded',parentScanId,source:redact(source),
              state:'scanning',outcome:null,filesChecked:0,findingsCount:0,rulesDigest:scanner.rulesDigest,engineVersion:SEMGREP_VERSION,
              startedAt:now(),finishedAt:null,failure:null,durationMs:null};
            revalidate();
            tx.create(scans.doc(record.id),record);
            tx.set(totals,{scans:FieldValue.increment(1)},{merge:true});
            return {record,source,language};
          });
          const started=Date.now();
          let findings:Finding[]=[];
          let state:Scan['state']='completed';
          let failure:string|null=null;
          try {findings=await runScanner(scanner.engine,scan.language,scan.source,scan.record.fileName);}
          catch(error) {
            state=error instanceof ScanFailure&&error.timedOut?'timed_out':'failed';
            failure=error instanceof ScanFailure?error.message:'Scanner could not complete.';
          }
          const terminal={state,failure,finishedAt:now(),durationMs:Date.now()-started,
            filesChecked:Number(state==='completed'),findingsCount:findings.length,
            outcome:state!=='completed'?null:findings.length?'findings' as const:'no_match' as const};
          const doc=scans.doc(scan.record.id);
          try {
            await scoped(async tx=>{
              revalidate();
              for(const finding of findings)tx.create(doc.collection('findings').doc(finding.id),finding);
              tx.update(doc,terminal);
            });
          } catch(error) {
            if(error instanceof HttpError) {
              // The previously authorized job may finish after its initiating session or membership ends.
              await doc.update({state:'failed',finishedAt:now(),durationMs:Date.now()-started,failure:'Scan access changed before saving results.'});
            }
            throw error;
          }
          return send(201,publicScan({...scan.record,...terminal}));
        }finally{activeScans--;}
      }
      if(scanPath) {
        const scanRef=scans.doc(scanPath[1]!);
        const section=scanPath[2];
        if(!section&&method==='GET') {
          return send(200,await scoped(async tx=>{
            const scan=await getScan(tx,scanRef);
            const found=await tx.get(scanRef.collection('findings').orderBy('line').limit(250));
            return {scan:publicScan(scan),source:scan.source,findings:found.docs.map(doc=>doc.data())};
          }));
        }
        const copy=scanRef.collection('copies').doc(u);
        if(section==='copy'&&method==='GET') {
          return send(200,await scoped(async tx=>{
            await getScan(tx,scanRef);
            return read<WorkingCopy>(await tx.get(copy))??null;
          }));
        }
        if(section==='copy'&&method==='POST') {
          const data=await body(req);
          check(validSource(data.source),400,'Provide supported source within the current size limit.');
          const source=redact(data.source);
          return send(200,await scoped(async tx=>{
            await getScan(tx,scanRef);
            const record=read<WorkingCopy>(await tx.get(copy));
            check(data.expectedVersion===(record?.version??0),409,'Working copy changed. Reload before saving.');
            const next:WorkingCopy={id:record?.id??id(),scanId:scanRef.id,source,version:(record?.version??0)+1,updatedAt:now()};
            revalidate();
            tx.set(copy,next);
            tx.create(copy.collection('checkpoints').doc(String(next.version)),next);
            return next;
          }));
        }
        if(section==='checkpoints'&&method==='GET') {
          return send(200,await scoped(async tx=>{
            await getScan(tx,scanRef);
            const results=await tx.get(copy.collection('checkpoints').orderBy('version','desc').limit(50));
            return results.docs.map(doc=>doc.data());
          }));
        }
        const findingId=scanPath[3];
        if(findingId&&section?.endsWith('/reviews')) {
          const finding=scanRef.collection('findings').doc(findingId);
          const reviews=finding.collection('reviews');
          if(method==='GET') {
            return send(200,await scoped(async tx=>{
              await getScan(tx,scanRef);
              check((await tx.get(finding)).exists,404,'Finding not found.');
              return (await tx.get(reviews.orderBy('version','desc').limit(100))).docs.map(doc=>doc.data());
            }));
          }
          if(method==='POST') {
            const data=await body(req);
            const status=data.status as ReviewStatus;
            check(statuses.has(status),400,'Choose a supported review status.');
            const rationale=redact(field(data.rationale,'review rationale',4,1000));
            return send(201,await scoped(async tx=>{
              await getScan(tx,scanRef);
              const record=read<Finding>(await tx.get(finding));
              const actor=await current(tx,u);
              check(record,404,'Finding not found.');
              check(record.reviewVersion===data.expectedVersion,409,'The review state changed. Reload before saving.');
              const event={version:record.reviewVersion+1,status,rationale,actor:actor.username,createdAt:now()};
              revalidate();
              tx.update(finding,{status,reviewVersion:event.version});
              tx.create(reviews.doc(String(event.version)),event);
              return event;
            }));
          }
        }
      }

      const owned=ref.collection('members').doc(u);
      if(method==='GET'&&action==='/publication-history'){
        return send(200,await scoped(async tx=>(await tx.get(owned.collection('publicationHistory')
          .orderBy('createdAt','desc').limit(50))).docs.map(doc=>doc.data())));
      }
      if(method==='GET'&&action==='/studio-history'){
        return send(200,await scoped(async tx=>(await tx.get(owned.collection('studioExecutionHistory')
          .orderBy('startedAt','desc').limit(50))).docs.map(doc=>doc.data())));
      }
      if(method==='GET'&&action==='/github-app/status'){
        return send(200,await scoped(async tx=>{
          const grant=await tx.get(ref.collection('privateGitHubGrants').doc(u));
          return {state:grant.exists?'reauthorize':'unconfigured',login:grant.exists?grant.get('login')??null:null};
        }));
      }
      const reviewMatch=new RegExp('^/prepush(?:/'+activeId+')?$').exec(action);
      if(reviewMatch) {
        const list=owned.collection('prepush');
        const reviewId=reviewMatch[1];
        if(method==='GET'&&reviewId) {
          return send(200,await scoped(async tx=>{
            const found=(await tx.get(list.doc(reviewId))).data();
            check(found,404,'Pre-push review not found.');
            return found;
          }));
        }
        if(method==='GET'&&!reviewId) {
          return send(200,await scoped(async tx=>(await tx.get(list.orderBy('createdAt','desc').select('id','createdAt','repository').limit(50))).docs.map(doc=>doc.data())));
        }
        if(method==='POST'&&!reviewId) {
          const data=await body(req);
          const input=validateChangeSet(data.input??{version:1,source:'patch',mode:'patch',repository:null,branch:null,baseRef:null,
            base:null,head:null,staged:[],unstaged:[],files:applyGitPatch(data.patch)});
          check(Buffer.byteLength(JSON.stringify(input))<500_000,413,'Encoded review exceeds the document size budget.');
          const entry={id:id(),createdAt:now(),repository:input.repository,input};
          await scoped(async tx=>{revalidate();tx.create(list.doc(entry.id),entry);});
          return send(201,entry);
        }
      }
      const draftMatch=new RegExp('^/contributions/drafts(?:/'+activeId+')?$').exec(action);
      if(draftMatch) {
        const list=owned.collection('contributionDrafts');
        const draftId=draftMatch[1];
        if(method==='GET') {
          return send(200,await scoped(async tx=>{
            if(!draftId)return (await tx.get(list.orderBy('updatedAt','desc').limit(50))).docs.map(doc=>doc.data());
            const item=(await tx.get(list.doc(draftId))).data();
            check(item,404,'Contribution draft not found.');
            return item;
          }));
        }
        if((method==='POST'&&!draftId)||(method==='PATCH'&&draftId)) {
          const data=await body(req);
          const input=parseContributionInput(data.input);
          const repo=input.target.id;
          check(repo&&!input.fork.id&&!input.fork.name&&!input.handoff,400,'Choose a repository record in this Firestore workspace.');
          input.title=redact(input.title);
          input.body=redact(input.body);
          input.comments=input.comments.map(comment=>({...comment,body:redact(comment.body)}));
          const entry=await scoped(async tx=>{
            check((await tx.get(repositories.doc(repo))).exists,404,'Repository not found.');
            const doc=list.doc(draftId??id());
            if(draftId){
              const previous=await tx.get(doc);
              check(previous.exists,404,'Contribution draft not found.');
              check(previous.get('version')===data.expectedVersion&&previous.get('input.kind')===input.kind,409,'The draft changed. Reload before saving.');
            }
            const next={id:doc.id,input,version:draftId?Number(data.expectedVersion)+1:1,
              updatedAt:now(),history:[],evidence:''} satisfies ContributionDraft;
            revalidate();
            if(draftId)tx.set(doc,next);
            else tx.create(doc,next);
            return next;
          });
          return send(draftId?200:201,entry);
        }
      }
      check(false,404,'Firestore preview endpoint not found.');
    };
  }
  async function metrics() {
    const record=await totals.get();
    return {accounts:Number(record.get('accounts')??0),organizations:Number(record.get('organizations')??0),scans:Number(record.get('scans')??0)};
  }
  async function organizations() {
    const listed=await root.collection('workspaces').where('kind','==','organization').limit(40).get();
    return Promise.all(listed.docs.map(async doc=>({
      id:doc.id,
      name:String(doc.get('name')),
      members:(await doc.ref.collection('members').count().get()).data().count,
    })));
  }
  // The connected UI uses its existing workspace IDs. Keep explicit profile edits
  // separate from records created through the standalone workspace tools.
  function connectedProfile(actor:string) {
    const ref=root.collection('connectedProfiles').doc(actor);
    return {
      async read() {
        const profile=read<Pick<Profile,'name'|'bio'|'github'|'avatar'>>(await ref.get());
        return profile&&{name:profile.name,bio:profile.bio,github:profile.github,avatar:profile.avatar};
      },
      async save({name,bio,github,avatar}:Pick<Profile,'name'|'bio'|'github'|'avatar'>) {
        await ref.set({name,bio,github,avatar});
      },
    };
  }
  return {route,metrics,organizations,rememberBrowserProof,verifyBrowserUser,connectedProfile};
}

export type OperationalStore = ReturnType<typeof createOperationalStore>;
