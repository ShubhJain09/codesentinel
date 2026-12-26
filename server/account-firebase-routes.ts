import type { IncomingMessage, ServerResponse } from 'node:http';
import { accountFor, digest, now, transaction } from './db.ts';
import { body, check, normalizedEmail, validPassword, verifyPassword } from './security.ts';
import { exchange } from './oauth.ts';
import { applicationIdForFirebase } from './firebase/identity.ts';
import { emailSetupCookie, readCookie, type AccountSecurityOptions, type AccountSession } from './account-session.ts';

// Exchange a verified Firebase identity for an app session and preserve account-linking checks.
export function createFirebaseAccountRoutes(options:AccountSecurityOptions, context:AccountSession) {
  const {db}=options;
  const {rates, profile, factorProofs, userById, userByEmail, identityFor, active, event, session, sensitive, send, ticket, findTicket, registration, createUser, beginLogin, useFactor}=context;
  return async (req:IncomingMessage,res:ServerResponse,path:string,current:string|undefined):Promise<boolean> => {
    const method=req.method;
    if(method==='GET'&&path==='/firebase/web-config') {
      check(options.firebaseWeb,404,'Firebase sign-in is unavailable.');
      return send(res,200,options.firebaseWeb);
    }
    if(method==='POST'&&path==='/firebase/verification') {
      check(options.firebaseVerification,404,'Firebase verification is unavailable.');
      rates('firebase-verification:'+req.socket.remoteAddress,6,60_000);
      const input=await body(req);
      check(typeof input.idToken==='string'&&input.idToken.length<=16_384,400,'Provider confirmation is required.');
      await options.firebaseVerification(input.idToken).catch(()=>check(false,403,'Use an approved provider email, then try verification again.'));
      return send(res,200,{sent:true});
    }
    if(method==='POST'&&path==='/firebase/verification-pending'){
      check(options.firebaseVerification,404,'Firebase verification is unavailable.');
      const pending=readCookie(req,emailSetupCookie);
      const ticket=findTicket(pending,'email-setup');
      const record=pending?factorProofs.get(digest(pending)):undefined;
      check(ticket?.userId&&record&&record.expires>Date.now(),403,'Sign in again to request a new verification link.');
      rates('firebase-verification-user:'+ticket.userId,3,300_000);
      await options.firebaseVerification(record.proof).catch(()=>check(false,503,'The verification email could not be sent.'));
      return send(res,200,{sent:true});
    }
    if(method==='POST'&&path==='/firebase/recovery') {
      check(options.firebaseRecovery,404,'Firebase recovery is unavailable.');
      rates('firebase-recovery:'+req.socket.remoteAddress,8,60_000);
      const input=await body(req);
      const email=normalizedEmail(input.email);
      rates('firebase-recovery-email:'+email,3,300_000);
      if(userByEmail(email)?.password)await options.firebaseRecovery(email).catch(()=>{});
      return send(res,200,{sent:true});
    }
    if(method==='POST'&&(path==='/firebase/link-check'||path==='/firebase/link-provider'||path==='/firebase/reauth-provider')){
      const actor=accountFor(db,current);
      check(options.firebaseLive&&options.firebaseIdentity&&actor&&current,403,'Confirm the signed-in account first.');
      rates('firebase-sensitive:'+actor.id,8,60_000);
      const data=await body(req);
      check(typeof data.idToken==='string'&&data.idToken.length<=16_384,400,'Provider confirmation is required.');
      const proof=await options.firebaseIdentity(data.idToken).catch(()=>null);
      check(proof&&proof.email===actor.email&&applicationIdForFirebase(proof.uid,proof.projectId)===actor.id,403,'Use the provider already associated with this account.');
      const original=proof.provider==='google.com'?'google':proof.provider==='github.com'?'github':null;
      check(original&&proof.subjects.length===1&&identityFor(original,proof.subjects[0]!)?.userId===actor.id,403,'Use a linked sign-in provider.');
      const hash=digest(current);
      const currentAccount=()=>{
        const user=userById(actor.id);
        check(active(user)&&session(hash,actor.id),401,'Your session has ended.');
        return user;
      };
      if(path==='/firebase/reauth-provider'){
        transaction(db,()=>{
          const user=currentAccount();
          if(user.totpSecret)useFactor(user,data.code);
          db.prepare('UPDATE sessions SET reauth=? WHERE token=?').run(Date.now(),hash);
          event(actor.id,'Reauthenticated with '+original);
        });
        options.rememberFirebaseBrowser?.(current,data.idToken);
        return send(res,200,{ok:true});
      }
      const target=data.provider;
      check((target==='google'||target==='github')&&target!==original&&options.firebaseWeb?.[target],400,'Choose another supported sign-in provider.');
      currentAccount();sensitive(actor.id,hash);
      if(path==='/firebase/link-check')return send(res,200,{ok:true});
      const subject=await options.firebaseProviderSubject?.(proof.uid,target);
      check(subject,403,'Confirm the additional provider in Firebase before linking it.');
      transaction(db,()=>{
        currentAccount();sensitive(actor.id,hash);
        const prior=identityFor(target,subject);
        check(!prior||prior.userId===actor.id,409,'This provider belongs to another account.');
        const existing=db.prepare('SELECT subject FROM oauth_identities WHERE provider=? AND userId=?').get(target,actor.id);
        check(!existing||existing.subject===subject,409,'This account already uses a different identity for that provider.');
        if(!existing){
          db.prepare('INSERT INTO oauth_identities VALUES (?,?,?)').run(target,subject,actor.id);
          event(actor.id,'Linked '+target);
        }
      });
      return send(res,200,{linked:true});
    }
    if(method==='POST'&&(path==='/firebase/exchange'||path==='/firebase/password'||path==='/firebase/signup'||path==='/firebase/link')) {
      check(options.firebaseIdentity,404,'Firebase session exchange is unavailable.');
      rates('firebase-exchange:'+req.socket.remoteAddress,20,60_000);
      const data=await body(req);
      const signIn=options.firebasePassword;
      let token:unknown=data.idToken, currentHash:string|undefined;
      if(path==='/firebase/password'){
        check(signIn,404,'Firebase password sign-in is unavailable.');
        const email=normalizedEmail(data.email);
        const password=validPassword(data.password,1);
        const candidate=userByEmail(email);
        const allowed=options.firebaseLive?await options.firebasePasswordAllowed?.(email):await verifyPassword(password,candidate?.password);
        check(allowed&&candidate&&(options.firebaseLive?!candidate.disabled:active(candidate)),401,'Email or password is incorrect.');
        currentHash=candidate.password;
        token=await signIn(email,password).catch(()=>null);
        check(token,401,'Email or password is incorrect.');
      }
      check(typeof token==='string'&&token.length<=16_384,400,'Provide a Firebase ID token.');
      const verify=options.firebaseLive&&path==='/firebase/password'&&options.firebasePendingIdentity
        ?options.firebasePendingIdentity:options.firebaseIdentity;
      const identity=await verify(token).catch(()=>null);
      check(identity,401,'Firebase sign-in could not be verified.');
      const accountId=applicationIdForFirebase(identity.uid,identity.projectId);
      const provider=identity.provider==='google.com'?'google':identity.provider==='github.com'?'github':null;
      let user=userById(accountId);
      if(options.firebaseLive&&provider)check(options.firebaseWeb?.[provider],403,'This sign-in provider is unavailable.');
      const subject=identity.subjects.length===1?identity.subjects[0]:undefined;
      const recordReceipt=()=>{
        db.prepare("DELETE FROM auth_tokens WHERE kind='firebase-consumed' AND expires<=?").run(Date.now());
        const receipt=digest('firebase-session:'+token);
        const accepted=db.prepare("INSERT OR IGNORE INTO auth_tokens VALUES (?,'firebase-consumed',NULL,?,'{}')").run(receipt,Date.now()+600_000);
        check(accepted.changes===1,401,'This Firebase sign-in has already been used.');
      };
      if(path==='/firebase/signup'){
        check(!accountFor(db,current),409,'Sign out before creating a separate account.');
        check(!user&&!userByEmail(identity.email),409,'An account already exists. Sign in to link your provider.');
        check(provider&&subject&&identity.emailVerified,403,'Register using a verified Google or GitHub identity.');
        const profile=registration(data);
        const created=transaction(db,()=>{
          recordReceipt();
          check(!identityFor(provider,subject),409,'This provider identity is already linked.');
          const created=createUser(identity.email,'',profile,true,'',accountId);
          db.prepare('INSERT INTO oauth_identities VALUES (?,?,?)').run(provider,subject,created.id);
          return beginLogin(res,created,undefined,options.firebaseLive?token:undefined,identity);
        });
        return send(res,201,created);
      }
      if(options.firebaseLive&&path==='/firebase/password'&&user&&!user.disabled&&!user.mustChange&&user.email===identity.email&&user.emailRequired){
        if(!identity.emailVerified){
          db.prepare('UPDATE users SET emailVerifiedAt=NULL WHERE id=?').run(user.id);
          return send(res,200,beginLogin(res,userById(user.id)!,current,token,identity));
        }
        db.prepare('UPDATE users SET emailVerifiedAt=COALESCE(emailVerifiedAt,?) WHERE id=?').run(now(),user.id);
        user=userById(user.id);
      }
      if(options.firebaseLive&&provider&&!user)
        check(false,409,'This provider is not registered. Use Create account or sign in with your existing method.');
      check(active(user)&&user.email===identity.email&&!user.mustChange,403,'This Firebase identity is not bound to an active account.');
      if(path==='/firebase/link'){
        const actor=accountFor(db,current);
        check(current&&actor?.id===user.id&&provider&&subject&&identity.emailVerified,403,'Confirm the active account and verified provider before linking.');
        sensitive(actor.id,digest(current));
        transaction(db,()=>{
          recordReceipt();
          check(!identityFor(provider,subject)&&!db.prepare('SELECT 1 FROM oauth_identities WHERE provider=? AND userId=?').get(provider,user.id),409,'This provider identity is already linked.');
          db.prepare('INSERT INTO oauth_identities VALUES (?,?,?)').run(provider,subject,user.id);
          event(user.id,'Linked '+provider);
        });
        return send(res,200,{linked:true});
      }
      if(provider){
        const linkage=db.prepare('SELECT subject FROM oauth_identities WHERE provider=? AND userId=?').get(provider,user.id);
        check(linkage&&identity.subjects.includes(String(linkage.subject)),403,'Link this provider to your account before signing in.');
      }else check(path==='/firebase/password'&&(options.firebaseLive||currentHash&&user.password===currentHash),403,'Use the confirmed password sign-in for this account.');
      const state=transaction(db,()=>{recordReceipt();return beginLogin(res,user,current,options.firebaseLive?token:undefined,identity);});
      return send(res,200,state);
    }
    return false;
  };
}
