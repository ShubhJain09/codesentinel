import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,rm,symlink,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {changeRows,unifiedChange,type ChangeFile,type ChangeSet,type CommitPreview,type PrePushReview,type ReviewEdit} from '../shared/prepush.ts';
import type {AcademicSession,Scan,ScanDetail,Workspace,WorkingCopy} from '../shared/types.ts';
import {fixtureGitHubApp,head,installationId,repoId,repoName,source} from '../tests/connected/fixtures/github-app.ts';
import {githubAppCallback} from './github-app.ts';
import {startServer} from './main.ts';
import {applyGitPatch,validateChangeSet} from './prepush-input.ts';
import {publishCommit,type CommitInput,type PublishRepository} from './prepush-publish.ts';
import {HttpError} from './security.ts';
import {createWorkspace,openDatabase} from './db.ts';
import {createPrePush} from './prepush.ts';

const baseSource=source.replace('innerHTML','textContent');
const fixtureFile:ChangeFile={path:'profile.js',oldPath:null,before:baseSource,after:source};
const changeSet:ChangeSet={version:1,source:'git',mode:'worktree',repository:repoName,branch:'feature/review',
  baseRef:'main',base:head,head,staged:['profile.js'],unstaged:[],files:[fixtureFile]};
const commitId='e'.repeat(40),treeId='f'.repeat(40);
const blob=(text:string)=>createHash('sha1').update('blob '+Buffer.byteLength(text)+'\0').update(text).digest('hex');
const tree={sha:treeId,truncated:false,tree:[{path:'profile.js',mode:'100644',type:'blob',sha:blob(baseSource)}]};
const engine=process.env.CS_TEST_SEMGREP??'semgrep';

test('local exporter reads selected stages and patches without modifying the disposable checkout',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'codesentinel-prepush-cli-'));
  const root=join(folder,'checkout');
  await mkdir(root);
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8'});
  git('init','-b','main');
  git('config','user.name','Synthetic Git Fixture');
  git('config','user.email','git-fixture@example.test');
  git('remote','add','origin','git@github.com:'+repoName+'.git');
  for (const [name,content] of Object.entries({
    'profile.js':baseSource,'rename.txt':'Rename fixture\n','removed.txt':'Remove fixture\n','unchanged.txt':'Unchanged fixture\n',
  }))await writeFile(join(root,name),content);
  git('add','--','profile.js','rename.txt','removed.txt','unchanged.txt');
  git('-c','core.hooksPath=/dev/null','commit','-m','Create disposable test fixture');
  const revision=git('rev-parse','HEAD').trim();
  await writeFile(join(root,'profile.js'),source);
  git('add','--','profile.js');
  await writeFile(join(root,'profile.js'),source+'// Unstaged fixture\n');
  git('mv','rename.txt','renamed.txt');
  await unlink(join(root,'removed.txt'));
  await writeFile(join(root,'notes.txt'),'Explicit selection\n');
  await writeFile(join(root,'other.txt'),'Excluded unless selected\n');
  await writeFile(join(root,'.env'),'TEST_FLAG=one\n');
  await writeFile(join(folder,'outside.txt'),'Outside checkout\n');
  await symlink(join(folder,'outside.txt'),join(root,'link.txt'));
  const originalStatus=git('status','--porcelain=v1','-z');
  const index=await readFile(join(root,'.git','index'));
  function output(...args:string[]){
    return spawnSync(process.execPath,['scripts/export-prepush.mjs','--repo',root,'--base','main',...args],{encoding:'utf8'});
  }
  const staged=output('--mode','staged');
  assert.equal(staged.status,0,staged.stderr);
  const first=JSON.parse(staged.stdout) as ChangeSet;
  assert.equal(first.repository,repoName);
  assert.equal(first.base,revision);
  assert.equal(first.branch,'main');
  assert.deepEqual(first.files.map(file=>[file.path,file.oldPath,file.after]),[
    ['profile.js',null,source],['renamed.txt','rename.txt','Rename fixture\n'],
  ]);
  assert.deepEqual(first.unstaged,['profile.js','removed.txt']);
  const working=output('--mode','worktree','--include','notes.txt');
  assert.equal(working.status,0,working.stderr);
  const second=JSON.parse(working.stdout) as ChangeSet;
  assert.ok(second.files.some(file=>file.path==='removed.txt'&&file.after===null));
  assert.ok(second.files.some(file=>file.path==='notes.txt'&&file.before===null));
  assert.ok(second.files.some(file=>file.path==='profile.js'&&file.after?.endsWith('Unstaged fixture\n')));
  assert.ok(!second.files.some(file=>file.path==='other.txt'||file.path==='.env'));
  for (const entry of ['../outside.txt','link.txt','.env']){
    const rejected=output('--include',entry);
    assert.notEqual(rejected.status,0);
    assert.equal(rejected.stdout,'');
  }
  const patch=join(folder,'profile.patch');
  await writeFile(patch,git('diff','HEAD','--','profile.js'));
  const patched=output('--patch',patch);
  assert.equal(patched.status,0,patched.stderr);
  const merged=JSON.parse(patched.stdout) as ChangeSet;
  assert.equal(merged.files[0]?.after,second.files.find(file=>file.path==='profile.js')?.after);
  assert.equal(git('status','--porcelain=v1','-z'),originalStatus);
  assert.deepEqual(await readFile(join(root,'.git','index')),index);
  assert.equal(git('rev-parse','HEAD').trim(),revision);
});

test('strict patch parsing verifies old bytes and preserves newline changes, rename, and deletion',()=>{
  const files:ChangeFile[]=[
    {path:'a space.js',oldPath:null,before:'old\nsame\n',after:'new\nsame'},
    {path:'moved.txt',oldPath:'original.txt',before:'Same content\n',after:'Same content\n'},
    {path:'gone.py',oldPath:null,before:'print("removed")\n',after:null},
    {path:'fresh.txt',oldPath:null,before:null,after:'New content\n'},
    {path:'empty.txt',oldPath:null,before:null,after:''},
    {path:'was-empty.txt',oldPath:null,before:'',after:null},
  ];
  const bases=new Map(files.map(file=>[file.oldPath??file.path,file.before]));
  const patch=files.map(unifiedChange).join('');
  assert.deepEqual(applyGitPatch(patch,path=>bases.get(path)),files);
  assert.equal(changeRows('a\n','a').filter(row=>row.type==='addition').length,1);
  assert.throws(()=>applyGitPatch(patch,path=>path==='a space.js'?'wrong\nsame\n':bases.get(path)),/context differs/);
  assert.throws(()=>applyGitPatch(patch.replaceAll('gone.py','../gone.py')),/unsafe path/);
  assert.throws(()=>applyGitPatch('diff --git a/link b/link\nnew file mode 120000\n'),/unsupported file mode/);
  assert.throws(()=>validateChangeSet({...changeSet,files:[{...fixtureFile,after:'const password = "fixture-secret-value";\n'}]}),/secret-like/);
  assert.throws(()=>validateChangeSet({...changeSet,files:[fixtureFile,{path:'profile.js/file',oldPath:null,before:null,after:'x'}]}),/file-directory conflict/);
});

function fakePublisher(options:{canWrite?:boolean;protected?:boolean;move?:boolean;conflict?:boolean;uncertain?:boolean;partial?:boolean;invalidInput?:boolean}={}) {
  const writes:{path:string;body:object}[]=[];
  let branch=false,request=0;
  const publisher:PublishRepository={
    repo:{id:repoId,name:repoName},info:{permissions:{push:true}},canPublish:options.canWrite!==false,
    async get<T>(path:string):Promise<T>{
      if(path.startsWith('/branches/')){
        const name=decodeURIComponent(path.slice('/branches/'.length));
        if(name==='feature/new'&&!branch)throw new HttpError(404,'missing');
        request++;
        return {name,protected:options.protected===true,commit:{sha:options.move&&request>1?'c'.repeat(40):head}} as T;
      }
      if(path==='/git/commits/'+head)return {sha:head,tree:{sha:treeId}} as T;
      assert.equal(path,'/git/trees/'+treeId+'?recursive=1');
      return tree as T;
    },
    async write(path,body){
      writes.push({path,body});
      if(path==='/git/refs'){
        branch=true;
        return {status:201,data:{ref:'refs/heads/feature/new',object:{sha:head}},limited:false};
      }
      if(options.uncertain)throw new Error('Synthetic connection loss');
      if(options.partial)return {status:403,data:null,limited:false};
      if(options.conflict)return {status:200,data:{errors:[{type:'UNPROCESSABLE'}]},limited:false};
      if(options.invalidInput)return {status:200,data:{errors:[{message:'Variable $input of type CreateCommitOnBranchInput! was provided invalid value for branch'}]},limited:false};
      return {status:200,data:{data:{createCommitOnBranch:{commit:{oid:commitId,parents:{nodes:[{oid:head}]}}}}},limited:false};
    },
  };
  return {publisher,writes};
}
const publication:CommitInput={repository:repoName,branch:'feature/review',baseBranch:'main',expectedHead:head,
  createBranch:false,title:'Render profile text',description:'',files:[fixtureFile,{path:'new.txt',oldPath:null,before:null,after:'Note\n'}]};

test('synthetic publishing appends one expected-head commit with exactly the selected files',async()=>{
  const {publisher,writes}=fakePublisher();
  const result=await publishCommit(publisher,publication,'live_synthetic',()=>{});
  assert.equal(result.state,'published');
  assert.equal(result.commit,commitId);
  assert.equal(result.url,'https://github.com/'+repoName+'/commit/'+commitId);
  assert.deepEqual(writes.map(item=>item.path),['/graphql']);
  const write=writes[0]!.body as {variables:{input:{branch:{repositoryNameWithOwner:string;branchName:string};expectedHeadOid:string;fileChanges:{additions:{path:string;contents:string}[]}}}};
  assert.equal(write.variables.input.expectedHeadOid,head);
  assert.deepEqual(write.variables.input.branch,{repositoryNameWithOwner:repoName,branchName:'feature/review'});
  assert.deepEqual(write.variables.input.fileChanges.additions.map(file=>file.path),['profile.js','new.txt']);
  assert.equal(Buffer.from(write.variables.input.fileChanges.additions[0]!.contents,'base64').toString(),source);
});

test('synthetic publisher enforces permissions, protection, conflicts and uncertain branch creation outcomes',async()=>{
  for (const mode of [{canWrite:false},{protected:true},{move:true}]){
    const {publisher,writes}=fakePublisher(mode);
    assert.equal((await publishCommit(publisher,publication,'live_test',()=>{})).state,'rejected');
    assert.equal(writes.length,0);
  }
  const conflict=fakePublisher({conflict:true});
  assert.equal((await publishCommit(conflict.publisher,publication,'live_test',()=>{})).state,'rejected');
  assert.equal(conflict.writes.length,1);
  const creation={...publication,createBranch:true,branch:'feature/new'};
  const partial=fakePublisher({partial:true});
  assert.equal(partial.writes.length,0);
  assert.equal((await publishCommit(partial.publisher,creation,'live_test',()=>{})).state,'partial');
  assert.deepEqual(partial.writes.map(row=>row.path),['/git/refs','/graphql']);
  const unknown=fakePublisher({uncertain:true});
  const result=await publishCommit(unknown.publisher,creation,'live_test',()=>{});
  assert.equal(result.state,'uncertain');
  assert.equal(result.branchCreated,true);
  assert.equal(unknown.writes.length,2);
});

test('uncertain branch creation can be reconciled by reads before a new exact preview, without a write',async t=>{
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  const user='live_fixture';
  db.prepare('INSERT INTO users (id,email,username,name,password,acceptedAt) VALUES (?,?,?,?,?,?)')
    .run(user,'prepush-fixture@example.test','prepush-fixture','Test reviewer','unused',new Date().toISOString());
  const {id:workspace}=createWorkspace(db,user,'Fixture workspace','personal');
  const scope={workspace,user};
  const store=createPrePush(db);
  const review=store.add(scope,{bundle:{...changeSet,files:[{path:'new.txt',before:null,after:'Hello\n',oldPath:null}]}});
  const {publisher,writes}=fakePublisher({uncertain:true});
  const input={paths:['new.txt'],branch:'feature/new',baseBranch:'main',createBranch:true,title:'Add fixture'};
  const first=await store.prepare(scope,review,input,publisher,'live_repo',()=>{});
  const result=await store.publish(scope,review,{plan:first.id,digest:first.digest,approved:true},async()=>publisher,()=>{});
  assert.equal(result.state,'uncertain');
  assert.equal(writes.length,2);
  const resumed={...input,createBranch:false};
  await assert.rejects(store.prepare(scope,review,{...resumed,title:'Different commit'},publisher,'live_repo',()=>{}),/exact original commit/);
  const get=publisher.get;
  publisher.get=async<T>(path:string)=>{
    if(path==='/branches/'+encodeURIComponent('feature/new'))return {
      name:'feature/new',protected:false,commit:{sha:'d'.repeat(40)},
    } as T;
    return get<T>(path);
  };
  await assert.rejects(store.prepare(scope,review,resumed,publisher,'live_repo',()=>{}),/no longer matches/);
  assert.equal(store.open(scope,review).publications[0]?.state,'uncertain');
  publisher.get=get;
  const prepared=await store.prepare(scope,review,resumed,publisher,'live_repo',()=>{});
  assert.equal(prepared.state,'prepared');
  assert.equal(store.open(scope,review).publications.find(item=>item.id===first.id)?.state,'partial');
  assert.equal(writes.length,2);
});

test('GitHub input validation errors are recorded as a known rejection before execution',async()=>{
  const {publisher,writes}=fakePublisher({invalidInput:true});
  const result=await publishCommit(publisher,publication,'live_synthetic',()=>{});
  assert.equal(result.state,'rejected');
  assert.match(result.message,/before executing/);
  assert.equal(writes.length,1);
});

for (const beta of [false,true])
test('pre-push HTTP workflow keeps reviews private and binds Studio and publication approval to exact snapshots'+(beta?' (synthetic beta)':''),{timeout:90_000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'codesentinel-prepush-api-'));
  const dbPath=join(dir,'fixture.sqlite');
  const github=fixtureGitHubApp(),backend=github.configuration.transport!;
  const providerCalls:object[]=[];
  const githubWrites:object[]=[];
  let writeAllowed=true;
  const origin='http://127.0.0.1:5225';
  let betaActor='',betaWorkspace='';
  const app=await startServer({
    port:0,origin,dbPath,engine,
    accountSecurity:beta?{oauth:{},validateFirebaseSession:async()=>true,
      firebaseIdentity:async name=>({uid:name,projectId:'demo-codesentinel',email:name+'@example.test',
        emailVerified:true,provider:'google.com',subjects:[name],authTime:Math.floor(Date.now()/1000)})}:{oauth:{}},
    githubApp:{...github.configuration,
      ...(beta?{betaPublication:{mode:'synthetic' as const,revision:async(target,operation)=>
        operation==='commit'&&target.user===betaActor&&target.workspace===betaWorkspace&&target.repository===repoId&&
          target.installation===installationId?'synthetic-beta-commit-revision':null}}:{publishRepository:repoName}),
      transport:async(input,options)=>{
      const url=new URL(String(input)),api=url.origin==='https://api.github.com';
      const repoPrefix='/repos/'+repoName,relative=url.pathname.slice(repoPrefix.length);
      if(api&&url.pathname==='/graphql') {
        assert.equal(options?.method,'POST');
        githubWrites.push(JSON.parse(String(options?.body)));
        return Response.json({data:{createCommitOnBranch:{commit:{oid:commitId,parents:{nodes:[{oid:head}]}}}}});
      }
      if(api&&url.pathname==='/user/installations'){
        const value=await (await backend(input,options)).json();
        value.installations[0].permissions.contents=writeAllowed?'write':'read';
        return Response.json(value);
      }
      if(api&&url.pathname===repoPrefix){
        return Response.json({id:repoId,full_name:repoName,private:true,default_branch:'main',permissions:{push:true}});
      }
      if(api&&url.pathname.startsWith(repoPrefix)){
        if(relative.startsWith('/branches/'))return Response.json({name:'feature/review',protected:false,commit:{sha:head}});
        if(relative==='/git/commits/'+head)return Response.json({sha:head,tree:{sha:treeId}});
        if(relative==='/git/trees/'+treeId)return Response.json(tree);
      }
      return backend(input,options);
    }},detective:{provider:'groq',model:'openai/gpt-oss-120b',apiKey:'synthetic-prepush-provider',transport:async(input,options)=>{
      assert.equal(new URL(String(input)).origin,'https://api.groq.com');
      const data=JSON.parse(String(options?.body));
      providerCalls.push(data);
      const content=data.response_format?JSON.stringify({answer:'Render the profile label as text.',replacement:baseSource}):'Review local profile rendering changes';
      return Response.json({model:'openai/gpt-oss-120b',choices:[{message:{content},finish_reason:'stop'}]});
    }},
  });
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
  assert.equal(app.engineReady,true);
  const address=app.server.address();assert.ok(address&&typeof address!=='string');
  const root='http://127.0.0.1:'+address.port;
  async function api(path:string,session='',data?:object,method=data?'POST':'GET'){
    return fetch(root+'/api/academic/v1'+path,{method,redirect:'manual',headers:{cookie:session,'Idempotency-Key':randomUUID(),
      ...(method!=='GET'?{Origin:origin,'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
  }
  async function register(username:string){
    const profile={username,name:'Synthetic '+username,accepted:true};
    const response=beta?await api('/firebase/signup','',{...profile,idToken:username}):
      await api('/register','',{...profile,email:username+'@example.test',password:'private fake fixture password'});
    assert.equal(response.status,201);
    return {cookie:response.headers.getSetCookie()[0]!.split(';')[0]!,...await response.json() as AcademicSession};
  }
  const owner=await register('prepush-owner'),member=await register('prepush-member');
  const org=await api('/workspaces',owner.cookie,{name:'Synthetic Pre-push'});
  assert.equal(org.status,201);
  const {workspace}=await org.json() as {workspace:Workspace};
  betaActor=owner.account!.id;betaWorkspace=workspace.id;
  const w='/workspaces/'+workspace.id,p=w+'/prepush',g=w+'/github-app';
  assert.equal((await api(w+'/members',owner.cookie,{username:'prepush-member',role:'member'})).status,201);
  const begin=await api(g+'/start',owner.cookie,{});
  const {authorizationUrl}=await begin.json() as {authorizationUrl:string};
  const state=new URL(authorizationUrl).searchParams.get('state')!;
  const callback=await fetch(root+githubAppCallback+'?'+new URLSearchParams({state,code:'synthetic-prepush'}),{
    redirect:'manual',headers:{cookie:begin.headers.getSetCookie()[0]!.split(';')[0]!},
  });
  assert.match(callback.headers.get('location')??'',/githubApp=connected/);
  const imported=await api(g+'/repositories',owner.cookie,{installation:installationId,repository:repoId});
  assert.equal(imported.status,200);
  const repository=await imported.json() as {id:string};
  const review=await api(p,owner.cookie,{bundle:changeSet});
  assert.equal(review.status,201);
  const {id}=await review.json() as PrePushReview;
  const path=p+'/'+id;
  assert.equal((await api(path,member.cookie)).status,404);
  assert.deepEqual(await (await api(p,member.cookie)).json(),[]);
  const patch=await api(p,owner.cookie,{patch:unifiedChange(fixtureFile),baseReview:id});
  assert.equal(patch.status,201);
  const check=await api(path+'/scan',owner.cookie,{path:'profile.js'});
  assert.equal(check.status,202);
  const scan=await check.json() as Scan;
  async function awaitScan(scanId:string) {
    for (let i=0;i<24;i++){
      const response=await api(w+'/scans/'+scanId,owner.cookie);
      assert.equal(response.status,200);
      const detail=await response.json() as ScanDetail;
      if(detail.scan.state!=='scanning')return detail;
      await delay(220);
    }
    assert.fail('The pinned scanner did not finish.');
  }
  const initial=await awaitScan(scan.id);
  assert.equal(initial.scan.state,'completed');
  assert.equal(initial.findings.find(item=>item.ruleId==='CS-003')?.line,3);
  assert.equal((await api(w+'/scans/'+scan.id,member.cookie)).status,404);
  assert.deepEqual(await (await api(w+'/scans',member.cookie)).json(),[]);
  assert.deepEqual(await (await api(w+'/findings',member.cookie)).json(),[]);
  const analysis={path:'profile.js',focus:'security',propose:true};
  assert.equal((await api(path+'/analysis',owner.cookie,analysis)).status,403);
  assert.equal(providerCalls.length,0);
  const advice=await api(path+'/analysis',owner.cookie,{...analysis,consent:true});
  assert.equal(advice.status,200);
  const {proposal}=await advice.json() as {proposal:ReviewEdit};
  const suggested=await api(path+'/suggest',owner.cookie,{paths:['profile.js'],consent:true});
  assert.equal(suggested.status,200);
  assert.deepEqual(await suggested.json(),{title:'Review local profile rendering changes'});
  assert.doesNotMatch(JSON.stringify(providerCalls[1]),/profile\.js|innerHTML/);
  const prepare={repositoryId:repository.id,paths:['profile.js'],title:'Render profile text',branch:'feature/review'};
  writeAllowed=false;
  const readOnly=await api(path+'/prepare',owner.cookie,prepare);
  assert.equal(readOnly.status,200);
  const readOnlyDraft=await readOnly.json() as CommitPreview;
  assert.equal(readOnlyDraft.canPublish,false);
  assert.equal((await api(path+'/publish',owner.cookie,{approved:true,plan:readOnlyDraft.id,digest:readOnlyDraft.digest})).status,403);
  assert.equal(githubWrites.length,0);
  writeAllowed=true;
  const prepared=await api(path+'/prepare',owner.cookie,prepare);
  assert.equal(prepared.status,200);
  const draft=await prepared.json() as CommitPreview;
  assert.equal(draft.canPublish,true);
  assert.equal((await api(path+'/publish',owner.cookie,{plan:draft.id,digest:draft.digest,approved:false})).status,409);
  const applied=await api(path+'/apply-edit',owner.cookie,{proposalId:proposal.id,expectedVersion:0,approved:true});
  assert.equal(applied.status,200);
  const copy=await applied.json() as WorkingCopy;
  assert.equal(copy.source,baseSource);
  assert.equal(copy.version,2);
  assert.equal((await api(path+'/publish',owner.cookie,{plan:draft.id,digest:draft.digest,approved:true})).status,409);
  assert.equal((await api(path+'/apply-edit',owner.cookie,{proposalId:proposal.id,expectedVersion:0,approved:true})).status,409);
  const changed=baseSource+'// Reviewed checkpoint\n';
  const second=await api(w+'/scans/'+scan.id+'/copy',owner.cookie,{source:changed,expectedVersion:copy.version});
  assert.equal(second.status,200);
  assert.equal((await api(path+'/prepare',owner.cookie,prepare)).status,409,'checkpoint requires a current scan');
  const rerun=await api(w+'/scans',owner.cookie,{copyId:copy.id});
  assert.equal(rerun.status,202);
  const rerunScan=await rerun.json() as Scan;
  assert.equal((await awaitScan(rerunScan.id)).scan.outcome,'no_match');
  assert.equal((await api(w+'/scans/'+rerunScan.id,member.cookie)).status,404);
  const freshResponse=await api(path+'/prepare',owner.cookie,prepare);
  assert.equal(freshResponse.status,200);
  const fresh=await freshResponse.json() as CommitPreview;
  assert.equal(fresh.files[0]?.after,changed);
  assert.equal((await api(path+'/invalidate',owner.cookie,{plan:fresh.id})).status,200);
  assert.equal((await api(path+'/publish',owner.cookie,{plan:fresh.id,digest:fresh.digest,approved:true})).status,409);
  const ready=await api(path+'/prepare',owner.cookie,{...prepare,title:'Render reviewed profile text'});
  assert.equal(ready.status,200);
  const final=await ready.json() as CommitPreview;
  const data={plan:final.id,digest:final.digest,approved:true};
  const launched=await api(path+'/publish',owner.cookie,data);
  assert.equal(launched.status,200);
  assert.equal(((await launched.json()) as CommitPreview).result?.commit,commitId);
  assert.equal((await api(path+'/publish',owner.cookie,data)).status,409);
  assert.equal(githubWrites.length,1);
  const stored=new DatabaseSync(dbPath,{readOnly:true});
  try{
    assert.equal(stored.prepare('PRAGMA user_version').get()?.user_version,10);
    assert.equal(stored.prepare('SELECT state FROM prepush_publications WHERE id=?').get(final.id)?.state,'published');
  }finally{stored.close();}
});
