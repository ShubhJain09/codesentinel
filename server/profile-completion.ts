import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {policies} from '../shared/policy.ts';
import {accountFor,now,transaction,type DB} from './db.ts';
import {check,field,HttpError,normalizedUsername} from './security.ts';
import {maskedPhone,normalizePhone,phoneCountry,syntheticPhone,type SmsVerifier} from './sms-verification.ts';

type Options={db:DB;sms?:SmsVerifier|undefined;requirePhone?:boolean|undefined;requirePhoneForExisting?:boolean|undefined;totpKey?:Buffer|undefined};
type Row={onboardingRequired:number;profileCompletedAt:string|null;phone:string|null;phoneVerifiedAt:string|null;emailVerifiedAt:string|null};
type Challenge={phone:string;nonce:string;providerId:string|null;mode:string;expires:number;sentAt:number;attempts:number};
const minute=60_000;

export function profileCompletion({db,sms,requirePhone,requirePhoneForExisting,totpKey}:Options) {
  const abuseKey=createHmac('sha256',totpKey??randomBytes(32)).update('codesentinel/sms-rate/v1').digest();
  const current=(id:string)=>db.prepare('SELECT onboardingRequired,profileCompletedAt,phone,phoneVerifiedAt,emailVerifiedAt FROM users WHERE id=?').get(id) as Row|undefined;
  const pending=(id:string)=>db.prepare('SELECT phone,nonce,providerId,mode,expires,sentAt,attempts FROM phone_challenges WHERE userId=?').get(id) as Challenge|undefined;
  const clear=(id:string)=>db.prepare('DELETE FROM phone_challenges WHERE userId=?').run(id);
  const accepted=(id:string)=>!!db.prepare('SELECT 1 FROM policy_acceptances WHERE userId=? AND terms=? AND privacy=?').get(id,policies.terms,policies.privacy);
  const required=(id:string)=>{
    if(!requirePhone||!sms)return false;
    const user=current(id);
    return !!user&&(!!user.onboardingRequired||!!requirePhoneForExisting)&&
      (!user.profileCompletedAt||!user.phoneVerifiedAt||!user.emailVerifiedAt||!accepted(id));
  };
  const needsAttention=(id:string)=>{
    const user=current(id);
    return !!user&&!!user.onboardingRequired&&!user.profileCompletedAt;
  };

  function state(id:string) {
    const user=current(id)!;
    db.prepare('DELETE FROM phone_challenges WHERE userId=? AND expires<=?').run(id,Date.now()-1440*minute);
    const challenge=pending(id);
    const verified=!!user.phoneVerifiedAt&&!!user.phone;
    const waiting=!!challenge&&challenge.expires>Date.now()&&challenge.mode===sms?.mode;
    const phase=waiting&&challenge.attempts<5?(challenge.providerId?'code':'sending'):challenge?.providerId?'expired':'number';
    const phone=verified?user.phone:phase==='number'?null:challenge?.phone;
    return {
      mode:sms?.mode??'unavailable',required:required(id),emailVerified:!!user.emailVerifiedAt,policiesAccepted:accepted(id),
      completed:!!user.profileCompletedAt,verified,verifiedAt:user.phoneVerifiedAt,
      masked:phone?maskedPhone(phone):'',phoneCountry:phone?phoneCountry(phone):null,
      resendAt:challenge?challenge.sentAt+minute:null,
      phase,
    };
  }

  function save(id:string,data:Record<string,unknown>) {
    const name=field(data.name,'display name',2,80), username=normalizedUsername(data.username);
    transaction(db,()=>{
      check(!db.prepare('SELECT 1 FROM users WHERE username=? AND id<>?').get(username,id),409,'This username is taken. Choose another.');
      db.prepare('UPDATE users SET name=?,username=? WHERE id=?').run(name,username,id);
    });
  }

  async function send(id:string,token:string,data:Record<string,unknown>) {
    const provider=sms;
    check(provider,503,'SMS verification is unavailable. You can continue to your workspace.');
    const existing=pending(id);
    const phone=data.resend===true?existing?.phone:normalizePhone(data.phone,data.country);
    check(phone,400,'Enter a phone number before requesting a code.');
    if(provider.mode==='test'){
      const account=accountFor(db,token);
      check(account?.email.endsWith('@example.test')&&syntheticPhone(phone),403,'The local test transport only supports reserved synthetic accounts and numbers.');
    }
    const time=Date.now(), nonce=randomUUID();
    const fingerprint=createHmac('sha256',abuseKey).update(phone).digest('hex');
    transaction(db,()=>{
      check(accountFor(db,token)?.id===id,401,'Sign in to verify a phone number.');
      const previous=pending(id), user=current(id)!;
      check(!db.prepare('SELECT 1 FROM phone_challenges WHERE phone=? AND userId<>? AND expires>?').get(phone,id,time)
        &&!db.prepare('SELECT 1 FROM users WHERE phone=? AND id<>? AND phoneVerifiedAt IS NOT NULL').get(phone,id),
        409,'This number cannot be enrolled right now.');
      check(!user.phoneVerifiedAt||user.phone!==phone,409,'This phone number is already verified.');
      check(!previous||previous.sentAt+minute<=time,429,'Wait one minute before requesting another code.');
      db.prepare('DELETE FROM phone_challenges WHERE expires<=?').run(time-1440*minute);
      db.prepare('DELETE FROM phone_requests WHERE at<=?').run(time-1440*minute);
      const count=(sql:string,...args:(number|string)[])=>Number(db.prepare(sql).get(...args)?.n);
      check(count('SELECT COUNT(*) AS n FROM phone_requests WHERE userId=? AND at>?',id,time-15*minute)<3
        &&count('SELECT COUNT(*) AS n FROM phone_requests WHERE phoneHash=?',fingerprint)<5
        &&count('SELECT COUNT(*) AS n FROM phone_requests')<50,429,'Too many verification requests. Try again later.');
      db.prepare('INSERT INTO phone_requests VALUES (?,?,?)').run(id,fingerprint,time);
      db.prepare('INSERT OR REPLACE INTO phone_challenges VALUES (?,?,?,?,?,?,?,0)').run(id,phone,nonce,null,provider.mode,time+10*minute,time);
      if(user.phoneVerifiedAt)db.prepare('UPDATE users SET phone=NULL,phoneVerifiedAt=NULL,profileCompletedAt=NULL WHERE id=?').run(id);
    });
    try {
      const challenge=await provider.send(phone);
      db.prepare('UPDATE phone_challenges SET providerId=? WHERE userId=? AND nonce=?').run(challenge,id,nonce);
    } catch(error) {
      db.prepare('UPDATE phone_challenges SET expires=? WHERE userId=? AND nonce=?').run(time,id,nonce);
      if(error instanceof HttpError)throw error;
      check(false,503,'The code could not be sent. Try again after the cooldown.');
    }
    check(accountFor(db,token)?.id===id,401,'Sign in to finish phone verification.');
    return state(id);
  }

  async function verify(id:string,token:string,data:Record<string,unknown>) {
    const provider=sms, row=pending(id);
    check(provider,503,'SMS verification is unavailable.');
    const code=field(data.code,'six-digit code',6,6);
    check(/^\d{6}$/.test(code),400,'Enter the six digits from your message.');
    check(row&&row.mode===provider.mode&&row.providerId&&row.expires>Date.now()&&row.attempts<5,400,'This code expired. Request a new code.');
    if(provider.mode==='test')check(accountFor(db,token)?.email.endsWith('@example.test')&&syntheticPhone(row.phone),403,'Use a reserved synthetic account and number.');
    const result=db.prepare('UPDATE phone_challenges SET attempts=attempts+1 WHERE userId=? AND nonce=? AND attempts<5 AND expires>?')
      .run(id,row.nonce,Date.now());
    check(result.changes===1,400,'This code expired. Request a new code.');
    let verified:'approved'|'invalid'|'expired';
    try {verified=await provider.verify(row.phone,row.providerId,code);}
    catch {check(false,503,'The code could not be checked. Try again shortly.');}
    if(verified==='expired')db.prepare('UPDATE phone_challenges SET expires=? WHERE userId=? AND nonce=?').run(Date.now(),id,row.nonce);
    check(verified!=='expired',400,'This code expired. Request a new code.');
    check(verified==='approved',400,'That code did not match. Check the message and try again.');
    transaction(db,()=>{
      check(accountFor(db,token)?.id===id,401,'Sign in to finish phone verification.');
      check(db.prepare('DELETE FROM phone_challenges WHERE userId=? AND nonce=? AND expires>?').run(id,row.nonce,Date.now()).changes===1,
        400,'This code expired. Request a new code.');
      db.prepare('UPDATE users SET phone=?,phoneVerifiedAt=? WHERE id=?').run(row.phone,now(),id);
    });
    return state(id);
  }

  function complete(id:string) {
    const user=current(id)!;
    check(accepted(id),400,'Acknowledge the current Terms and Privacy Notice first.');
    if(sms&&requirePhone&&required(id)) {
      check(user.emailVerifiedAt,403,'Verify your email before completing your profile.');
      check(user.phoneVerifiedAt,403,'Verify your phone before completing your profile.');
    }
    db.prepare('UPDATE users SET profileCompletedAt=COALESCE(profileCompletedAt,?) WHERE id=?').run(now(),id);
  }

  return {state,save,send,verify,complete,required,needsAttention,clear};
}
