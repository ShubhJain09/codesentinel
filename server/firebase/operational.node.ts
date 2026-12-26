import { blankContribution } from '../../shared/contributions.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deleteApp } from 'firebase-admin/app';
import { createFirebaseEmulator, emulatorPasswordAccounts, emulatorPasswordToken, verifyFirebaseIdentity } from './identity.ts';
import { startServer } from '../main.ts';
import { openDatabase } from '../db.ts';
import { appCheckPolicy } from './app-check.ts';
import { createOperationalStore, operationalPrefix } from './operational.ts';

const origin='http://127.0.0.1:5244';
const password='isolated-operational-test-password';
const stamp=randomUUID().slice(0,8);

test('App Check disabled, observation and enforcement keep authentication independent',async()=>{
  const validate=async(token:string)=>{if(token==='signed')return 'expected-app';throw new Error('invalid');};
  const disabled=appCheckPolicy('disabled','',validate);
  await disabled.verify({'x-firebase-appcheck':'synthetic-bad'});
  assert.deepEqual(disabled.counts(),{accepted:0,missing:0,rejected:0});
  const observe=appCheckPolicy('observe','expected-app',validate);
  await observe.verify({});
  await observe.verify({'x-firebase-appcheck':'synthetic-bad'});
  await observe.verify({'x-firebase-appcheck':'signed'});
  assert.deepEqual(observe.counts(),{accepted:1,missing:1,rejected:1});
  const enforce=appCheckPolicy('enforce','expected-app',validate);
  await assert.rejects(enforce.verify({}),{status:401});
  await assert.rejects(enforce.verify({'x-firebase-appcheck':['signed','other']}),{status:401});
  await enforce.verify({'x-firebase-appcheck':'signed'});
});

test('native Firestore workspace records survive service restart; native and SQLite authorities stay distinct',{timeout:75_000},async t=>{
  const {app,auth,firestore}=createFirebaseEmulator();
  const dir=await mkdtemp(join(tmpdir(),'codesentinel-operational-'));
  const dbPath=join(dir,'auth-only.sqlite');
  const namespace='operational-'+stamp;
  const root=firestore.collection('operational').doc(namespace);
  const uids:string[]=[];
  const engine=process.env.CS_TEST_SEMGREP??'semgrep';
  let beforeVerification:(()=>Promise<void>)|undefined;
  const start=()=>startServer({origin,host:'127.0.0.1',port:0,dbPath,engine,github:undefined,githubApp:undefined,
    studioSocket:undefined,operationalStore:createOperationalStore(firestore,namespace),
    accountSecurity:{oauth:{},firebasePassword:emulatorPasswordToken,firebasePasswordAccounts:emulatorPasswordAccounts(auth),firebaseIdentity:async token=>{await beforeVerification?.();return verifyFirebaseIdentity(auth,token);}}});
  let service=await start();
  t.after(async()=>{
    await service.close();
    await firestore.recursiveDelete(root);
    for(const uid of uids)await auth.deleteUser(uid);
    await firestore.terminate();
    await deleteApp(app);
    await rm(dir,{recursive:true,force:true});
  });
  assert.equal(service.engineReady,true);
  type Credentials={cookie:string;token:string};
  async function request(path:string, credentials?:Credentials, data?:object, method=data?'POST':'GET', privateStore=true, from=origin) {
    const address=service.server.address();
    assert.ok(address&&typeof address==='object');
    return fetch('http://127.0.0.1:'+address.port+(privateStore?operationalPrefix:'/api/academic/v1')+path,
      {method,headers:{'Content-Type':'application/json',Origin:from,...(credentials?{Cookie:credentials.cookie,Authorization:'Bearer '+credentials.token}:{})},
        ...(data?{body:JSON.stringify(data)}:{})});
  }
  async function result(response:Promise<Response>,status:number) {
    const res=await response;
    const data=await res.json();
    assert.equal(res.status,status,JSON.stringify(data));
    return data;
  }
  async function register(name:string) {
    const username=name+'-'+stamp;
    const email=username+'@example.test';
    const registration=await request('/register',undefined,{username,email,name,password,accepted:true,firebasePreview:'on'},'POST',false);
    assert.equal(registration.status,201);
    const {account}=await registration.json();
    uids.push(account.id);
    await auth.updateUser(account.id,{emailVerified:true});
    const token=await emulatorPasswordToken(email,password);
    const cookie=registration.headers.getSetCookie().find(line=>line.startsWith('cs_academic_session='))!.split(';')[0]!;
    const credentials={cookie,token};
    await result(request('/account',credentials,{}),200);
    return {id:account.id,email,credentials};
  }
  const owner=await register('writer'), member=await register('reader'), outsider=await register('outside');
  const accountEndpoint='http://'+process.env.FIRESTORE_EMULATOR_HOST+
    '/v1/projects/demo-codesentinel/databases/(default)/documents/operational/'+namespace+'/accounts/'+owner.id;
  assert.equal((await fetch(accountEndpoint)).status,403);
  assert.equal((await fetch(accountEndpoint,{headers:{Authorization:'Bearer '+owner.credentials.token}})).status,403);
  assert.equal((await fetch(accountEndpoint,{method:'PATCH',headers:{'Content-Type':'application/json',Authorization:'Bearer '+owner.credentials.token},
    body:JSON.stringify({fields:{name:{stringValue:'Unauthorized edit'}}})})).status,403);
  await result(request('/session'),401);
  await result(request('/session',{...owner.credentials,token:outsider.credentials.token}),401);
  await result(request('/profile',owner.credentials,{name:'Blocked',username:'blocked-'+stamp},'PATCH',true,'http://127.0.0.1:1'),403);
  const renamed=await result(request('/profile',owner.credentials,{name:'Native Firestore Profile',username:'renamed-'+stamp},'PATCH'),200);
  assert.equal(renamed.id,owner.id);
  await result(request('/profile',outsider.credentials,{name:'Conflicting Profile',username:renamed.username},'PATCH'),409);
  const workspace=await result(request('/workspaces',owner.credentials,{name:'Native Firestore Organization'}),201);
  const w='/workspaces/'+workspace.id;
  await result(request(w+'/repositories',outsider.credentials),404);
  const invite=await result(request(w+'/invitations',owner.credentials,{email:member.email}),201);
  assert.equal((await root.collection('invitations').doc(invite.token).get()).exists,false);
  await result(request('/invitations/accept',outsider.credentials,{token:invite.token}),404);
  await result(request('/invitations/accept',member.credentials,{token:invite.token}),200);
  await result(request('/invitations/accept',member.credentials,{token:invite.token}),404);
  await result(request(w+'/members/'+member.id,member.credentials,{role:'owner'},'PATCH'),403);
  await result(request(w+'/members/'+owner.id,owner.credentials,{role:'member'},'PATCH'),409);
  await result(request(w+'/members/'+member.id,owner.credentials,{role:'admin'},'PATCH'),200);
  const repo=await result(request(w+'/repositories',member.credentials,{name:'Synthetic source repository'}),201);
  await result(request(w+'/repositories',owner.credentials,{name:'SYNTHETIC SOURCE REPOSITORY'}),409);
  assert.equal((await result(request(w+'/members',owner.credentials),200)).length,2);
  assert.ok((await result(request(w+'/audit',owner.credentials),200)).length>=3);
  await result(request(w+'/members/'+member.id,owner.credentials,{role:'member'},'PATCH'),200);
  await result(request(w+'/repositories',member.credentials,{name:'Role already removed'}),403);
  await result(request(w+'/audit',member.credentials),403);
  const scan=await result(request(w+'/scans',owner.credentials,{language:'javascript',fileName:'display.js',repositoryId:repo.id,
    source:'function render(node, text) { node.innerHTML = text; }\n'}),201);
  assert.equal(scan.state,'completed');
  const detail=await result(request(w+'/scans/'+scan.id,owner.credentials),200);
  const finding=detail.findings.find((row:{ruleId:string})=>row.ruleId==='CS-003');
  assert.ok(finding);
  const reviews=w+'/scans/'+scan.id+'/findings/'+finding.id+'/reviews';
  const review={status:'in_review',rationale:'Synthetic review with saved evidence',expectedVersion:0};
  const [first,second]=await Promise.all([request(reviews,owner.credentials,review),request(reviews,member.credentials,review)]);
  assert.deepEqual([first.status,second.status].sort(),[201,409]);
  const copyPath=w+'/scans/'+scan.id+'/copy';
  const correction='function render(node, text) { node.textContent = text; }\n';
  await result(request(copyPath,owner.credentials,{source:correction,expectedVersion:0}),200);
  assert.equal(await result(request(copyPath,member.credentials),200),null);
  const after=await result(request(w+'/scans',owner.credentials,{copyFrom:scan.id}),201);
  assert.equal(after.parentScanId,scan.id);
  assert.equal(after.outcome,'no_match');
  await result(request(w+'/scans/'+after.id,member.credentials),404);
  const ownScans=await result(request(w+'/scans',owner.credentials),200);
  assert.equal(ownScans.length,2);
  const memberScans=await result(request(w+'/scans',member.credentials),200);
  assert.equal(memberScans.length,1);
  const patch='diff --git a/check.js b/check.js\nnew file mode 100644\n--- /dev/null\n+++ b/check.js\n@@ -0,0 +1 @@\n+export const ready = true;\n';
  const prepush=await result(request(w+'/prepush',owner.credentials,{patch}),201);
  await result(request(w+'/prepush/'+prepush.id,member.credentials),404);
  const input={...blankContribution('issue'),title:'Synthetic draft',body:'Review details',target:{id:repo.id,name:''}};
  const draft=await result(request(w+'/contributions/drafts',owner.credentials,{input}),201);
  await result(request(w+'/contributions/drafts/'+draft.id,member.credentials),404);
  await result(request(w+'/contributions/drafts/'+draft.id,owner.credentials,{input:{...input,title:'Updated synthetic draft',body:'Updated review details'},expectedVersion:1},'PATCH'),200);
  await result(request(w+'/contributions/drafts/'+draft.id,owner.credentials,{input:{...input,title:'Stale draft',body:'Stale draft content'},expectedVersion:1},'PATCH'),409);

  await service.close();
  service=await start();
  assert.equal((await result(request('/session',owner.credentials),200)).account.name,renamed.name);
  assert.equal((await result(request(w+'/repositories',owner.credentials),200))[0].id,repo.id);
  assert.equal((await result(request(reviews,member.credentials),200))[0].version,1);
  assert.equal((await result(request(w+'/scans/'+scan.id+'/checkpoints',owner.credentials),200))[0].source,correction);
  assert.equal((await result(request(w+'/prepush/'+prepush.id,owner.credentials),200)).input.files.length,1);
  assert.equal((await result(request(w+'/contributions/drafts/'+draft.id,owner.credentials),200)).version,2);
  const point=await root.collection('workspaces').doc(workspace.id).collection('scans').doc(scan.id).get();
  assert.equal(point.get('outcome'),'findings');
  assert.deepEqual(await createOperationalStore(firestore,namespace).metrics(),{accounts:3,organizations:1,scans:2});
  let arrived!:()=>void;
  let release!:()=>void;
  const entered=new Promise<void>(resolve=>{arrived=resolve;});
  const pending=new Promise<void>(resolve=>{release=resolve;});
  beforeVerification=()=>{arrived();return pending;};
  const revokedRead=request(w+'/repositories',member.credentials);
  await entered;
  try{await result(request('/logout',member.credentials,{},'POST',false),200);}
  finally{release();}
  await result(revokedRead,401);
  beforeVerification=undefined;
  const sqlite=openDatabase(dbPath);
  try{
    for(const table of ['repositories','scans','findings','reviews','working_copies','checkpoint_versions','prepush_reviews','contribution_drafts']) {
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM '+table).get()?.n,0,table);
    }
    assert.equal(sqlite.prepare('SELECT name FROM users WHERE id=?').get(owner.id)?.name,'writer');
  }finally{sqlite.close();}
});
