import { digest, type DB } from '../db.ts';
import { check, HttpError } from '../security.ts';
import { applicationIdForFirebase, type FirebaseSessionIdentity } from './identity.ts';

type Receipt = Required<Pick<FirebaseSessionIdentity,'uid'|'email'|'provider'|'authTime'>>;

export function connectedFirebaseSessions(db:DB, verify:(receipt:Receipt)=>Promise<boolean>) {
  db.exec(`CREATE TABLE IF NOT EXISTS firebase_session_bindings (
    sessionHash TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE,
    uid TEXT NOT NULL, email TEXT NOT NULL, provider TEXT NOT NULL, authTime INTEGER NOT NULL
  ) STRICT`);

  function bind(token:string, actor:string, identity:FirebaseSessionIdentity) {
    check(Number.isSafeInteger(identity.authTime)&&applicationIdForFirebase(identity.uid,identity.projectId)===actor,
      401,'This account could not be verified.');
    db.prepare('INSERT INTO firebase_session_bindings VALUES (?,?,?,?,?)')
      .run(digest(token),identity.uid,identity.email,identity.provider,identity.authTime!);
  }

  async function valid(hash:string,actor:string) {
    const current=()=>db.prepare(`SELECT b.uid,b.email,b.provider,b.authTime
      FROM firebase_session_bindings b JOIN sessions s ON s.token=b.sessionHash JOIN users u ON u.id=s.userId
      WHERE s.token=? AND s.userId=? AND s.expires>? AND u.email=b.email AND u.disabled=0
      AND (u.emailRequired=0 OR u.emailVerifiedAt IS NOT NULL)`).get(hash,actor,Date.now()) as Receipt|undefined;
    const receipt=current();
    if(!receipt)return false;
    const verified=await verify(receipt).catch(()=>{throw new HttpError(503,'Account verification is temporarily unavailable. Try again shortly.');});
    if(!verified)db.prepare('DELETE FROM sessions WHERE token=? AND userId=?').run(hash,actor);
    return verified&&!!current();
  }

  return {bind,valid};
}
