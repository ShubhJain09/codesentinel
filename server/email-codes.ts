import {createHmac,randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
import type {DB} from './db.ts';

export const codeResendMs=60_000;
type Purpose='verify'|'reset';
type Identity={id:string;email:string};
type Challenge={email:string;proof:string;expires:number;sentAt:number;attempts:number};

export function emailCodes(db:DB,masterKey?:Buffer) {
  const key=createHmac('sha256',masterKey??randomBytes(32)).update('codesentinel/email-otp/v1').digest();
  const digest=(user:Identity,kind:Purpose,code:string)=>createHmac('sha256',key)
    .update(JSON.stringify([user.id,kind,user.email,code])).digest('hex');
  const row=(id:string,kind:Purpose)=>db.prepare('SELECT email,proof,expires,sentAt,attempts FROM email_codes WHERE userId=? AND kind=?')
    .get(id,kind) as Challenge|undefined;

  function issue(user:Identity,kind:Purpose,expires:number) {
    const now=Date.now(), previous=row(user.id,kind);
    if(previous?.email===user.email&&previous.sentAt+codeResendMs>now)return null;
    let code:string,proof:string;
    do {
      code=String(randomInt(1_000_000)).padStart(6,'0');
      proof=digest(user,kind,code);
    } while(proof===previous?.proof);
    db.prepare(`INSERT INTO email_codes VALUES (?,?,?,?,?,?,0)
      ON CONFLICT (userId,kind) DO UPDATE SET email=excluded.email,proof=excluded.proof,expires=excluded.expires,sentAt=excluded.sentAt,attempts=0`)
      .run(user.id,kind,user.email,proof,expires,now);
    return {code,proof};
  }
  function match(user:Identity,kind:Purpose,input:unknown) {
    const code=typeof input==='string'&&/^\d{6}$/.test(input)?input:null;
    const pending=row(user.id,kind);
    if(!code||!pending||pending.email!==user.email||pending.expires<=Date.now()||pending.attempts>=5)return null;
    const proof=digest(user,kind,code);
    if(timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(pending.proof,'hex')))return proof;
    db.prepare('UPDATE email_codes SET attempts=attempts+1 WHERE userId=? AND kind=? AND proof=?').run(user.id,kind,pending.proof);
    return null;
  }
  const forget=(id:string,kind:Purpose,proof:string)=>db.prepare('DELETE FROM email_codes WHERE userId=? AND kind=? AND proof=?').run(id,kind,proof);
  const consume=(id:string,kind:Purpose,proof:string)=>db.prepare(
    'DELETE FROM email_codes WHERE userId=? AND kind=? AND proof=? AND expires>? AND attempts<5 RETURNING userId')
    .get(id,kind,proof,Date.now())?.userId===id;
  return {issue,match,forget,consume,resendAt:(id:string,kind:Purpose)=>(row(id,kind)?.sentAt??0)+codeResendMs};
}
