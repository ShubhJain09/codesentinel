import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deleteApp } from 'firebase-admin/app';
import { blankContribution } from '../../shared/contributions.ts';
import { createWorkspace, digest, id, openDatabase } from '../db.ts';
import { hashPassword } from '../security.ts';
import { startServer } from '../main.ts';
import { createFirebaseEmulator, emulatorPasswordToken, verifyFirebaseIdentity } from './identity.ts';
import { discardSnapshot, inspectSnapshot, stageSnapshot } from './snapshot.ts';
import { createOperationalStore, operationalPrefix } from './operational.ts';
import { promoteSnapshot } from './promotion.ts';

test('validated synthetic snapshot promotes operational IDs and private historical data atomically',{timeout:80_000},async t=>{
  const {app,auth,firestore}=createFirebaseEmulator();
  const local=await mkdtemp(join(tmpdir(),'codesentinel-promotion-'));
  const fixture=join(local,'fixture.sqlite');
  const db=openDatabase(fixture);
  const run='promotion-test-'+randomUUID().slice(0,12);
  const namespace='promoted-'+randomUUID().slice(0,16);
  const different='promoted-'+randomUUID().slice(0,16);
  const directory=firestore.collection('operational');
  const key=randomBytes(32);
  const uid=id(), other=id();
  const stamp=randomUUID().slice(0,10);
  const user='migration-'+stamp;
  const outsider='outsider-'+stamp;
  const email=user+'@example.test';
  const outsideAddress=outsider+'@example.test';
  const password='synthetic-migration-password';
  const hash=await hashPassword(password);
  const time='2026-01-01T08:30:00.000Z';
  for(const [localId,name,address] of [[uid,user,email],[other,outsider,outsideAddress]] as const){
    db.prepare('INSERT INTO users(id,email,username,name,password,acceptedAt,emailVerifiedAt) VALUES (?,?,?,?,?,?,?)')
      .run(localId,address,name,name,hash,time,time);
    await auth.createUser({uid:localId,email:address,emailVerified:true,password});
    createWorkspace(db,localId,name,'personal');
  }
  const org=createWorkspace(db,uid,'Promotion organization','organization');
  db.prepare("INSERT INTO memberships VALUES (?,?,'member')").run(org.id,other);
  const repo=id(), scan=id(), finding=id(), copy=id(), execution=id(), push=id(), draft=id(), publication=id(), commit=id();
  db.prepare("INSERT INTO repositories VALUES (?,?,?,'github')").run(repo,org.id,'synthetic/promotion');
  db.prepare('INSERT INTO github_app_repositories VALUES (?,?,?)').run(repo,780,420);
  const sealed='synthetic-ciphertext-not-a-token';
  db.prepare('INSERT INTO github_app_grants VALUES (?,?,?,?,?)').run(org.id,uid,'fixture-generation',sealed,'fixture-login');
  const source='export const label = "text";\n';
  db.prepare(`INSERT INTO scans (id,workspaceId,repositoryId,actorId,scanKey,requestHash,language,fileName,sha256,profile,state,outcome,filesChecked,
    findingsCount,rulesDigest,engineVersion,startedAt,finishedAt,source) VALUES (?,?,?,?,?,?,'javascript','render.js',?,'uploaded','completed','findings',1,1,'fixture','1.146.0',?,?,?)`)
    .run(scan,org.id,repo,uid,'fixture-migration-scan','fixture-request',digest(source),time,time,source);
  db.prepare(`INSERT INTO findings (id,scanId,ruleId,severity,fileName,line,evidence,message,guidance,status,reviewVersion)
    VALUES (?,?,'CS-003','high','render.js',1,'Synthetic historical evidence','Historical finding','Use textContent','in_review',1)`).run(finding,scan);
  db.prepare('INSERT INTO reviews VALUES (?,?,?,?,?,?)').run(finding,1,uid,'in_review','Synthetic historical review',time);
  db.prepare('INSERT INTO working_copies VALUES (?,?,?,?,?,?)').run(copy,scan,uid,source,1,time);
  db.prepare('INSERT INTO checkpoint_versions VALUES (?,?,?,?)').run(copy,1,source,time);
  db.prepare(`INSERT INTO studio_executions (id,workspaceId,userId,scanId,version,sourceHash,language,action,status,startedAt,finishedAt,exitCode,stdout,proposalSource)
    VALUES (?,?,?,?,1,?,'javascript','test','completed',?,?,0,?,?)`).run(execution,org.id,uid,scan,digest(source),time,time,'fixture execution output','private proposed source');
  const changes={version:1,source:'patch',mode:'patch',repository:null,branch:null,baseRef:null,base:null,head:null,staged:[],unstaged:[],
    files:[{path:'render.js',oldPath:null,before:null,after:source}]};
  db.prepare('INSERT INTO prepush_reviews VALUES (?,?,?,?,?)').run(push,org.id,uid,JSON.stringify(changes),time);
  const input={...blankContribution('issue'),target:{id:repo,name:''},title:'Synthetic report',body:'Synthetic report body'};
  db.prepare('INSERT INTO contribution_drafts VALUES (?,?,?,?,?,?)').run(draft,org.id,uid,4,JSON.stringify({input,evidence:'Prior evidence'}),time);
  db.prepare("INSERT INTO contribution_publications VALUES (?,?,4,?,'published',?,?,?,?)").run(publication,draft,'fixture-fingerprint',
    JSON.stringify({repository:'synthetic/promotion',body:'Private approval payload'}),JSON.stringify({number:7,author:'fixture-owner'}),0,0);
  db.prepare("INSERT INTO prepush_publications VALUES (?,?,?,?,'fixture-hash','prepared','{}',NULL,?)").run(commit,push,'synthetic/promotion','review',1);
  let service:Awaited<ReturnType<typeof startServer>>|undefined;
  t.after(async()=>{
    await service?.close();
    db.close();
    await firestore.recursiveDelete(directory.doc(namespace));
    await firestore.recursiveDelete(directory.doc(different));
    await discardSnapshot(firestore,run);
    for(const userId of [uid,other])await auth.deleteUser(userId);
    await firestore.terminate();
    await deleteApp(app);
    await rm(local,{recursive:true,force:true});
  });

  const sourceManifest=inspectSnapshot(db);
  await stageSnapshot(db,firestore,run,key);
  await assert.rejects(promoteSnapshot(firestore,run,randomBytes(32),different));
  assert.equal((await directory.doc(different).get()).exists,false);
  const moved=await promoteSnapshot(firestore,run,key,namespace);
  assert.ok(moved.documents>15);
  await assert.rejects(promoteSnapshot(firestore,run,key,namespace));
  assert.deepEqual(inspectSnapshot(db),sourceManifest);
  const root=directory.doc(namespace);
  assert.equal((await root.get()).get('status'),'promoted');
  const nativeGrant=await root.collection('workspaces').doc(org.id).collection('privateGitHubGrants').doc(uid).get();
  assert.equal(nativeGrant.get('sealed'),sealed);
  assert.equal(nativeGrant.get('authorization'),'reauthorize');
  assert.equal((await root.collection('accounts').doc(uid).get()).get('password'),undefined);

  const origin='http://127.0.0.1:5244';
  service=await startServer({origin,host:'127.0.0.1',port:0,dbPath:fixture,
    operationalStore:createOperationalStore(firestore,namespace),
    engine:process.env.CS_TEST_SEMGREP??'semgrep',
    accountSecurity:{oauth:{},firebasePassword:emulatorPasswordToken,firebaseIdentity:token=>verifyFirebaseIdentity(auth,token)}});
  const address=service.server.address();
  assert.ok(address&&typeof address==='object');
  const url='http://127.0.0.1:'+address.port;
  const login=async(address:string)=>{
    const response=await fetch(url+'/api/academic/v1/firebase/password',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},
      body:JSON.stringify({email:address,password})});
    assert.equal(response.status,200);
    return response.headers.getSetCookie().find(line=>line.startsWith('cs_academic_session='))!.split(';')[0]!;
  };
  const caller=await login(email), stranger=await login(outsideAddress);
  const request=async(cookie:string,path:string,data?:object)=>{
    const response=await fetch(url+operationalPrefix+path,{method:data?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin,Cookie:cookie},
      ...(data?{body:JSON.stringify(data)}:{})});
    return {status:response.status,data:await response.json()};
  };
  assert.equal((await request(caller,'/session')).status,401);
  assert.equal((await request(caller,'/browser',{password:'wrong-test-password'})).status,403);
  assert.equal((await request(caller,'/browser',{password})).status,200);
  assert.equal((await request(stranger,'/browser',{password})).status,200);
  const session=await request(caller,'/session');
  assert.equal(session.data.account.id,uid);
  assert.ok(session.data.workspaces.some((w:{id:string})=>w.id===org.id));
  const prefix='/workspaces/'+org.id;
  const scanRead=await request(caller,prefix+'/scans/'+scan);
  assert.equal(scanRead.data.scan.id,scan);
  assert.equal(scanRead.data.findings[0].id,finding);
  const copyRead=await request(caller,prefix+'/scans/'+scan+'/copy');
  assert.equal(copyRead.data.id,copy);
  const publications=await request(caller,prefix+'/publication-history');
  assert.deepEqual(publications.data.map((p:{id:string})=>p.id).sort(),[publication,commit].sort());
  assert.equal(publications.data.find((p:{id:string})=>p.id===commit).state,'archived');
  assert.doesNotMatch(JSON.stringify(publications.data),/Private approval/);
  const studio=await request(caller,prefix+'/studio-history');
  assert.equal(studio.data[0].id,execution);
  assert.equal(studio.data[0].stdout,'fixture execution output');
  assert.doesNotMatch(JSON.stringify(studio.data),/private proposed source/);
  assert.deepEqual((await request(caller,prefix+'/github-app/status')).data,{state:'reauthorize',login:'fixture-login'});
  for(const path of ['/publication-history','/studio-history']){
    assert.deepEqual((await request(stranger,prefix+path)).data,[]);
  }
  await auth.updateUser(uid,{disabled:true});
  assert.equal((await request(caller,prefix+'/publication-history')).status,401);
});
