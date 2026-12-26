import { vivaEmail } from './firebase/viva-policy.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import QRCode from 'qrcode';
import { accountFor, digest, id, transaction } from './db.ts';
import { body, check, field, hashPassword, normalizedEmail, requestSession, validPassword, verifyPassword } from './security.ts';
import { type OAuthProvider } from './oauth.ts';
import { enrollmentUri, factorCounter, newFactorSecret, sealFactor, unsealFactor } from './account-factors.ts';
import { applicationIdForFirebase, type FirebaseSessionIdentity } from './firebase/identity.ts';
import { fresh, factorCookie, emailSetupCookie, readCookie, type AccountSecurityOptions, type AuthUser, createAccountSession, acceptPolicies, recordPolicies } from './account-session.ts';
import { createRecoveryRoutes } from './account-recovery-routes.ts';
import { createOAuthAccountRoutes } from './account-oauth-routes.ts';
import { createFirebaseAccountRoutes } from './account-firebase-routes.ts';
import { createPlatformRoutes } from './platform-routes.ts';

export { acceptPolicies, recordPolicies, type AccountSecurityConfig } from './account-session.ts';

export function createAccountSecurity(options:AccountSecurityOptions) {
  const {db, oauth, totpKey, snapshot}=options;
  const context=createAccountSession(options);
  const {rates, codes, profile, pendingMail, factorProofs, info, userById, userByEmail, active, event, session, sensitive, ephemeral, cookies, send, ticket, findTicket, consume, invalidate, registration, createUser, dispatch, notifyPasswordChange, newSession, beginLogin, useFactor, newCodes, revokeOthers}=context;
  const oauthRoutes=createOAuthAccountRoutes(options,context);
  const recoveryRoutes=createRecoveryRoutes(options,context);
  const firebaseRoutes=createFirebaseAccountRoutes(options,context);
  const platformRoutes=createPlatformRoutes(options,context);

  async function route(req:IncomingMessage,res:ServerResponse,url:URL,path:string):Promise<boolean> {
    const method=req.method;
    const current=requestSession(req);
    if(path.startsWith('/firebase/')&&await firebaseRoutes(req,res,path,current))return true;
    if(path.startsWith('/platform')&&await platformRoutes(req,res,path,current))return true;
    if(path.startsWith('/oauth/')&&await oauthRoutes(req,res,url,path,current))return true;
    if(path==='/account/onboarding'||path.startsWith('/account/onboarding/')) {
      const actor=accountFor(db,current);
      check(actor&&current&&!actor.mustChange,401,'Sign in to finish setting up your account.');
      if(method==='GET'&&path==='/account/onboarding')return send(res,200,profile.state(actor.id));
      const data=await body(req);
      check(accountFor(db,current)?.id===actor.id,401,'Your session has ended.');
      if(method==='PATCH'&&path==='/account/onboarding') {
        profile.save(actor.id,data);
        if(data.accepted===true) {acceptPolicies(data);recordPolicies(db,actor.id);}
        return send(res,200,snapshot(current));
      }
      if(method==='POST'&&path==='/account/onboarding/send') {
        if(profile.state(actor.id).verified)sensitive(actor.id,digest(current));
        return send(res,200,await profile.send(actor.id,current,data));
      }
      if(method==='POST'&&path==='/account/onboarding/verify')return send(res,200,await profile.verify(actor.id,current,data));
      if(method==='POST'&&path==='/account/onboarding/complete') {
        if(data.accepted===true) {acceptPolicies(data);recordPolicies(db,actor.id);}
        profile.complete(actor.id);
        return send(res,200,snapshot(current));
      }
      return send(res,405,{error:'Method not allowed.'});
    }
    if(path==='/email/setup'&&(method==='GET'||method==='POST')) {
      check(!options.firebaseLive||method==='GET',404,'Use account verification for this workspace.');
      const cookie=readCookie(req,emailSetupCookie), setup=findTicket(cookie,'email-setup');
      const user=setup?.userId?userById(setup.userId):undefined;
      if(!user||user.disabled||user.emailVerifiedAt||user.email!==JSON.parse(setup!.data).email) {
        check(method==='GET',401,'Sign in with your pending account first.');
        return send(res,200,{email:null});
      }
      if(method==='GET')return send(res,200,{email:user.email,resendAt:codes.resendAt(user.id,'verify')});
      rates('mail-address-change:'+user.id,4,15*60_000);
      const data=await body(req), email=normalizedEmail(data.email);
      check(await verifyPassword(validPassword(data.password,1),user.password),403,'Current password is incorrect.');
      transaction(db,()=>{
        const fresh=userById(user.id);
        check(fresh&&!fresh.disabled&&!fresh.emailVerifiedAt&&fresh.email===user.email&&fresh.password===user.password
          &&findTicket(cookie,'email-setup'),409,'Sign in again before changing this email.');
        check(!userByEmail(email),409,'This email is unavailable. Choose another.');
        db.prepare('UPDATE users SET email=? WHERE id=?').run(email,user.id);
        invalidate(user.id);
      });
      const updated=userById(user.id)!;
      beginLogin(res,updated,current);
      const delivery=await dispatch(updated,'verify');
      return send(res,200,{email:updated.email,delivery});
    }
    if(method==='POST'&&(path==='/login'||path==='/register')) {
      rates('auth-ip:'+req.socket.remoteAddress,30,60_000);
      const data=await body(req);
      const email=normalizedEmail(data.email);
      rates('auth-email:'+email,8,60_000);
      if(path==='/register') {
        const profile=registration(data);
        const password=validPassword(data.password);
        const hash=await hashPassword(password);
        const idForSignup=id();
        const pilot=options.firebaseLive||data.firebasePreview==='on'?options.firebasePasswordAccounts:undefined;
        if(options.firebaseLive||data.firebasePreview==='on')check(pilot,404,'Firebase registration is unavailable.');
        let firebaseProof:string|undefined;
        let identity:FirebaseSessionIdentity|undefined;
        if(pilot){
          check(options.firebaseLive?await options.firebasePasswordAllowed?.(email):email.endsWith('@example.test'),400,options.firebaseLive?'Use an email approved for this workspace.':'Use a synthetic example.test address.');
          check(!userByEmail(email),409,'Email or username is unavailable.');
          await pilot.create(idForSignup,email,password).catch(()=>{check(false,409,'This synthetic Firebase email is unavailable.');});
        }
        let user:AuthUser;
        try {
          if(options.firebaseLive){
            check(options.firebasePassword&&options.firebasePendingIdentity,503,'Firebase registration is unavailable.');
            firebaseProof=await options.firebasePassword(email,password);
            identity=await options.firebasePendingIdentity(firebaseProof);
            check(identity.uid===idForSignup&&identity.email===email,403,'Firebase registration proof could not be verified.');
          }
          user=transaction(db,()=>{
            const registered=createUser(email,hash,profile,false,'',idForSignup);
            if(!options.firebaseLive||vivaEmail.test(email))return registered;
            db.prepare('UPDATE users SET emailRequired=1 WHERE id=?').run(registered.id);
            return userById(registered.id)!;
          });
        }catch(error){
          if(pilot)await pilot.discard(idForSignup).catch(()=>console.error('Synthetic Firebase registration needs operator cleanup.'));
          throw error;
        }
        const session=beginLogin(res,user,current,firebaseProof,identity);
        const verificationDelivery=await dispatch(user,'verify');
        return send(res,201,{...session,verificationDelivery});
      }
      check(!options.firebaseLive,404,'Use Firebase password sign-in for the live pilot.');
      const candidate=userByEmail(email);
      check(await verifyPassword(validPassword(data.password,1),candidate?.password)&&candidate,401,'Email or password is incorrect.');
      const user=userById(candidate.id);
      check(user&&!user.disabled&&user.password===candidate.password,401,'Email or password is incorrect.');
      return send(res,200,beginLogin(res,user,current));
    }
    if(method==='POST'&&path==='/factor/cancel') {
      const partial=readCookie(req,factorCookie);
      if(partial){consume(partial,'factor');factorProofs.delete(digest(partial));}
      cookies(res,ephemeral(factorCookie,'',0));
      return send(res,200,snapshot(current));
    }
    if(method==='POST'&&path==='/factor/login') {
      const partial=readCookie(req,factorCookie);
      const pending=findTicket(partial,'factor');
      check(pending?.userId&&partial,401,'Your sign-in challenge expired. Sign in again.');
      const data=await body(req);
      const user=userById(pending.userId);
      check(active(user)&&user.totpSecret,401,'Your sign-in challenge expired. Sign in again.');
      const waiting=factorProofs.get(digest(partial));
      const proof=waiting&&waiting.expires>Date.now()?waiting:undefined;
      if(options.bindFirebaseSession){
        check(proof?.identity&&options.firebaseIdentity,401,'Your sign-in challenge expired. Sign in again.');
        const currentProof=await options.firebaseIdentity(proof.proof).catch(()=>null);
        check(currentProof&&currentProof.uid===proof.identity.uid&&currentProof.email===user.email,401,'Your sign-in challenge expired. Sign in again.');
      }
      const token=transaction(db,()=>{
        const latest=userById(user.id);
        check(active(latest)&&latest.totpSecret&&latest.email===user.email&&consume(partial,'factor'),401,'Your sign-in challenge expired. Sign in again.');
        useFactor(latest,data.code);
        const token=newSession(res,user.id);
        if(proof?.identity)options.bindFirebaseSession?.(token,user.id,proof.identity);
        return token;
      });
      factorProofs.delete(digest(partial));
      if(waiting&&waiting.expires>Date.now())options.rememberFirebaseBrowser?.(token,waiting.proof);
      return send(res,200,snapshot(token));
    }
    if((path.startsWith('/email/')||path.startsWith('/password/'))&&await recoveryRoutes(req,res,path))return true;
    if(!path.startsWith('/account/security'))return false;
    const actor=accountFor(db,current);
    check(actor&&current&&!actor.mustChange,401,'Sign in to access account security.');
    const hash=digest(current);
    if(method==='GET'&&path==='/account/security') {
      const user=userById(actor.id)!;
      const sessions=db.prepare('SELECT id,created,expires,token=? AS current FROM sessions WHERE userId=? AND expires>? ORDER BY current DESC,created DESC')
        .all(hash,user.id,Date.now()).map(row=>({...row,current:!!row.current}));
      return send(res,200,{emailVerifiedAt:user.emailVerifiedAt,hasPassword:!!user.password,totpEnabled:!!user.totpSecret,
        recent:Number(session(hash,user.id)?.reauth??0)>=Date.now()-fresh,providers:db.prepare('SELECT provider FROM oauth_identities WHERE userId=?').all(user.id).map(row=>row.provider),
        sessions,acceptances:db.prepare('SELECT terms,privacy,at FROM policy_acceptances WHERE userId=? ORDER BY at DESC').all(user.id),activity:db.prepare('SELECT id,action,at FROM account_events WHERE userId=? ORDER BY id DESC LIMIT 25').all(user.id),...info});
    }
    check(method==='POST',405,'Method not allowed.');
    const data=await body(req);
    const user=userById(actor.id);
    check(active(user)&&!user.mustChange&&session(hash,user.id),401,'Your session has ended.');
    if(path==='/account/security/reauth') {
      rates('reauth:'+user.id,7,60_000);
      const password=validPassword(data.password,1);
      let firebaseProof:string|undefined;
      if(options.firebaseLive){
        check(options.firebasePassword&&options.firebaseIdentity,503,'Firebase reauthentication is unavailable.');
        const proof=await options.firebasePassword(user.email,password).catch(()=>null);
        const identity=proof?await options.firebaseIdentity(proof).catch(()=>null):null;
        check(proof&&identity&&applicationIdForFirebase(identity.uid,identity.projectId)===user.id&&identity.email===user.email,403,'Current Firebase password is incorrect.');
        firebaseProof=proof;
      }else check(user.password&&await verifyPassword(password,user.password),403,'Current password is incorrect.');
      transaction(db,()=>{
        const latest=userById(user.id);
        check(active(latest)&&latest.password===user.password&&session(hash,user.id),401,'Your session has ended.');
        if(latest.totpSecret)useFactor(latest,data.code);
        db.prepare('UPDATE sessions SET reauth=? WHERE token=?').run(Date.now(),hash);
        event(user.id,'Reauthenticated');
      });
      if(firebaseProof)options.rememberFirebaseBrowser?.(current,firebaseProof);
      return send(res,200,{ok:true});
    }
    sensitive(user.id,hash);
    if(path==='/account/security/totp/enroll') {
      check(totpKey,503,'Authenticator enrollment is unconfigured.');
      check(!user.totpSecret,409,'Authenticator is already enabled.');
      rates('enroll:'+user.id,5,60_000);
      const secret=newFactorSecret();
      const qr=await QRCode.toDataURL(enrollmentUri(secret,user.email),{errorCorrectionLevel:'M'});
      sensitive(user.id,hash);
      check(!userById(user.id)?.totpSecret,409,'Authenticator is already enabled.');
      const enrollment=ticket('enroll',user.id,{secret:sealFactor(secret,totpKey,user.id),hash});
      return send(res,200,{secret,qr,enrollment});
    }
    if(path==='/account/security/totp/enable') {
      const pending=findTicket(data.enrollment,'enroll');
      check(pending?.userId===user.id,400,'Enrollment expired. Start enrollment again.');
      const setup=JSON.parse(pending.data) as {secret:string;hash:string};
      check(setup.hash===hash,403,'Complete enrollment in the originating session.');
      const secret=unsealFactor(setup.secret,totpKey,user.id);
      rates('factor-enrollment:'+user.id,5,5*60_000);
      const counter=factorCounter(secret,String(data.code??''));
      check(counter!==null,403,'Enter a valid authenticator code.');
      const recovery=transaction(db,()=>{
        check(consume(String(data.enrollment),'enroll'),400,'Enrollment expired.');
        check(db.prepare('UPDATE users SET totpSecret=?,totpLast=? WHERE id=? AND totpSecret IS NULL')
          .run(setup.secret,counter,user.id).changes===1,409,'Authenticator is already enabled.');
        revokeOthers(user.id,hash);
        db.prepare('UPDATE sessions SET reauth=? WHERE token=?').run(Date.now(),hash);
        db.prepare('DELETE FROM auth_tokens WHERE userId=?').run(user.id);
        event(user.id,'Two-factor authentication enabled');
        return newCodes(user.id);
      });
      return send(res,200,{recovery});
    }
    if(path==='/account/security/totp/disable'||path==='/account/security/totp/recovery') {
      check(user.totpSecret,409,'Authenticator is not enabled.');
      if(path.endsWith('/recovery')) {
        const recovery=transaction(db,()=>{event(user.id,'Recovery codes regenerated');return newCodes(user.id);});
        return send(res,200,{recovery});
      }
      transaction(db,()=>{
        db.prepare('UPDATE users SET totpSecret=NULL,totpLast=-1 WHERE id=?').run(user.id);
        db.prepare('DELETE FROM recovery_codes WHERE userId=?').run(user.id);
        db.prepare('DELETE FROM auth_tokens WHERE userId=?').run(user.id);
        revokeOthers(user.id,hash);event(user.id,'Two-factor authentication disabled');
      });
      return send(res,200,{ok:true});
    }
    if(path==='/account/security/sessions/revoke') {
      const target=field(data.id,'session identifier',32,32);
      check(/^[a-f0-9]{32}$/.test(target),400,'Select a valid session.');
      const count=db.prepare('DELETE FROM sessions WHERE userId=? AND id=? AND token<>?').run(user.id,target,hash).changes;
      check(count,404,'Select one of your other sessions.');
      event(user.id,'Session revoked');
      return send(res,200,{ok:true});
    }
    if(path==='/account/security/sessions/revoke-others') {
      revokeOthers(user.id,hash);event(user.id,'Other sessions revoked');
      return send(res,200,{ok:true});
    }
    if(path==='/account/security/unlink') {
      check(!options.firebaseLive,403,'Provider unlinking is unavailable in this workspace.');
      check(data.provider==='google'||data.provider==='github',400,'Choose a linked provider.');
      transaction(db,()=>{
        const others=db.prepare('SELECT provider FROM oauth_identities WHERE userId=? AND provider<>?').all(user.id,data.provider as string);
        check(user.password||others.some(row=>oauth[row.provider as OAuthProvider]),
          409,'Keep one usable sign-in method.');
        check(db.prepare('DELETE FROM oauth_identities WHERE userId=? AND provider=?').run(user.id,data.provider as string).changes,404,'Provider is not linked.');
        event(user.id,'Unlinked '+data.provider);
      });
      return send(res,200,{ok:true});
    }
    return false;
  }
  return {profile,notifyPasswordChange,drain:()=>Promise.allSettled(pendingMail),info,route,sensitive,invalidate,event,step:(req:IncomingMessage)=>findTicket(readCookie(req,factorCookie),'factor')?'two-factor' as const:undefined};
}
