import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { Secret, TOTP } from 'otpauth';
import type { AcademicSession, AccountSecurity, OAuthSignupProfile } from '../shared/types.ts';
import { policies } from '../shared/policy.ts';
import { mailConfiguration, type AccountMailMessage } from './account-email.ts';
import { digest } from './db.ts';
import { startServer } from './main.ts';
import { verifierChallenge, type OAuthProvider } from './oauth.ts';

const origin='http://127.0.0.1:5188';
const password='synthetic-long-password';
const accessCode='synthetic-invite-for-tests';
const prefix='/api/academic/v1';

type TestContext=import('node:test').TestContext;
type Mail=AccountMailMessage;
type Grant={provider:OAuthProvider;authorize:URL;email:string|null;subject:string;invalid?:'nonce'|'audience'|'issuer'|'expiry'|'signature'|'unverified'|'client-rejected'|'access-expired'|'emails-down'};
async function fixture(t:TestContext,mailFailure?:()=>boolean) {
  const directory=await mkdtemp(join(tmpdir(),'cs-auth-security-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const dbPath=join(directory,'test.sqlite');
  const mail:Mail[]=[];
  const grants=new Map<string,Grant>();
  const google=await generateKeyPair('RS256');
  const wrongKeys=await generateKeyPair('RS256');
  const transport:typeof fetch=async (input,init)=>{
    const url=new URL(String(input));
    if(url.pathname==='/token'||url.pathname==='/login/oauth/access_token') {
      const form=new URLSearchParams(String(init?.body));
      const token=form.get('code')!;
      const grant=grants.get(token);
      assert.ok(grant,'synthetic grant exists');
      assert.equal(verifierChallenge(form.get('code_verifier')!),grant.authorize.searchParams.get('code_challenge'));
      assert.equal(form.get('redirect_uri'),origin+prefix+'/oauth/'+grant.provider+'/callback');
      if(grant.provider==='github'){
        if(grant.invalid==='client-rejected')return Response.json({error:'incorrect_client_credentials',error_description:'Synthetic provider detail'});
        return Response.json({access_token:token,token_type:'bearer',expires_in:30,refresh_token:'synthetic-unused-refresh'});
      }
      const jwt=await new SignJWT({nonce:grant.invalid==='nonce'?'different-nonce':grant.authorize.searchParams.get('nonce'),
        email:grant.email,email_verified:grant.invalid!=='unverified',name:'Provider Google Name',picture:'https://lh3.googleusercontent.com/a/google-synthetic=s96-c'})
        .setProtectedHeader({alg:'RS256'}).setSubject(grant.subject)
        .setIssuer(grant.invalid==='issuer'?'https://wrong.example.test':'https://accounts.google.com')
        .setAudience(grant.invalid==='audience'?'different-client':'test-google-client')
        .setIssuedAt().setExpirationTime(grant.invalid==='expiry'?Math.floor(Date.now()/1000)-30:'5m')
        .sign(grant.invalid==='signature'?wrongKeys.privateKey:google.privateKey);
      return Response.json({id_token:jwt});
    }
    assert.equal(url.hostname,'api.github.com');
    const token=new Headers(init?.headers).get('Authorization')?.slice(7);
    const grant=grants.get(token??'');
    assert.ok(grant);
    if(url.pathname==='/user'){
      if(grant.invalid==='access-expired')return new Response(null,{status:401});
      return Response.json({id:Number(grant.subject),email:null,name:'Provider GitHub Name',avatar_url:'https://avatars.githubusercontent.com/u/123?v=4'});
    }
    assert.equal(url.pathname,'/user/emails');
    if(grant.invalid==='emails-down')return new Response(null,{status:403});
    return Response.json(grant.email?[{email:grant.email,primary:true,verified:grant.invalid!=='unverified'}]:[]);
  };
  const app=await startServer({dbPath,origin,port:0,engine:'/nonexistent/semgrep',registrationCode:accessCode,
    accountSecurity:{oauth:{google:{id:'test-google-client',secret:'synthetic'},github:{id:'test-github-client',secret:'synthetic'},googleKeys:google.publicKey,transport},
      mail:async message=>{mail.push(message);if(mailFailure?.())throw new Error('Synthetic delivery failure');},totpKey:randomBytes(32)}});
  t.after(()=>app.close());
  const address=app.server.address();
  assert.ok(address&&typeof address==='object');
  const root='http://127.0.0.1:'+address.port;
  const sql=new DatabaseSync(dbPath);
  t.after(()=>sql.close());
  function browser() {
    const cookies=new Map<string,string>();
    async function call<T=Record<string,unknown>>(path:string,data?:unknown) {
      const headers=new Headers({Cookie:[...cookies.values()].join('; ')});
      if(data!==undefined) {headers.set('Origin',origin);headers.set('Content-Type','application/json');}
      const res=await fetch(root+prefix+path,{method:data===undefined?'GET':'POST',headers,
        redirect:'manual',...(data===undefined?{}:{body:JSON.stringify(data)})});
      for(const header of res.headers.getSetCookie()) {
        const pair=header.split(';')[0]!;
        const key=pair.split('=')[0]!;
        if(/Max-Age=0(?:;|$)/.test(header))cookies.delete(key);
        else cookies.set(key,pair);
      }
      return {status:res.status,location:res.headers.get('Location')??'',value:(res.status===303?{}:await res.json()) as T};
    }
    return {call,cookies};
  }
  const enrollment=(name:string)=>({name:'Synthetic '+name,username:name,email:name+'@example.test',password,accepted:true,
    termsVersion:policies.terms,privacyVersion:policies.privacy,registrationCode:accessCode});
  async function authorize(target:ReturnType<typeof browser>,provider:OAuthProvider,data:Record<string,unknown>) {
    const started=await target.call<{authorizationUrl:string}>('/oauth/'+provider+'/start',data);
    assert.equal(started.status,200);
    const authorize=new URL(started.value.authorizationUrl);
    assert.equal(authorize.searchParams.get('code_challenge_method'),'S256');
    assert.equal(authorize.searchParams.get('scope'),provider==='google'?'openid email profile':'user:email');
    return authorize;
  }
  function callback(provider:OAuthProvider,authorize:URL,subject:string,email:string|null,invalid?:Grant['invalid']) {
    const code=randomUUID();
    grants.set(code,{provider,authorize,subject,email,invalid});
    return '/oauth/'+provider+'/callback?'+new URLSearchParams({code,state:authorize.searchParams.get('state')!});
  }
  function link(kind:Mail['kind'],email:string) {
    const entry=mail.findLast(message=>message.kind===kind&&message.to===email);
    assert.ok(entry&&'url' in entry,'synthetic link email was queued');
    const url=new URL(entry.url);
    assert.equal(url.origin,origin);assert.equal(url.search,'');
    return new URLSearchParams(url.hash.slice(1)).get('token')!;
  }
  return {browser,sql,enrollment,authorize,callback,link,mail};
}

test('Google OIDC and GitHub OAuth validate identities, browser-bound state, invite and explicit linking',async t=>{
  const f=await fixture(t);
  const visitor=f.browser();
  const signup={...f.enrollment('google-sample'),mode:'register',returnTo:'/app/settings'};
  const start=await f.authorize(visitor,'google',{mode:'register',returnTo:'/app/settings'});
  const google=f.callback('google',start,'google-subject',signup.email);
  assert.match((await f.browser().call(google)).location,/problem=state/);
  assert.match((await visitor.call(google.replace(/state=.+/,'state=invalid'))).location,/problem=state/);
  assert.equal((await visitor.call(google)).location,'/auth/oauth-signup');
  assert.match((await visitor.call(google)).location,/problem=state/);
  assert.equal((await visitor.call<AcademicSession>('/session')).value.account,null);
  assert.equal((await f.browser().call('/oauth/signup',signup)).status,401);
  assert.equal((await visitor.call('/oauth/signup',{...signup,registrationCode:'wrong'})).status,403);
  assert.equal((await visitor.call('/oauth/signup',{...signup,accepted:false})).status,400);
  assert.deepEqual((await visitor.call<OAuthSignupProfile>('/oauth/signup')).value,{
    provider:'google',email:signup.email,name:'Provider Google Name',avatar:'https://lh3.googleusercontent.com/a/google-synthetic=s96-c',
    inviteRequired:true,destination:'/app/settings',
  });
  assert.equal((await visitor.call('/oauth/signup',{...signup,email:'untrusted@example.test',avatar:'https://external.example.test/'})).status,201);
  assert.equal((await f.browser().call('/oauth/signup')).status,401);
  const connected=(await visitor.call<AcademicSession>('/session')).value;
  assert.equal(connected.account?.username,'google-sample');
  assert.deepEqual(connected.onboarding,{pending:true,required:false});
  assert.equal(connected.account?.email,signup.email);
  assert.equal(connected.account?.avatar,'https://lh3.googleusercontent.com/a/google-synthetic=s96-c');
  assert.deepEqual(connected.workspaces.map(({kind,role})=>({kind,role})),[{kind:'personal',role:'owner'}]);
  assert.equal((await visitor.call('/account/security/unlink',{provider:'google'})).status,409);
  await visitor.call('/logout',{});
  assert.equal((await visitor.call('/oauth/signup',signup)).status,401);
  const viaRegistration=await f.authorize(visitor,'google',{mode:'register'});
  assert.match((await visitor.call(f.callback('google',viaRegistration,'google-subject',signup.email))).location,/return=%2Fapp$/);
  assert.equal((await visitor.call<AcademicSession>('/session')).value.account?.id,connected.account?.id);
  const state=(await visitor.call<AccountSecurity>('/account/security')).value;
  assert.ok(state.emailVerifiedAt);assert.equal(state.hasPassword,false);
  assert.deepEqual(state.providers,['google']);
  assert.equal((await visitor.call('/account/security/unlink',{provider:'google'})).status,409);
  const impersonation=f.browser();
  const sameEmail=await f.authorize(impersonation,'github',{...signup,username:'never-merged'});
  assert.match((await impersonation.call(f.callback('github',sameEmail,'101',signup.email))).location,/problem=identity/);
  assert.equal((await impersonation.call<AcademicSession>('/session')).value.account,null);
  const noEmail=await f.authorize(impersonation,'github',{...signup,username:'never-merged'});
  assert.match((await impersonation.call(f.callback('github',noEmail,'101',null))).location,/problem=identity/);
  const unverified=await f.authorize(impersonation,'github',{...signup,username:'never-merged'});
  assert.match((await impersonation.call(f.callback('github',unverified,'101','unverified@example.test','unverified'))).location,/problem=identity/);
  const linkStart=await f.authorize(visitor,'github',{mode:'link'});
  assert.doesNotMatch((await visitor.call(f.callback('github',linkStart,'101','private-address@example.test'))).location,/problem=/);
  assert.deepEqual((await visitor.call<AccountSecurity>('/account/security')).value.providers,['github','google']);
  const githubLogin=f.browser();
  const loginStart=await f.authorize(githubLogin,'github',{mode:'login',returnTo:'https://external.example.test'});
  assert.match((await githubLogin.call(f.callback('github',loginStart,'101',null))).location,/return=%2Fapp$/);
  assert.equal((await githubLogin.call<AcademicSession>('/session')).value.account?.id,connected.account?.id);

  const other=f.browser();
  const otherSignup={...f.enrollment('other-person'),mode:'register'};
  const otherStart=await f.authorize(other,'github',otherSignup);
  assert.equal((await other.call(f.callback('github',otherStart,'102',otherSignup.email))).location,'/auth/oauth-signup');
  assert.deepEqual((await other.call<OAuthSignupProfile>('/oauth/signup')).value,{
    provider:'github',email:otherSignup.email,name:'Provider GitHub Name',avatar:'https://avatars.githubusercontent.com/u/123?v=4',
    inviteRequired:true,destination:'/app',
  });
  assert.equal((await other.call('/oauth/signup',otherSignup)).status,201);
  const conflict=await f.authorize(other,'google',{mode:'link'});
  assert.match((await other.call(f.callback('google',conflict,'google-subject',signup.email))).location,/problem=identity/);
  const otherSession=(await other.call<AcademicSession>('/session')).value;
  assert.deepEqual(otherSession.onboarding,{pending:true,required:false});
  const otherAccount=otherSession.account!;
  f.sql.prepare('UPDATE users SET disabled=1 WHERE id=?').run(otherAccount.id);
  const disabled=f.browser();
  const disabledStart=await f.authorize(disabled,'github',{mode:'login'});
  assert.match((await disabled.call(f.callback('github',disabledStart,'102',otherSignup.email))).location,/problem=identity/);
  assert.equal((await disabled.call<AcademicSession>('/session')).value.account,null);
  assert.equal((await visitor.call('/register',{...f.enrollment('google-sample'),username:'GOOGLE-SAMPLE',email:'other@example.test'})).status,409);
  const fallback=f.browser();
  const fallbackStart=await f.authorize(fallback,'google',{mode:'login'});
  assert.equal((await fallback.call(f.callback('google',fallbackStart,'fresh-google-subject','fresh@example.test'))).location,'/auth/oauth-signup');
  assert.equal((await fallback.call('/oauth/signup',signup)).status,409);
  assert.equal((await fallback.call('/oauth/signup',{...signup,username:'google-second'})).status,201);
});

test('Google ID verification rejects bad signatures, issuer, audience, nonce, expiry and email ownership',async t=>{
  const f=await fixture(t);
  const signup={...f.enrollment('google-sample'),mode:'register'};
  for(const invalid of ['nonce','signature','issuer','audience','expiry','unverified'] as const) {
    const bad=f.browser();
    const start=await f.authorize(bad,'google',{...signup,username:'bad-google'});
    assert.match((await bad.call(f.callback('google',start,'other-'+invalid,'bad@example.test',invalid))).location,/problem=identity/);
    assert.equal((await bad.call<AcademicSession>('/session')).value.account,null);
  }
});

test('Google explicitly links a password account and subsequent sign-in requires its configured 2FA',async t=>{
  const f=await fixture(t);
  const owner=f.browser();
  const signup=f.enrollment('google-link-owner');
  assert.equal((await owner.call('/register',signup)).status,201);
  assert.equal((await owner.call('/email/verify',{token:f.link('verify',signup.email)})).status,200);
  const signedIn=(await owner.call<AcademicSession>('/login',{email:signup.email,password})).value;
  assert.ok(signedIn.account);

  const visitor=f.browser();
  let start=await f.authorize(visitor,'google',{mode:'login'});
  const unlinked=await visitor.call(f.callback('google',start,'linked-google-subject',signup.email));
  assert.match(unlinked.location,/reason=email_conflict/);
  assert.equal((await visitor.call<AcademicSession>('/session')).value.account,null);

  start=await f.authorize(owner,'google',{mode:'link'});
  const rejected=await owner.call(f.callback('google',start,'linked-google-subject',signup.email,'unverified'));
  const rejectedQuery=new URL(rejected.location,origin).searchParams;
  assert.equal(rejectedQuery.get('operation'),'link');
  assert.equal(rejectedQuery.get('provider'),'google');
  assert.equal(rejectedQuery.get('reason'),'verified_email_required');
  assert.deepEqual((await owner.call<AccountSecurity>('/account/security')).value.providers,[]);

  start=await f.authorize(owner,'google',{mode:'link'});
  const linked=await owner.call(f.callback('google',start,'linked-google-subject',signup.email));
  const linkQuery=new URL(linked.location,origin).searchParams;
  assert.equal(linkQuery.get('return'),'/app/settings');
  assert.equal(linkQuery.get('operation'),'link');
  assert.equal(linkQuery.get('provider'),'google');
  assert.equal(linkQuery.has('problem'),false);
  assert.deepEqual((await owner.call<AccountSecurity>('/account/security')).value.providers,['google']);
  const enrollment=await owner.call<{secret:string;enrollment:string}>('/account/security/totp/enroll',{});
  assert.equal(enrollment.status,200);
  const otp=new TOTP({secret:Secret.fromBase32(enrollment.value.secret)});
  const activated=await owner.call<{recovery:string[]}>('/account/security/totp/enable',{
    enrollment:enrollment.value.enrollment,code:otp.generate(),
  });
  assert.equal(activated.status,200);
  assert.equal((await owner.call('/logout',{})).status,200);

  start=await f.authorize(visitor,'google',{mode:'login'});
  const login=await visitor.call(f.callback('google',start,'linked-google-subject',signup.email));
  assert.doesNotMatch(login.location,/problem=/);
  const pending=(await visitor.call<AcademicSession>('/session')).value;
  assert.equal(pending.account,null);
  assert.equal(pending.authStep,'two-factor');
  assert.equal((await visitor.call('/workspaces/'+signedIn.workspaces[0]!.id+'/overview')).status,401);
  const verified=await visitor.call<AcademicSession>('/factor/login',{code:activated.value.recovery[0]});
  assert.equal(verified.status,200);
  assert.equal(verified.value.account?.id,signedIn.account.id);
  assert.deepEqual(verified.value.workspaces,signedIn.workspaces);
});

test('email verification, expired and single-use reset links, TOTP, recovery codes and revocation',async t=>{
  const f=await fixture(t);
  const user=f.browser();
  const signup=f.enrollment('factor-user');
  assert.equal((await user.call('/register',{...signup,termsVersion:'old-draft'})).status,400);
  const created=await user.call<AcademicSession>('/register',signup);
  assert.equal(created.status,201);assert.equal(created.value.authStep,'verify-email');
  assert.equal(created.value.verificationDelivery,'sent');
  assert.equal(created.value.account,null);
  assert.equal((await user.call('/account/security')).status,401);
  f.sql.prepare("UPDATE email_codes SET sentAt=0 WHERE kind='verify'").run();
  const resend=await user.call('/email/resend',{email:signup.email});
  assert.equal(resend.status,202);assert.equal(f.mail.filter(entry=>entry.kind==='verify').length,2);
  const verification=f.link('verify',signup.email);
  assert.equal((await user.call('/email/verify',{token:verification})).status,200);
  assert.equal((await user.call('/email/verify',{token:verification})).status,400);
  const login={email:signup.email,password};
  assert.ok((await user.call<AcademicSession>('/login',login)).value.account);
  const account=(await user.call<AcademicSession>('/session')).value.account!;
  const record=f.sql.prepare('SELECT terms,privacy,at FROM policy_acceptances WHERE userId=?').get(account.id);
  assert.equal(record?.terms,policies.terms);assert.equal(record?.privacy,policies.privacy);assert.ok(record?.at);
  const secondary=f.browser();
  assert.ok((await secondary.call<AcademicSession>('/login',login)).value.account);
  const state=(await user.call<AccountSecurity>('/account/security')).value;
  assert.equal(state.sessions.length,2);
  const revoked=state.sessions.find(session=>!session.current)!;
  assert.equal((await user.call('/account/security/sessions/revoke',{id:revoked.id})).status,200);
  assert.equal((await secondary.call<AcademicSession>('/session')).value.account,null);
  const connect=await f.authorize(user,'github',{mode:'link'});
  assert.doesNotMatch((await user.call(f.callback('github',connect,'432',signup.email))).location,/problem=/);
  const enrolled=await user.call<{secret:string;qr:string;enrollment:string}>('/account/security/totp/enroll',{});
  assert.equal(enrolled.status,200);assert.match(enrolled.value.qr,/^data:image\/png;base64,/);
  const factor=new TOTP({secret:Secret.fromBase32(enrolled.value.secret)});
  const time=Date.now();
  const previous=factor.generate({timestamp:time-30_000});
  const current=factor.generate({timestamp:time});
  const activation=await user.call<{recovery:string[]}>('/account/security/totp/enable',{enrollment:enrolled.value.enrollment,code:previous});
  assert.equal(activation.status,200);
  const codes=activation.value.recovery;
  assert.equal(new Set(codes).size,10);
  assert.equal(f.sql.prepare('SELECT 1 FROM recovery_codes WHERE code=?').get(digest(codes[0]!))?.['1'],1);
  assert.ok(!String(f.sql.prepare('SELECT totpSecret FROM users WHERE id=?').get(account.id)?.totpSecret).includes(enrolled.value.secret));

  const signin=f.browser();
  const challenge=await signin.call<AcademicSession>('/login',login);
  assert.equal(challenge.value.authStep,'two-factor');
  assert.equal(challenge.value.account,null);
  assert.equal((await signin.call('/account/security')).status,401);
  assert.equal((await signin.call('/factor/login',{code:'invalid'})).status,403);
  assert.equal((await signin.call('/factor/login',{code:current})).status,200);
  const oauth=f.browser();
  const oauthLogin=await f.authorize(oauth,'github',{mode:'login'});
  assert.doesNotMatch((await oauth.call(f.callback('github',oauthLogin,'432',null))).location,/problem=/);
  assert.equal((await oauth.call<AcademicSession>('/session')).value.authStep,'two-factor');
  assert.equal((await oauth.call('/factor/login',{code:current})).status,403);
  assert.equal((await oauth.call('/factor/login',{code:codes[0]})).status,200);
  const recoveryReplay=f.browser();
  assert.equal((await recoveryReplay.call<AcademicSession>('/login',login)).value.authStep,'two-factor');
  assert.equal((await recoveryReplay.call('/factor/login',{code:codes[0]})).status,403);
  assert.equal((await recoveryReplay.call('/factor/cancel',{})).status,200);
  assert.equal((await recoveryReplay.call('/factor/login',{code:codes[1]})).status,401);

  const unknown=await user.call('/password/forgot',{email:'unknown@example.test'});
  const known=await user.call('/password/forgot',{email:signup.email});
  assert.equal(known.status,202);assert.deepEqual(known,unknown);
  const expired=f.link('reset',signup.email);
  f.sql.prepare('UPDATE auth_tokens SET expires=0 WHERE token=?').run(digest(expired));
  const next='different-synthetic-password';
  assert.equal((await user.call('/password/reset',{token:expired,password:next})).status,400);
  f.sql.prepare("UPDATE email_codes SET sentAt=0 WHERE kind='reset'").run();
  await user.call('/password/forgot',{email:signup.email});
  const reset=f.link('reset',signup.email);
  const recovered=await user.call<{passwordNotice:string}>('/password/reset',{token:reset,password:next});
  assert.equal(recovered.status,200);
  assert.equal(recovered.value.passwordNotice,'sent');
  assert.ok(f.mail.some(message=>message.kind==='password-changed'&&message.to===signup.email&&!('url' in message)));
  assert.equal((await user.call('/password/reset',{token:reset,password})).status,400);
  assert.equal((await signin.call<AcademicSession>('/session')).value.account,null);
  assert.equal((await oauth.call<AcademicSession>('/session')).value.account,null);
  assert.equal((await user.call('/login',login)).status,401);
  assert.equal((await user.call<AcademicSession>('/login',{...login,password:next})).value.authStep,'two-factor');
  assert.ok(f.sql.prepare('SELECT 1 FROM users WHERE id=? AND totpSecret IS NOT NULL').get(account.id));
});


test('email codes are purpose-bound and single-use, with cooldown, attempt and expiry enforcement',async t=>{
  const f=await fixture(t);
  const user=f.browser(), guest=f.browser(), signup=f.enrollment('otp-demo');
  assert.equal((await user.call('/register',signup)).status,201);
  assert.equal((await user.call<{email:string}>('/email/setup')).value.email,signup.email);
  const latest=(kind:'verify'|'reset')=>{
    const mail=f.mail.findLast(message=>message.kind===kind);
    assert.ok(mail&&'code' in mail&&mail.code&&/^\d{6}$/.test(mail.code));
    return mail.code;
  };
  const first=latest('verify');
  const stored=f.sql.prepare("SELECT proof FROM email_codes WHERE kind='verify'").get();
  assert.match(String(stored?.proof),/^[a-f0-9]{64}$/);
  assert.notEqual(stored?.proof,first);
  const unknown=await guest.call('/email/resend',{email:'unknown@example.test'});
  assert.deepEqual(await guest.call('/email/resend',{email:signup.email}),unknown);
  assert.equal(f.mail.length,1);
  const wrong=first==='000000'?'000001':'000000';
  for(let i=0;i<5;i++)assert.equal((await guest.call('/email/verify',{email:signup.email,code:wrong})).status,400);
  assert.equal((await guest.call('/email/verify',{email:signup.email,code:first})).status,400);
  f.sql.prepare("UPDATE email_codes SET attempts=0,expires=0,sentAt=0 WHERE kind='verify'").run();
  assert.equal((await guest.call('/email/verify',{email:signup.email,code:first})).status,400);
  await guest.call('/email/resend',{email:signup.email});
  const verification=latest('verify');
  const link=f.link('verify',signup.email);
  assert.equal((await guest.call('/email/verify',{email:'unknown@example.test',code:verification})).status,400);
  assert.equal((await guest.call('/password/reset',{email:signup.email,code:verification,password})).status,400);
  assert.equal((await guest.call('/email/verify',{email:signup.email,code:verification})).status,200);
  assert.equal((await guest.call('/email/verify',{email:signup.email,code:verification})).status,400);
  assert.equal((await guest.call('/email/verify',{token:link})).status,400);
  assert.equal((await user.call<AcademicSession>('/login',{email:signup.email,password})).value.onboarding?.pending,true);

  const next='synthetic-updated-password';
  await guest.call('/password/forgot',{email:signup.email});
  const recovery=latest('reset'), resetLink=f.link('reset',signup.email);
  assert.equal((await guest.call('/password/reset',{email:signup.email,code:recovery,password:next})).status,200);
  assert.equal((await guest.call('/password/reset',{email:signup.email,code:recovery,password})).status,400);
  assert.equal((await guest.call('/password/reset',{token:resetLink,password})).status,400);
  assert.equal((await user.call<AcademicSession>('/session')).value.account,null);
  assert.equal((await guest.call('/login',{email:signup.email,password})).status,401);
  assert.ok((await guest.call<AcademicSession>('/login',{email:signup.email,password:next})).value.account);
});

test('a pending email change requires its bound browser and password and invalidates the old destination',async t=>{
  const f=await fixture(t), pending=f.browser(), visitor=f.browser();
  const signup=f.enrollment('change-otp-email');
  await pending.call('/register',signup);
  const oldLink=f.link('verify',signup.email);
  const email='updated-otp-email@example.test';
  assert.equal((await visitor.call('/email/setup',{email,password})).status,401);
  assert.equal((await pending.call('/email/setup',{email,password:'wrong'})).status,403);
  assert.equal((await pending.call('/email/setup',{email,password})).status,200);
  assert.equal((await pending.call<{email:string}>('/email/setup')).value.email,email);
  assert.equal((await visitor.call('/email/verify',{token:oldLink})).status,400);
  assert.equal((await visitor.call('/email/verify',{token:f.link('verify',email)})).status,200);
});

test('email delivery failure leaves signup gated and verification can be resent safely',async t=>{
  let fail=true;
  const f=await fixture(t,()=>fail);
  const pending=f.browser(), signup=f.enrollment('mail-failure');
  const created=await pending.call<AcademicSession>('/register',signup);
  assert.equal(created.status,201);
  assert.equal(created.value.account,null);
  assert.equal(created.value.authStep,'verify-email');
  assert.equal(created.value.verificationDelivery,'failed');
  const failedToken=f.link('verify',signup.email);
  assert.equal((await pending.call('/email/verify',{token:failedToken})).status,400);
  fail=false;
  const resent=await pending.call('/email/resend',{email:signup.email});
  const unknown=await pending.call('/email/resend',{email:'unknown@example.test'});
  assert.deepEqual(resent,unknown);
  const delivered=f.link('verify',signup.email);
  assert.notEqual(delivered,failedToken);
  assert.equal((await pending.call('/email/verify',{token:delivered})).status,200);
  assert.ok((await pending.call<AcademicSession>('/login',{email:signup.email,password})).value.account);
  const changed=await pending.call<{passwordNotice:string}>('/password',{previous:password,password:'synthetic-after-password-change'});
  assert.equal(changed.status,200);
  assert.equal(changed.value.passwordNotice,'sent');
  assert.equal(f.mail.filter(message=>message.kind==='password-changed'&&message.to===signup.email).length,1);
});

test('Resend uses server credentials, branded alternatives and a bounded request',async ()=>{
  assert.equal(mailConfiguration({}),undefined);
  assert.throws(()=>mailConfiguration({CS_SMTP_USER:'sender@example.test',CS_SMTP_APP_PASSWORD:'synthetic-invalid'}),/16-character App Password/);
  const result=async (status:number)=>{
    const transport:typeof fetch=async(input,options)=>{
      assert.equal(String(input),'https://api.resend.com/emails');
      assert.equal(options?.method,'POST');
      assert.equal(options?.redirect,'error');
      assert.ok(options?.signal);
      assert.equal(new Headers(options?.headers).get('Authorization'),'Bearer synthetic-transport-test');
      const body=JSON.parse(String(options?.body));
      assert.deepEqual(body.to,['recipient@example.test']);
      assert.equal(body.from,'sender@example.test');
      assert.match(body.text,/\/auth\/verify-email#token=/);
      assert.match(body.html,/CodeSentinel/);
      assert.match(body.html,/expires in 60 minutes/);
      assert.match(body.html,/href="http:\/\/127\.0\.0\.1:5188\/auth\/verify-email#token=synthetic"/);
      assert.doesNotMatch(body.html,/<img|<script/);
      return Response.json({providerResponse:'synthetic'}, {status});
    };
    await mailConfiguration({RESEND_API_KEY:'synthetic-transport-test',CS_MAIL_FROM:'sender@example.test'},transport)!({
      to:'recipient@example.test',kind:'verify',url:origin+'/auth/verify-email#token=synthetic',
    });
  };
  await result(202);
  await assert.rejects(()=>result(503),/Account mail delivery failed/);
});

test('sensitive changes require recent proof and invalidate obsolete recovery codes',async t=>{
  const f=await fixture(t);
  const user=f.browser();
  const signup={...f.enrollment('security-recent'),mode:'register'};
  const google=await f.authorize(user,'google',signup);
  const returnUrl=f.callback('google',google,'reauth-sub',signup.email);
  assert.equal((await user.call(returnUrl)).location,'/auth/oauth-signup');
  assert.equal((await user.call('/oauth/signup',signup)).status,201);
  const account=(await user.call<AcademicSession>('/session')).value.account!;
  f.sql.prepare('UPDATE sessions SET reauth=0 WHERE userId=?').run(account.id);
  assert.equal((await user.call('/account/security/totp/enroll',{})).status,403);
  const reauth=await f.authorize(user,'google',{mode:'reauth'});
  assert.doesNotMatch((await user.call(f.callback('google',reauth,'reauth-sub',signup.email))).location,/problem=/);
  assert.equal((await user.call<AccountSecurity>('/account/security')).value.recent,true);

  const setup=await user.call<{secret:string;qr:string;enrollment:string}>('/account/security/totp/enroll',{});
  const factor=new TOTP({secret:Secret.fromBase32(setup.value.secret)});
  const original=await user.call<{recovery:string[]}>('/account/security/totp/enable',{
    enrollment:setup.value.enrollment,code:factor.generate(),
  });
  assert.equal(original.status,200);
  const regenerated=await user.call<{recovery:string[]}>('/account/security/totp/recovery',{});
  assert.equal(regenerated.status,200);
  const oldCode=original.value.recovery[0]!;
  assert.equal(f.sql.prepare('SELECT 1 FROM recovery_codes WHERE code=?').get(digest(oldCode)),undefined);
  const other=f.browser();
  const secondLogin=await f.authorize(other,'google',{mode:'login'});
  assert.doesNotMatch((await other.call(f.callback('google',secondLogin,'reauth-sub',signup.email))).location,/problem=/);
  assert.equal((await other.call('/factor/login',{code:oldCode})).status,403);
  assert.equal((await other.call('/factor/login',{code:regenerated.value.recovery[0]})).status,200);
  assert.equal((await user.call('/account/security/sessions/revoke-others',{})).status,200);
  assert.equal((await other.call<AcademicSession>('/session')).value.account,null);
  f.sql.prepare('UPDATE sessions SET reauth=0 WHERE userId=?').run(account.id);
  assert.equal((await user.call('/account/security/totp/disable',{})).status,403);
  assert.equal((await user.call('/oauth/google/start',{mode:'reauth'})).status,400);
  const strongProof=await f.authorize(user,'google',{mode:'reauth',code:regenerated.value.recovery[1]});
  assert.doesNotMatch((await user.call(f.callback('google',strongProof,'reauth-sub',signup.email))).location,/problem=/);
  assert.equal((await user.call('/account/security/totp/disable',{})).status,200);
  assert.equal((await user.call<AccountSecurity>('/account/security')).value.totpEnabled,false);
  assert.equal(f.sql.prepare('SELECT 1 FROM recovery_codes WHERE userId=?').get(account.id),undefined);
});


test('GitHub callback reports actionable failures and allows linked OAuth-only reauthentication',async t=>{
  const f=await fixture(t);
  const guest=f.browser();
  let start=await f.authorize(guest,'github',{mode:'login'});
  assert.match((await guest.call(f.callback('github',start,'401',null))).location,/reason=verified_email_required/);
  assert.equal((await guest.call<AcademicSession>('/session')).value.account,null);
  start=await f.authorize(guest,'github',{mode:'login'});
  assert.match((await guest.call(f.callback('github',start,'401',null,'client-rejected'))).location,/reason=setup_required/);
  start=await f.authorize(guest,'github',{mode:'login'});
  assert.match((await guest.call(f.callback('github',start,'401',null,'access-expired'))).location,/reason=token_rejected/);
  assert.equal((await guest.call<AcademicSession>('/session')).value.account,null);

  const owner=f.browser();
  const signup={...f.enrollment('github-only'),mode:'register'};
  start=await f.authorize(owner,'github',signup);
  assert.match((await owner.call(f.callback('github',start,'401',signup.email,'emails-down'))).location,/reason=email_lookup_failed/);
  start=await f.authorize(owner,'github',signup);
  assert.match((await owner.call(f.callback('github',start,'401',signup.email,'unverified'))).location,/reason=verified_email_required/);
  start=await f.authorize(owner,'github',signup);
  assert.equal((await owner.call(f.callback('github',start,'401',signup.email))).location,'/auth/oauth-signup');
  assert.equal((await owner.call('/oauth/signup',signup)).status,201);
  const account=(await owner.call<AcademicSession>('/session')).value.account!;
  const security=(await owner.call<AccountSecurity>('/account/security')).value;
  assert.equal(security.hasPassword,false);
  assert.deepEqual(security.providers,['github']);

  start=await f.authorize(guest,'github',{...signup,username:'different-user'});
  assert.match((await guest.call(f.callback('github',start,'402',signup.email))).location,/reason=email_conflict/);
  start=await f.authorize(guest,'github',{mode:'login'});
  assert.equal((await guest.call(f.callback('github',start,'402','different@example.test'))).location,'/auth/oauth-signup');
  const duplicate=await guest.call<{error:string}>('/oauth/signup',signup);
  assert.equal(duplicate.status,409);
  assert.match(duplicate.value.error,/username is taken/);
  assert.equal((await guest.call<AcademicSession>('/session')).value.account,null);
  const created=await guest.call<AcademicSession>('/oauth/signup',{...signup,username:'github-second'});
  assert.equal(created.status,201);
  assert.notEqual(created.value.account?.id,account.id);
  assert.equal((await guest.call('/workspaces/'+created.value.workspaces[0]!.id+'/overview')).status,200);
  assert.equal((await guest.call('/logout',{})).status,200);

  f.sql.prepare('UPDATE sessions SET reauth=0 WHERE userId=?').run(account.id);
  assert.equal((await owner.call('/account/security/totp/enroll',{})).status,403);
  start=await f.authorize(owner,'github',{mode:'reauth'});
  assert.match((await owner.call(f.callback('github',start,'402',null,'emails-down'))).location,/reason=identity_mismatch/);
  start=await f.authorize(owner,'github',{mode:'reauth'});
  assert.doesNotMatch((await owner.call(f.callback('github',start,'401',null,'emails-down'))).location,/problem=/);
  const setup=await owner.call<{secret:string;enrollment:string}>('/account/security/totp/enroll',{});
  assert.equal(setup.status,200);
  const otp=new TOTP({secret:Secret.fromBase32(setup.value.secret)});
  const result=await owner.call<{recovery:string[]}>('/account/security/totp/enable',{enrollment:setup.value.enrollment,code:otp.generate()});
  assert.equal(result.status,200);
  f.sql.prepare('UPDATE sessions SET reauth=0 WHERE userId=?').run(account.id);
  assert.equal((await owner.call('/oauth/github/start',{mode:'reauth'})).status,400);
  start=await f.authorize(owner,'github',{mode:'reauth',code:result.value.recovery[0]});
  assert.doesNotMatch((await owner.call(f.callback('github',start,'401',null,'emails-down'))).location,/problem=/);
  assert.equal((await owner.call<AccountSecurity>('/account/security')).value.recent,true);

  start=await f.authorize(guest,'github',{mode:'login'});
  assert.doesNotMatch((await guest.call(f.callback('github',start,'401',null,'emails-down'))).location,/problem=/);
  const partial=(await guest.call<AcademicSession>('/session')).value;
  assert.equal(partial.account,null);
  assert.equal(partial.authStep,'two-factor');
  assert.equal((await guest.call('/factor/login',{code:result.value.recovery[1]})).status,200);
  assert.equal((await guest.call<AcademicSession>('/session')).value.account?.id,account.id);
});
