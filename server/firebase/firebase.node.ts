import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { deleteApp } from 'firebase-admin/app';
import { createFirebaseEmulator, emulatorPasswordAccounts, emulatorPasswordToken, importSyntheticAccounts, verifyFirebaseIdentity } from './identity.ts';
import { createWorkspace,digest,id,openDatabase } from '../db.ts';
import { hashPassword } from '../security.ts';
import { sealFactor,newFactorSecret } from '../account-factors.ts';
import { discardSnapshot,inspectSnapshot,restoreSnapshot,stageSnapshot,validateSnapshot } from './snapshot.ts';
import { createPlatformDirectory } from './platform.ts';
import { startServer } from '../main.ts';
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const config={origin:'http://127.0.0.1:5244',host:'127.0.0.1'};
const password='isolated-firebase-fixture-password';
const credentials=async(email:string)=>{
  const response=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true}),signal:AbortSignal.timeout(5000),
  });
  return {status:response.status,data:await response.json()};
};
test('identity bridge, private snapshot, Firestore rules and platform directory',{timeout:80_000},async t=>{
  const {app,auth,firestore}=createFirebaseEmulator();
  const dir=await mkdtemp(join(tmpdir(),'codesentinel-firebase-fixture-'));
  const path=join(dir,'fixture.sqlite'), db=openDatabase(path);
  const names=['operator','member','second-owner'];
  const ids=names.map(()=>id());
  const emails=names.map(name=>name+'-'+randomUUID().slice(0,8)+'@example.test');
  const key=randomBytes(32), snapshotKey=randomBytes(32);
  const recovery='abc123-def456-abc567-def789';
  const hash=await hashPassword(password);
  for (const [index,uid] of ids.entries()){
    db.prepare('INSERT INTO users(id,email,username,name,password,acceptedAt,emailVerifiedAt) VALUES (?,?,?,?,?,?,?)')
      .run(uid,emails[index]!,names[index]!,names[index]!,hash,'2026-01-01','2026-01-01');
    createWorkspace(db,uid,names[index]!,'personal');
  }
  const owner=ids[0]!, member=ids[1]!, second=ids[2]!;
  db.prepare('UPDATE users SET totpSecret=? WHERE id=?').run(sealFactor(newFactorSecret(),key,owner),owner);
  db.prepare('INSERT INTO recovery_codes VALUES (?,?)').run(owner,digest(recovery));
  for(let i=0;i<2;i++)db.prepare('INSERT INTO phone_requests VALUES (?,?,?)').run(owner,digest('synthetic-phone'),0);
  const home=db.prepare('SELECT workspaceId FROM memberships WHERE userId=?').get(owner)!.workspaceId;
  db.prepare('INSERT INTO prepush_reviews VALUES (?,?,?,?,?)').run(id(),home!,owner,'x'.repeat(1024*1024+75),'2026-01-01');
  const run='snapshot-'+randomUUID();
  const namespace='roles-test-'+randomUUID();
  const directory=createPlatformDirectory(auth,firestore,namespace);
  const service=await startServer({...config,port:0,dbPath:path,
    accountSecurity:{oauth:{},totpKey:key,firebasePassword:emulatorPasswordToken,firebasePasswordAccounts:emulatorPasswordAccounts(auth),firebaseIdentity:token=>verifyFirebaseIdentity(auth,token),platform:directory}});
  t.after(async()=>{
    await service.close();db.close();
    try {await discardSnapshot(firestore,run);}catch {/* already discarded or staging failed before creation */}
    await firestore.recursiveDelete(firestore.collection('platformControl').doc(namespace));
    await firestore.terminate();
    await deleteApp(app);
    await rm(dir,{recursive:true,force:true});
  });

  await t.test('standard scrypt import metadata is accepted but the emulator cannot verify imported hashes',async()=>{
    assert.equal(await importSyntheticAccounts(auth,db),ids.length);
    await assert.rejects(importSyntheticAccounts(auth,db),/already exists/);
    const signed=await credentials(emails[0]!);
    assert.equal(signed.status,400);
    assert.equal(signed.data.error?.message,'INVALID_PASSWORD');
    // Firebase Tools uses its own emulator hash implementation on sign-in.
    // Set known passwords only on these disposable emulator users for the independent sign-in tests.
    for(const uid of ids)await auth.updateUser(uid,{password});
  });

  const signIn=async(index:number)=>{
    const response=await credentials(emails[index]!);
    assert.equal(response.status,200);
    return String(response.data.idToken);
  };
  const address=service.server.address();
  assert.ok(address&&typeof address==='object');
  const base='http://127.0.0.1:'+address.port+'/api/academic/v1';
  const http=async(route:string,body?:object,cookie?:string,token?:string)=>{
    return fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:config.origin,...(cookie?{Cookie:cookie}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
  };

  await t.test('Firestore deny rules and encrypted chunked parity with rollback',async()=>{
    const expected=inspectSnapshot(db);
    assert.equal(Object.keys(expected).length,30);
    assert.equal(expected.prepush_reviews.count,1);
    const endpoint='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/demo-codesentinel/databases/(default)/documents/migrationRuns/'+run;
    assert.deepEqual(await stageSnapshot(db,firestore,run,snapshotKey),expected);
    await validateSnapshot(firestore,run,snapshotKey);
    assert.equal((await fetch(endpoint)).status,403);
    const browserToken=await signIn(1);
    assert.equal((await fetch(endpoint,{headers:{Authorization:'Bearer '+browserToken}})).status,403);
    assert.equal((await fetch(endpoint,{method:'PATCH',headers:{Authorization:'Bearer '+browserToken,'Content-Type':'application/json'},body:JSON.stringify({fields:{status:{stringValue:'tampered'}}})})).status,403);
    await assert.rejects(validateSnapshot(firestore,run,randomBytes(32)));
    const restored=openDatabase(join(dir,'restored.sqlite'));
    try {
      await assert.rejects(restoreSnapshot(firestore,run,randomBytes(32),restored));
      assert.ok(Object.values(inspectSnapshot(restored)).every(table=>table.count===0));
      await restoreSnapshot(firestore,run,snapshotKey,restored);
      assert.deepEqual(inspectSnapshot(restored),expected);
      await assert.rejects(restoreSnapshot(firestore,run,snapshotKey,restored),/empty SQLite/);
    }finally{restored.close();}
    await discardSnapshot(firestore,run);
    await assert.rejects(validateSnapshot(firestore,run,snapshotKey),/not validated/);
    assert.deepEqual(inspectSnapshot(db),expected);
  });

  let ownerSession='';
  await t.test('Firebase identity exchange preserves MFA and app session boundary',async()=>{
    const token=await signIn(0);
    const passwordSignIn=await http('/firebase/password',{email:emails[1],password});
    assert.equal(passwordSignIn.status,200);
    assert.equal((await passwordSignIn.json()).account.id,member);
    const memberSession=passwordSignIn.headers.getSetCookie().find(line=>line.startsWith('cs_academic_session='))!.split(';')[0]!;
    assert.deepEqual(await http('/platform/access',undefined,memberSession).then(r=>r.json()),{role:null});
    assert.equal((await http('/platform',undefined,memberSession,await signIn(1))).status,403);

    assert.equal((await http('/firebase/exchange',{idToken:'invalid.fixture'})).status,401);
    assert.equal((await http('/firebase/exchange',{idToken:token})).status,403);
    const partial=await http('/firebase/password',{email:emails[0],password});
    assert.equal(partial.status,200);
    const state=await partial.json();
    assert.equal(state.authStep,'two-factor');
    assert.equal(state.account,null);
    const cookie=partial.headers.getSetCookie().find(line=>line.startsWith('cs_academic_factor='))!.split(';')[0]!;
    assert.equal((await http('/platform',undefined,cookie,token)).status,401);
    const factor=await http('/factor/login',{code:recovery},cookie);
    assert.equal(factor.status,200);
    const session=factor.headers.getSetCookie().find(line=>line.startsWith('cs_academic_session='))!.split(';')[0]!;
    ownerSession=session;
    assert.equal((await http('/session',undefined,session).then(r=>r.json())).account.id,owner);
    assert.equal((await http('/factor/login',{code:recovery},cookie)).status,401);
    assert.equal((await http('/platform',undefined,session,token)).status,403);
    await directory.bootstrap(owner);
    assert.equal((await http('/platform',undefined,session,token)).status,403);
    const fresh=await signIn(0);
    const verified=await http('/platform',undefined,session,fresh);
    assert.equal(verified.status,200);
    assert.equal((await verified.json()).counts.accounts,3);
    const accessible=await http('/platform/access',undefined,session).then(r=>r.json());
    assert.equal(accessible.role,'platform-owner');
    const listing=await http('/platform/view',{password},session);
    assert.equal(listing.status,200);
    const payload=await listing.json();
    assert.equal(payload.accounts.length,3);
    assert.ok(payload.accounts.every((a:Record<string,unknown>)=>!('password' in a)&&!('email' in a)));
    assert.equal((await http('/platform/roles',{password,target:owner,role:null},session)).status,403);
    assert.equal((await http('/platform/roles',{password,target:member,role:'platform-admin'},session)).status,200);
    assert.equal((await http('/platform',undefined,session,await signIn(1))).status,403);
  });

  await t.test('platform account actions revalidate MFA, preserve ownership and revoke both session types',async()=>{
    const user=await http('/firebase/password',{email:emails[1],password});
    assert.equal(user.status,200);
    const session=user.headers.getSetCookie().find(line=>line.startsWith('cs_academic_session='))!.split(';')[0]!;
    const oldToken=await signIn(1);
    assert.equal((await http('/platform/accounts',{password,target:owner,action:'suspend'},session)).status,403);
    const org=createWorkspace(db,member,'Only owner fixture','organization');
    assert.equal((await http('/platform/accounts',{password,target:member,action:'suspend'},ownerSession)).status,409);
    db.prepare('DELETE FROM memberships WHERE workspaceId=?').run(org.id);
    db.prepare('DELETE FROM workspaces WHERE id=?').run(org.id);
    await delay(1100); // Firebase Auth measures refresh-token revocation in whole seconds.
    assert.equal((await http('/platform/accounts',{password,target:member,action:'revoke'},ownerSession)).status,200);
    assert.equal((await http('/session',undefined,session).then(r=>r.json())).account,null);
    await assert.rejects(verifyFirebaseIdentity(auth,oldToken));
    const replacement=await http('/firebase/password',{email:emails[1],password});
    assert.equal(replacement.status,200);
    const newSession=replacement.headers.getSetCookie().find(line=>line.startsWith('cs_academic_session='))!.split(';')[0]!;
    await delay(1100); // Refresh the independent password proof to avoid sharing the old issued token.
    assert.equal((await http('/platform/accounts',{password,target:member,action:'suspend'},ownerSession)).status,200);
    assert.equal((await http('/session',undefined,newSession).then(r=>r.json())).account,null);
    assert.equal((await auth.getUser(member)).disabled,true);
    assert.equal((await credentials(emails[1]!)).status,400);
    assert.equal((await http('/platform/accounts',{password,target:member,action:'reactivate'},ownerSession)).status,200);
    assert.equal((await auth.getUser(member)).disabled,false);
    assert.equal((await http('/session',undefined,newSession).then(r=>r.json())).account,null);
    assert.equal((await credentials(emails[1]!)).status,200);
    assert.match(JSON.stringify(await http('/platform',undefined,ownerSession,await signIn(0)).then(r=>r.json())),/account\.suspend\.completed/);
  });

  await t.test('platform roles are explicit, scoped, audited and fail closed on revocation',async()=>{
    const token=await signIn(0);
    await assert.rejects(directory.bootstrap(second),/already initialized/);
    await assert.rejects(directory.changeRole(token,owner,owner,null),/another administrator/);
    await directory.changeRole(token,owner,member,'platform-admin');
    const admin=await signIn(1);
    assert.equal((await directory.view(admin,member)).role,'platform-admin');
    await assert.rejects(directory.managePublication(admin,member,{action:'enable'},()=>{}),/platform owner/);
    await assert.rejects(directory.changeRole(admin,member,member,'platform-owner'),/platform owner/);
    await directory.changeRole(token,owner,second,'platform-owner');
    await directory.changeRole(token,owner,member,null);
    await assert.rejects(directory.view(admin,member),/platform role/);
    assert.ok((await directory.view(token,owner)).audit.length>=4);
    await auth.updateUser(member,{disabled:true});
    await assert.rejects(verifyFirebaseIdentity(auth,admin));
  });

  await t.test('only a verified platform owner can control publication scopes and emergency disablement',async()=>{
    const ownerProof=await signIn(0);
    const workspace=createWorkspace(db,owner,'Publication fixture organization','organization');
    const repoId=id();
    db.prepare("INSERT INTO repositories VALUES (?,?,?,'github')").run(repoId,workspace.id,'synthetic/publication-fixture');
    db.prepare("INSERT INTO github_app_repositories VALUES (?,?,?)").run(repoId,101,202);
    const target={user:owner,workspace:workspace.id,repository:101,installation:202};
    assert.equal(await directory.publicationRevision(target,'issue'),null);
    assert.equal((await http('/platform/publication',{action:'enable',password})).status,401);
    const begin=await http('/platform/publication',{action:'grant',password,...target,operations:['issue','commit']},ownerSession);
    assert.equal(begin.status,200);
    assert.equal(await directory.publicationRevision(target,'issue'),null);
    assert.equal((await http('/platform/publication',{action:'enable',password},ownerSession)).status,200);
    const previous=await directory.publicationRevision(target,'issue');
    assert.ok(previous);
    assert.equal(await directory.publicationRevision({...target,user:member},'issue'),null);
    assert.equal(await directory.publicationRevision({...target,repository:102},'issue'),null);
    assert.equal(await directory.publicationRevision({...target,workspace:String(home)},'issue'),null);
    assert.equal(await directory.publicationRevision(target,'pull'),null);
    assert.equal((await http('/platform/publication',{action:'disable',password},ownerSession)).status,200);
    assert.equal(await directory.publicationRevision(target,'issue'),null);
    assert.equal((await http('/platform/publication',{action:'enable',password},ownerSession)).status,200);
    assert.notEqual(await directory.publicationRevision(target,'issue'),previous);
    assert.equal((await http('/platform/publication',{action:'revoke',password,...target},ownerSession)).status,200);
    assert.equal(await directory.publicationRevision(target,'commit'),null);
    assert.ok((await directory.view(ownerProof,owner)).audit.some(event=>event.action==='publication.revoke'));
  });

  await t.test('synthetic Google and GitHub sign-up, subject continuity and explicit linking',async()=>{
    const mockProvider=async(providerId:string,sub:string,email:string,idToken?:string)=>{
      const postBody=new URLSearchParams({providerId,id_token:JSON.stringify({sub,email,email_verified:true})}).toString();
      const response=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestUri:'http://localhost',postBody,returnSecureToken:true,idToken}),
      });
      assert.equal(response.status,200);
      const result=await response.json();
      assert.ok(result.idToken);
      return String(result.idToken);
    };
    const stamp=randomUUID().slice(0,8);
    const googleSub='google-'+stamp, githubSub='github-'+stamp, email='oauth-'+stamp+'@example.test';
    const google=await mockProvider('google.com',googleSub,email);
    assert.equal((await http('/firebase/exchange',{idToken:google})).status,403);
    const signed=await http('/firebase/signup',{idToken:google,username:'oauth-'+stamp,name:'Synthetic OAuth',accepted:true});
    assert.equal(signed.status,201);
    const {account}=await signed.json();
    const session=signed.headers.getSetCookie().find(line=>line.startsWith('cs_academic_session='))!.split(';')[0]!;
    assert.equal((await http('/firebase/exchange',{idToken:google})).status,401);
    const linked=await mockProvider('github.com',githubSub,email,google);
    assert.equal((await http('/firebase/exchange',{idToken:linked})).status,403);
    assert.equal((await http('/firebase/link',{idToken:linked})).status,403);
    assert.equal((await http('/firebase/link',{idToken:linked},session)).status,200);
    const solo=await mockProvider('github.com','standalone-'+stamp,'standalone-'+stamp+'@example.test');
    const githubSignup=await http('/firebase/signup',{idToken:solo,username:'git-'+stamp,name:'Synthetic GitHub',accepted:true});
    assert.equal(githubSignup.status,201);
    await delay(1100);
    const nextGithub=await mockProvider('github.com',githubSub,email);
    const githubExchange=await http('/firebase/exchange',{idToken:nextGithub});
    assert.equal(githubExchange.status,200);
    assert.equal((await githubExchange.json()).account.id,account.id);
  });


  await t.test('synthetic native password registration binds a stable Firebase UID',async()=>{
    const suffix=randomUUID().slice(0,8);
    const email='new-'+suffix+'@example.test';
    const register=await http('/register',{email,username:'new-'+suffix,name:'New synthetic',password,accepted:true,firebasePreview:'on'});
    assert.equal(register.status,201);
    const {account}=await register.json();
    assert.equal((await auth.getUser(account.id)).email,email);
    const signIn=await http('/firebase/password',{email,password});
    assert.equal(signIn.status,200);
    assert.equal((await signIn.json()).account.id,account.id);
    assert.equal((await http('/firebase/password',{email,password:'invalid-password'})).status,401);
  });

});
