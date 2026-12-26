import assert from 'node:assert/strict';
import {test} from 'node:test';
import {startServer} from './main.ts';
import {normalizePhone,smsConfiguration,syntheticSms} from './sms-verification.ts';
import type {AccountMailMessage} from './account-email.ts';
import type {AcademicSession,ProfileSetup} from '../shared/types.ts';

const origin='http://127.0.0.1:5225';
const country='US';
const phone='202-555-0142';
const email='synthetic-phone@example.test';
const password='synthetic-phone-verification-password';

test('normalizes national phone inputs and validates managed verification provider responses',async()=>{
  assert.equal(normalizePhone(phone,country),'+12025550142');
  assert.throws(()=>normalizePhone('555',country),/valid phone number/);
  assert.throws(()=>normalizePhone(phone,'invalid'),/calling country/);
  assert.equal(smsConfiguration({}),undefined);
  const sid='VE'+'1'.repeat(32);
  const destinations:string[]=[];
  let providerError:{status:number;code:number}|undefined;
  let checkStatus='approved';
  const provider=smsConfiguration({
    CS_SMS_LIVE_ENABLED:'1',CS_TWILIO_ACCOUNT_SID:'AC'+'2'.repeat(32),CS_TWILIO_AUTH_TOKEN:'synthetic',
    CS_TWILIO_VERIFY_SERVICE_SID:'VA'+'3'.repeat(32),
  },async(input,init)=>{
    const url=new URL(String(input)), values=new URLSearchParams(String(init?.body));
    assert.equal(url.origin,'https://verify.twilio.com');
    assert.equal(init?.redirect,'error');
    destinations.push(url.pathname);
    if(providerError)return Response.json({code:providerError.code,message:'Private provider detail'}, {status:providerError.status});
    if(url.pathname.endsWith('/Verifications')){
      assert.deepEqual(Object.fromEntries(values),{To:'+12025550142',Channel:'sms'});
      return Response.json({status:'pending',sid,to:'+12025550142'});
    }
    assert.equal(values.get('VerificationSid'),sid);
    return Response.json({status:checkStatus,sid,to:'+12025550142'});
  })!;
  assert.equal(await provider.send('+12025550142'),sid);
  assert.equal(await provider.verify('+12025550142',sid,'000000'),'approved');
  await assert.rejects(()=>provider.verify('+12025550143',sid,'000000'),/SMS unavailable/);
  assert.equal(destinations.length,3);
  checkStatus='pending';
  assert.equal(await provider.verify('+12025550142',sid,'000000'),'invalid');
  providerError={status:404,code:20404};
  assert.equal(await provider.verify('+12025550142',sid,'000000'),'expired');
  providerError={status:400,code:21608};
  await assert.rejects(()=>provider.send('+12025550142'),{status:422,
    message:'This number is not eligible for the Twilio trial. Use a number verified on the trial account.'});
  providerError={status:429,code:60203};
  await assert.rejects(()=>provider.send('+12025550142'),{status:429,
    message:'The SMS provider has limited verification requests. Wait before trying again.'});
});

test('phone enrollment is account-bound, rate-limited and gates new workspaces only when configured',async t=>{
  const messages:AccountMailMessage[]=[];
  let delivered='';
  const provider=syntheticSms(code=>{delivered=code;});
  await assert.rejects(()=>startServer({dbPath:'unused.sqlite',origin,port:0,accountSecurity:{oauth:{},sms:provider}}),
    /in-memory loopback/);
  const app=await startServer({dbPath:':memory:',origin,port:0,engine:'/nonexistent/semgrep',
    accountSecurity:{oauth:{},sms:provider,requirePhone:true,mail:async message=>{messages.push(message);}}});
  t.after(()=>app.close());
  const address=app.server.address();
  assert.ok(address&&typeof address==='object');
  const root='http://127.0.0.1:'+address.port+'/api/academic/v1';
  function browser(){
    const cookies=new Map<string,string>();
    return async <T=Record<string,unknown>>(path:string,data?:Record<string,unknown>)=>{
      const headers=new Headers({Cookie:[...cookies.values()].join('; ')});
      if(data!==undefined){headers.set('Content-Type','application/json');headers.set('Origin',origin);}
      const response=await fetch(root+path,{headers,method:data===undefined?'GET':'POST',...(data===undefined?{}:{body:JSON.stringify(data)})});
      for(const value of response.headers.getSetCookie()){
        const pair=value.split(';')[0]!, key=pair.split('=')[0]!;
        if(/Max-Age=0/.test(value))cookies.delete(key);else cookies.set(key,pair);
      }
      return {status:response.status,value:await response.json() as T};
    };
  }
  const user=browser(), second=browser(), outsider=browser();
  const login=async(call:ReturnType<typeof browser>,contact:string,username:string)=>{
    assert.equal((await call('/register',{name:'Synthetic Profile',username,email:contact,password,accepted:true})).status,201);
    const message=messages.at(-1);
    assert.ok(message?.kind==='verify'&&message.code);
    assert.equal((await call('/email/verify',{email:contact,code:message.code})).status,200);
    return (await call<AcademicSession>('/login',{email:contact,password})).value;
  };
  const session=await login(user,email,'synthetic-phone');
  const rival=await login(second,'synthetic-other@example.test','synthetic-other');
  const workspace='/workspaces/'+session.workspaces[0]!.id+'/overview';
  assert.deepEqual(session.onboarding,{required:true,pending:true});
  assert.equal((await user(workspace)).status,403);
  assert.equal((await user('/account/onboarding/complete',{})).status,403);
  assert.equal((await outsider('/account/onboarding/send',{phone,country})).status,401);
  assert.equal((await user('/account/onboarding/send',{phone:'202-555-0242',country})).status,403);
  const sent=await user<ProfileSetup>('/account/onboarding/send',{phone,country});
  assert.equal(sent.status,200);
  assert.equal(sent.value.phase,'code');
  assert.equal(sent.value.masked,'+1 ••••••0142');
  assert.ok(!JSON.stringify(sent.value).includes('+12025550142'));
  assert.equal((await user('/account/onboarding/send',{resend:true})).status,429);
  assert.equal((await second('/account/onboarding/send',{phone,country})).status,409);
  assert.equal((await second('/account/onboarding/verify',{code:delivered})).status,400);
  const wrong=delivered==='000000'?'111111':'000000';
  assert.equal((await user('/account/onboarding/verify',{code:wrong})).status,400);
  assert.equal((await user<ProfileSetup>('/account/onboarding/verify',{code:delivered})).value.verified,true);
  assert.equal((await user('/account/onboarding/verify',{code:delivered})).status,400);
  assert.equal((await user(workspace)).status,403);
  assert.deepEqual((await user<AcademicSession>('/account/onboarding/complete',{})).value.onboarding,{required:false,pending:false});
  assert.equal((await user(workspace)).status,200);
  assert.ok((await user<ProfileSetup>('/account/onboarding')).value.verifiedAt);
  assert.equal((await user('/workspaces/'+rival.workspaces[0]!.id+'/overview')).status,404);
  assert.equal((await user('/account/onboarding/send',{phone:'202-555-0143',country})).status,200);
  assert.equal((await user(workspace)).status,403);
  const invalid=delivered==='000000'?'111111':'000000';
  for(let i=0;i<5;i++)assert.equal((await user('/account/onboarding/verify',{code:invalid})).status,400);
  assert.equal((await user('/account/onboarding/verify',{code:delivered})).status,400);
  assert.equal((await user<ProfileSetup>('/account/onboarding')).value.phase,'expired');
});
