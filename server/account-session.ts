import { timingSafeEqual } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { AcademicSession, EmailDelivery, OAuthSignupProfile } from '../shared/types.ts';
import { policies } from '../shared/policy.ts';
import { createWorkspace, digest, id, issueSession, now, type DB } from './db.ts';
import { check, cookie, cookieName, field, readScopedCookie, limiter, normalizedUsername } from './security.ts';
import { randomToken, type OAuthConfiguration, type OAuthProof, type OAuthProvider } from './oauth.ts';
import { factorCounter, newRecoveryCodes, unsealFactor } from './account-factors.ts';
import { profileCompletion } from './profile-completion.ts';
import { emailCodes } from './email-codes.ts';
import type { PlatformDirectory } from './firebase/platform.ts';
import { type FirebaseSessionIdentity } from './firebase/identity.ts';
import type { SmsVerifier } from './sms-verification.ts';
import { accountLinkMinutes, type AccountMail, type AccountMailMessage } from './account-email.ts';

type Snapshot=(token:string|undefined,step?:'two-factor'|'verify-email')=>AcademicSession;
export type AccountSecurityConfig={oauth:OAuthConfiguration; firebaseIdentity?:(token:string)=>Promise<FirebaseSessionIdentity>;
  firebasePassword?:(email:string,password:string)=>Promise<string>;
  firebaseLive?:boolean; firebaseWeb?: {apiKey:string;authDomain:string;projectId:string;appId:string;google:boolean;github:boolean};
  firebaseProviderSubject?:(uid:string,provider:OAuthProvider)=>Promise<string|undefined>;
  firebasePasswordAllowed?:(email:string)=>Promise<boolean>; firebasePendingIdentity?:(token:string)=>Promise<FirebaseSessionIdentity>;
  firebaseVerification?:(token:string)=>Promise<void>; firebaseRecovery?:(email:string)=>Promise<void>;
  bindFirebaseSession?:(token:string,actor:string,identity:FirebaseSessionIdentity)=>void;
  validateFirebaseSession?:(identity:Pick<FirebaseSessionIdentity,'uid'|'email'|'provider'|'authTime'>)=>Promise<boolean>;
  rememberFirebaseBrowser?:(session:string,proof:string)=>boolean;
  firebasePasswordAccounts?:{create:(uid:string,email:string,password:string)=>Promise<void>;discard:(uid:string)=>Promise<void>};
  platform?:PlatformDirectory;firestoreOrganizations?:()=>Promise<{id:string;name:string;members:number}[]>;firestoreMetrics?:()=>Promise<{accounts:number;organizations:number;scans:number}>;mail?:AccountMail|undefined;totpKey?:Buffer|undefined; sms?:SmsVerifier|undefined; requirePhone?:boolean|undefined; requirePhoneForExisting?:boolean|undefined};
export type AccountSecurityOptions=AccountSecurityConfig&{db:DB;origin:string;registrationCode?:string|undefined;snapshot:Snapshot;
  json:(res:ServerResponse,status:number,data:unknown)=>void};
export type AuthUser={id:string;email:string;password:string;disabled:number;mustChange:number;emailRequired:number;emailVerifiedAt:string|null;totpSecret:string|null;totpLast:number};
type Ticket={userId:string|null;data:string};
type Registration={username:string;name:string};
export type Mode='login'|'register'|'link'|'reauth';
export type Flow=OAuthProof&{provider:OAuthProvider;browserHash:string;mode:Mode;destination:string;sessionHash?:string};
export type Signup=OAuthSignupProfile&{subject:string};
export const ttl=10*60_000;
export const fresh=5*60_000;
export const factorCookie='cs_academic_factor';
export const flowCookie='cs_oauth_flow';
export const emailSetupCookie='cs_email_setup';
export const signupCookie='cs_oauth_signup';
export const signupKind='oauth-signup';
export const tokenPattern=/^[a-zA-Z0-9_-]{43}$/;

export const readCookie=readScopedCookie;

export function recordPolicies(db:DB,userId:string) {
  db.prepare('INSERT OR IGNORE INTO policy_acceptances VALUES (?,?,?,?)').run(userId,policies.terms,policies.privacy,now());
}
export function acceptPolicies(data:Record<string,unknown>) {
  check(data.accepted===true&&(data.termsVersion===undefined||data.termsVersion===policies.terms)
    &&(data.privacyVersion===undefined||data.privacyVersion===policies.privacy),400,'Acknowledge the current draft terms and privacy notice.');
}

// Coordinate account setup, sign-in sessions and MFA challenges for the full backend.
export function createAccountSession(options:AccountSecurityOptions) {
  const {db,origin,oauth,mail,totpKey,snapshot,json}=options;
  const rates=limiter();
  const codes=emailCodes(db,totpKey);
  const profile=profileCompletion(options);
  const pendingMail=new Set<Promise<unknown>>();
  const factorProofs=new Map<string,{proof:string;identity:FirebaseSessionIdentity|undefined;expires:number}>();
  const secure=new URL(origin).protocol==='https:';
  const info={google:!!oauth.google||options.firebaseWeb?.google===true,github:!!oauth.github||options.firebaseWeb?.github===true,email:!!mail,totp:!!totpKey,policies,...(options.firebasePassword?{firebasePreview:true}:{}),...(options.firebaseLive?{firebaseLive:true}:{})};
  const invite=options.registrationCode?Buffer.from(digest(options.registrationCode),'hex'):null;
  const userById=(id:string)=>db.prepare('SELECT id,email,password,disabled,mustChange,emailRequired,emailVerifiedAt,totpSecret,totpLast FROM users WHERE id=?').get(id) as AuthUser|undefined;
  const userByEmail=(email:string)=>{
    const row=db.prepare('SELECT id FROM users WHERE email=?').get(email);
    return row?userById(String(row.id)):undefined;
  };
  const identityFor=(provider:OAuthProvider,subject:string)=>db.prepare('SELECT userId FROM oauth_identities WHERE provider=? AND subject=?').get(provider,subject);
  const active=(user:AuthUser|undefined):user is AuthUser=>!!user&&!user.disabled&&(!user.emailRequired||!!user.emailVerifiedAt);
  const event=(userId:string,action:string)=>db.prepare('INSERT INTO account_events(userId,action,at) VALUES (?,?,?)').run(userId,action,now());
  const session=(hash:string,user:string)=>db.prepare('SELECT id,reauth FROM sessions WHERE token=? AND userId=? AND expires>?').get(hash,user,Date.now());

  function sensitive(userId:string,hash:string) {
    const row=session(hash,userId);
    check(row&&Number(row.reauth)>=Date.now()-fresh,403,'Reauthenticate in Account security before continuing.');
  }
  function ephemeral(name:string,value:string,age:number,sameSite='Strict') {
    return cookieName(name)+'='+value+'; Path=/; HttpOnly; SameSite='+sameSite+'; Max-Age='+age+(secure?'; Secure':'');
  }
  function cookies(res:ServerResponse,...values:string[]) {
    const prev=res.getHeader('Set-Cookie');
    res.setHeader('Set-Cookie',[...(Array.isArray(prev)?prev:typeof prev==='string'?[prev]:[]),...values]);
  }
  function send(res:ServerResponse,status:number,data:unknown):true {json(res,status,data);return true;}
  function redirect(res:ServerResponse,to:string):true {
    res.writeHead(303,{Location:to,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
    res.end();return true;
  }
  function ticket(kind:string,userId:string|null,data:unknown,age=ttl) {
    const value=randomToken();
    db.prepare('DELETE FROM auth_tokens WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO auth_tokens VALUES (?,?,?,?,?)').run(digest(value),kind,userId,Date.now()+age,JSON.stringify(data));
    return value;
  }
  function findTicket(value:unknown,kind:string) {
    if(typeof value!=='string'||!tokenPattern.test(value))return undefined;
    return db.prepare('SELECT userId,data FROM auth_tokens WHERE token=? AND kind=? AND expires>?').get(digest(value),kind,Date.now()) as Ticket|undefined;
  }
  function consume(value:string,kind:string) {
    return db.prepare('DELETE FROM auth_tokens WHERE token=? AND kind=? AND expires>? RETURNING userId,data').get(digest(value),kind,Date.now()) as Ticket|undefined;
  }
  function invalidate(userId:string) {
    db.prepare('DELETE FROM sessions WHERE userId=?').run(userId);
    db.prepare('DELETE FROM auth_tokens WHERE userId=?').run(userId);
    db.prepare('DELETE FROM email_codes WHERE userId=?').run(userId);
    profile.clear(userId);
  }
  function destination(value:unknown) {
    return typeof value==='string'&&/^\/(?:app|console)(?:\/|[?#]|$)/.test(value)&&!/[\\\r\n]/.test(value)&&value.length<=300?value:'/app';
  }
  function registration(data:Record<string,unknown>):Registration {
    const code=typeof data.registrationCode==='string'&&data.registrationCode.length<=128?data.registrationCode:'';
    check(!invite||timingSafeEqual(invite,Buffer.from(digest(code),'hex')),403,'Enter the evaluation access code provided by the operator.');
    acceptPolicies(data);
    return {username:normalizedUsername(data.username),name:field(data.name,'display name',2,80)};
  }
  function createUser(email:string,password:string,profile:Registration,verified:boolean,avatar='',accountId=id()) {
    check(!db.prepare('SELECT 1 FROM users WHERE email=? OR username=?').get(email,profile.username),409,'Email or username is unavailable. Sign in to link an existing account.');
    const userId=accountId, time=now();
    db.prepare('INSERT INTO users (id,email,username,name,password,acceptedAt,emailRequired,emailVerifiedAt,avatar,onboardingRequired) VALUES (?,?,?,?,?,?,?,?,?,1)')
      .run(userId,email,profile.username,profile.name,password,time,Number(!!mail&&!verified),verified?time:null,avatar);
    createWorkspace(db,userId,profile.name+' / Personal','personal');
    recordPolicies(db,userId);
    event(userId,'Account created');
    return userById(userId)!;
  }
  async function deliver(message:AccountMailMessage):Promise<EmailDelivery|undefined> {
    if(!mail)return;
    try {
      await mail(message);
      return 'sent';
    } catch {
      console.warn('[mail] '+JSON.stringify({kind:message.kind,result:'failed'}));
      return 'failed';
    }
  }
  async function dispatch(user:AuthUser,kind:'verify'|'reset') {
    if(!mail)return undefined;
    const lifetime=accountLinkMinutes[kind]*60_000;
    const otp=codes.issue(user,kind,Date.now()+lifetime);
    if(!otp)return undefined;
    const value=ticket(kind,user.id,{},lifetime);
    const name=String(db.prepare('SELECT name FROM users WHERE id=?').get(user.id)?.name??'');
    const url=origin+'/auth/'+(kind==='reset'?'reset':'verify-email')+'#token='+value;
    const status=await deliver({to:user.email,kind,url,code:otp.code,name});
    // Keep previously delivered links valid when a resend fails.
    if(status==='failed') {consume(value,kind);codes.forget(user.id,kind,otp.proof);}
    return status;
  }
  async function notifyPasswordChange(userId:string) {
    const user=mail?userById(userId):undefined;
    if(!user?.emailVerifiedAt)return undefined;
    const name=String(db.prepare('SELECT name FROM users WHERE id=?').get(user.id)?.name??'');
    return deliver({to:user.email,kind:'password-changed',name,origin});
  }
  function newSession(res:ServerResponse,userId:string) {
    const token=issueSession(db,userId);
    cookies(res,cookie(token,secure),ephemeral(factorCookie,'',0));
    event(userId,'Signed in');
    return token;
  }
  function rememberChallenge(ticket:string,proof:string|undefined,identity:FirebaseSessionIdentity|undefined) {
    if(!proof)return;
    for(const [key,value] of factorProofs)if(value.expires<=Date.now())factorProofs.delete(key);
    if(factorProofs.size<256)factorProofs.set(digest(ticket),{proof,identity,expires:Date.now()+fresh});
  }
  function beginLogin(res:ServerResponse,user:AuthUser,oldToken?:string,firebaseProof?:string,identity?:FirebaseSessionIdentity) {
    if(oldToken)db.prepare('DELETE FROM sessions WHERE token=?').run(digest(oldToken));
    if(user.emailRequired&&!user.emailVerifiedAt) {
      const setup=ticket('email-setup',user.id,{email:user.email});
      rememberChallenge(setup,firebaseProof,identity);
      cookies(res,cookie('',secure,0),ephemeral(emailSetupCookie,setup,ttl/1000));
      return snapshot(undefined,'verify-email');
    }
    if(user.totpSecret) {
      check(totpKey,503,'Authenticator verification is unavailable. Contact the evaluation operator.');
      const partial=ticket('factor',user.id,{});
      rememberChallenge(partial,firebaseProof,identity);
      cookies(res,cookie('',secure,0),ephemeral(factorCookie,partial,600));
      return snapshot(undefined,'two-factor');
    }
    check(!options.bindFirebaseSession||identity,401,'Sign in using a verified account.');
    const token=newSession(res,user.id);
    if(identity)options.bindFirebaseSession?.(token,user.id,identity);
    if(firebaseProof)options.rememberFirebaseBrowser?.(token,firebaseProof);
    return snapshot(token);
  }
  function useFactor(user:AuthUser,value:unknown) {
    check(typeof value==='string'&&value.length<=35,400,'Enter an authenticator or recovery code.');
    rates('factor:'+user.id,5,5*60_000);
    if(/^\d{6}$/.test(value)) {
      const secret=unsealFactor(user.totpSecret??'',totpKey,user.id);
      const counter=factorCounter(secret,value);
      check(counter!==null&&db.prepare('UPDATE users SET totpLast=? WHERE id=? AND totpLast<?')
        .run(counter,user.id,counter).changes===1,403,'Invalid or already used authenticator code.');
    } else {
      check(/^[a-f0-9]{6}(?:-[a-f0-9]{6}){3}$/i.test(value)&&db.prepare('DELETE FROM recovery_codes WHERE userId=? AND code=?')
        .run(user.id,digest(value.toLowerCase())).changes===1,403,'Invalid or already used recovery code.');
      event(user.id,'Recovery code used');
    }
  }
  function newCodes(userId:string) {
    const codes=newRecoveryCodes();
    db.prepare('DELETE FROM recovery_codes WHERE userId=?').run(userId);
    const add=db.prepare('INSERT INTO recovery_codes VALUES (?,?)');
    for(const code of codes)add.run(userId,digest(code));
    return codes;
  }
  function revokeOthers(userId:string,hash:string) {
    return Number(db.prepare('DELETE FROM sessions WHERE userId=? AND token<>?').run(userId,hash).changes);
  }

  return {rates, codes, profile, pendingMail, factorProofs, secure, info, userById, userByEmail, identityFor, active, event, session, sensitive, ephemeral, cookies, send, redirect, ticket, findTicket, consume, invalidate, destination, registration, createUser, deliver, dispatch, notifyPasswordChange, newSession, rememberChallenge, beginLogin, useFactor, newCodes, revokeOthers};
}

export type AccountSession = ReturnType<typeof createAccountSession>;
