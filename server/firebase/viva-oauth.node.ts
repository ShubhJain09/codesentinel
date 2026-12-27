import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Auth } from 'firebase-admin/auth';
import { startServer } from '../main.ts';
import { verifyVivaIdentity } from './viva-auth.ts';

const email='approved-account@example.com';
const passwordEmail='approved-password@example.com';
const other='unapproved@example.com';
const origin='http://127.0.0.1:5245';
const providerWeb={authDomain:'codesentinel-d67ca.firebaseapp.com',projectId:'codesentinel-d67ca',apiKey:'public-fixture',appId:'1:123:web:abc',google:true,github:true};

test('live Firebase claims require project, approved email, verification, fresh session and exact subject',async()=>{
  let data={aud:'codesentinel-d67ca',uid:'FirebaseOpaqueUser1',email,email_verified:true,auth_time:Date.now()/1000,
    firebase:{sign_in_provider:'google.com',identities:{'google.com':['google-subject']}}};
  const mock={async verifyIdToken(_token:string,revoked:boolean){assert.equal(revoked,true);return data;}} as unknown as Auth;
  const approved=async(value:string)=>value===email;
  assert.deepEqual((await verifyVivaIdentity(mock,'synthetic',approved)).subjects,['google-subject']);
  data={...data,email:other};
  await assert.rejects(verifyVivaIdentity(mock,'synthetic',approved));
  data={...data,email,email_verified:false};
  await assert.rejects(verifyVivaIdentity(mock,'synthetic',approved));
  assert.equal((await verifyVivaIdentity(mock,'synthetic',approved,true)).emailVerified,false);
  data={...data,email_verified:true,aud:'unrelated-project'};
  await assert.rejects(verifyVivaIdentity(mock,'synthetic',approved));
});

test('Firebase OAuth exchange keeps accounts separate; password recovery uses an explicit Firebase verification gate',async t=>{
  const uid='FirebaseOpaqueUser1';
  const common={uid,email,emailVerified:true,provider:'google.com',subjects:['google-subject'],projectId:'codesentinel-d67ca'};
  const identities={
    primary:common,
    returning:common,
    wrongAccount:{...common,uid:'FirebaseOpaqueUser2',provider:'github.com',subjects:['other-subject']},
    linked:{...common,provider:'github.com',subjects:['github-subject']},
  };
  let passwordId='',passwordVerified=false,providerLinked=false,verificationCount=0,recoveryCount=0;
  const mockPlatform={roleFor:async()=>{throw new Error('An ordinary user must not reach platform lookup.');}} as never;
  const app=await startServer({origin,host:'127.0.0.1',port:0,dbPath:':memory:',accountSecurity:{oauth:{},firebaseLive:true,
    firebaseWeb:providerWeb,platform:mockPlatform,firebasePasswordAllowed:async address=>address===passwordEmail,
    firebasePasswordAccounts:{create:async(id)=>{passwordId=id;},discard:async()=>{}},
    firebasePassword:async()=>passwordVerified?'verified-password':'pending-password',
    firebasePendingIdentity:async token=>{
      assert.ok(token==='verified-password'||token==='pending-password');
      return {uid:passwordId,email:passwordEmail,emailVerified:passwordVerified,provider:'password',subjects:[],projectId:'codesentinel-d67ca'};
    },
    firebaseIdentity:async token=>{
      const proof=identities[token as keyof typeof identities];
      if(!proof)throw new Error('Unavailable proof');
      return proof;
    },
    firebaseProviderSubject:async(id,provider)=>{
      assert.equal(id,uid);
      return provider==='github'&&providerLinked?'github-subject':undefined;
    },
    firebaseVerification:async token=>{assert.equal(token,'pending-password');verificationCount++;},
    firebaseRecovery:async address=>{assert.equal(address,passwordEmail);recoveryCount++;},
  }});
  t.after(()=>app.close());
  const address=app.server.address();
  assert.ok(address&&typeof address==='object');
  const base='http://127.0.0.1:'+address.port+'/api/academic/v1';
  const request=(route:string,data?:object,cookie?:string)=>fetch(base+route,{method:data?'POST':'GET',
    headers:{Origin:origin,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(data?{body:JSON.stringify(data)}:{})});
  const cookie=(response:Response,name:string)=>response.headers.getSetCookie().find(entry=>entry.startsWith(name+'='))?.split(';')[0];
  const signup={idToken:'primary',name:'Approved Account',username:'approved-account',accepted:true};
  const result=await request('/firebase/signup',signup);
  assert.equal(result.status,201);
  const primary=cookie(result,'cs_academic_session');
  assert.ok(primary);
  const member=await result.json();
  assert.ok(member.account.id);
  assert.equal(member.workspaces.length,1);
  assert.deepEqual(await (await request('/platform/access',undefined,primary)).json(),{role:null});
  assert.equal((await request('/platform',undefined,primary)).status,403);
  assert.equal((await request('/firebase/signup',{...signup,idToken:'wrongAccount',username:'different-user'})).status,409);
  assert.equal((await request('/firebase/exchange',{idToken:'wrongAccount'})).status,409);
  assert.equal((await request('/firebase/exchange',{idToken:'linked'})).status,403);
  assert.equal((await request('/firebase/exchange',{idToken:'returning'})).status,200);
  assert.equal((await request('/firebase/link-check',{idToken:'wrongAccount',provider:'google'},primary)).status,403);
  assert.equal((await request('/firebase/link-check',{idToken:'primary',provider:'github'},primary)).status,200);
  assert.equal((await request('/firebase/link-provider',{idToken:'primary',provider:'github'},primary)).status,403);
  providerLinked=true;
  assert.equal((await request('/firebase/link-provider',{idToken:'primary',provider:'github'},primary)).status,200);
  assert.equal((await request('/firebase/exchange',{idToken:'linked'})).status,200);
  const provisioned=await request('/register',{name:'Approved Password',username:'approved-password',email:passwordEmail,password:'isolated-password-fixture',accepted:true});
  assert.equal(provisioned.status,201);
  assert.equal(cookie(provisioned,'cs_academic_session')?.endsWith('='),true);
  const pending=cookie(provisioned,'cs_email_setup');
  assert.ok(pending);
  assert.equal((await provisioned.json()).authStep,'verify-email');
  assert.equal((await request('/firebase/verification-pending',{},pending)).status,200);
  assert.equal(verificationCount,1);
  const blocked=await request('/firebase/password',{email:passwordEmail,password:'isolated-password-fixture'});
  assert.equal((await blocked.json()).account,null);
  passwordVerified=true;
  const verified=await request('/firebase/password',{email:passwordEmail,password:'isolated-password-fixture'});
  assert.equal((await verified.json()).account.id,passwordId);
  assert.equal((await request('/firebase/recovery',{email:other})).status,200);
  assert.equal((await request('/firebase/recovery',{email:passwordEmail})).status,200);
  assert.equal(recoveryCount,1);
});
