import type { IncomingMessage, ServerResponse } from 'node:http';
import { now, transaction } from './db.ts';
import { body, check, cookie, hashPassword, normalizedEmail, validPassword } from './security.ts';
import { emailSetupCookie, factorCookie, type AccountSecurityOptions, type AccountSession } from './account-session.ts';

export function createRecoveryRoutes(options:AccountSecurityOptions, context:AccountSession) {
  const {db}=options;
  const {rates,userByEmail,userById,dispatch,pendingMail,send,findTicket,consume,codes,invalidate,
    cookies,secure,ephemeral,event,notifyPasswordChange}=context;
  return async (req:IncomingMessage,res:ServerResponse,path:string) => {
    const method=req.method;
    if(method==='POST'&&(path==='/email/resend'||path==='/password/forgot')) {
      check(!options.firebaseLive,404,'Use account recovery for this workspace.');
      rates('mail-ip:'+req.socket.remoteAddress,25,60_000);
      const email=normalizedEmail((await body(req)).email);
      rates('mail-address:'+email,3,15*60_000);
      const user=userByEmail(email);
      if(user&&!user.disabled&&(path==='/email/resend'?!user.emailVerifiedAt:!!user.emailVerifiedAt&&!!user.password)) {
        if(path==='/email/resend'||!db.prepare('SELECT 1 FROM users WHERE id=? AND managedBy IS NOT NULL').get(user.id)) {
          const delivery=dispatch(user,path==='/email/resend'?'verify':'reset');
          pendingMail.add(delivery);
          void delivery.then(()=>pendingMail.delete(delivery),()=>{
            pendingMail.delete(delivery);
            console.warn('[mail] Transactional delivery could not finish.');
          });
        }
      }
      return send(res,202,{ok:true});
    }
    if(method==='POST'&&(path==='/email/verify'||path==='/password/reset')) {
      check(!options.firebaseLive,404,'Use the account link in your email.');
      rates('mail-link:'+req.socket.remoteAddress,20,60_000);
      const data=await body(req);
      const kind=path==='/email/verify'?'verify':'reset';
      const token=typeof data.token==='string'&&data.token?data.token:undefined;
      const pending=token?findTicket(token,kind):undefined;
      const candidate=token?undefined:userByEmail(normalizedEmail(data.email));
      const codeProof=candidate?codes.match(candidate,kind,data.code):null;
      check(token?pending?.userId:codeProof,400,token?'This link is invalid or expired. Request a new link.':'This code is invalid or expired. Request a new code if needed.');
      const hash=kind==='reset'?await hashPassword(validPassword(data.password)):null;
      const userId=transaction(db,()=>{
        const used=token?consume(token,kind):undefined;
        const user=used?.userId?userById(used.userId):candidate?userById(candidate.id):undefined;
        if(!token)check(candidate&&codeProof&&user?.email===candidate.email&&codes.consume(candidate.id,kind,codeProof),400,
          'This code is invalid or expired. Request a new code if needed.');
        check(user&&!user.disabled,400,'This link is invalid or expired. Request a new link.');
        if(hash) {
          check(user.emailVerifiedAt&&!db.prepare('SELECT 1 FROM users WHERE id=? AND managedBy IS NOT NULL').get(user.id),400,'This link is invalid or expired.');
          db.prepare('UPDATE users SET password=? WHERE id=?').run(hash,user.id);
          invalidate(user.id);
          cookies(res,cookie('',secure,0),ephemeral(factorCookie,'',0));
          event(user.id,'Password reset');
        } else {
          db.prepare('UPDATE users SET emailVerifiedAt=COALESCE(emailVerifiedAt,?) WHERE id=?').run(now(),user.id);
          db.prepare("DELETE FROM auth_tokens WHERE userId=? AND kind IN ('verify','email-setup')").run(user.id);
          db.prepare("DELETE FROM email_codes WHERE userId=? AND kind='verify'").run(user.id);
          cookies(res,ephemeral(emailSetupCookie,'',0));
          event(user.id,'Email verified');
        }
        return user.id;
      });
      return send(res,200,{ok:true,passwordNotice:hash?await notifyPasswordChange(userId):undefined});
    }
    return false;
  };
}
