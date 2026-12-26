import { randomBytes } from 'node:crypto';
import { digest, id, now, transaction, type DB } from './db.ts';
import { check, field, hashPassword, normalizedEmail, normalizedUsername } from './security.ts';

export function allowedAvatar(value:unknown) {
  if(typeof value!=='string'||value.length>300)return false;
  return /^https:\/\/avatars\.githubusercontent\.com\/u\/[0-9]{1,20}(?:\?v=[0-9]{1,4})?$/.test(value)
    || /^https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9_./=-]+$/.test(value);
}

export function parseProfile(data:Record<string,unknown>) {
  const optional=(key:string,max:number)=>{
    const value=data[key];
    return value===undefined||value===null||value===''?'':field(value,key,1,max);
  };
  const name=field(data.name,'display name',2,80);
  const username=normalizedUsername(data.username);
  const bio=optional('bio',300);
  const github=optional('github',39);
  check(!github||/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(github),400,'Enter a valid GitHub username.');
  const avatar=optional('avatar',300);
  check(!avatar||allowedAvatar(avatar),400,'Use a supported Google or GitHub profile picture URL, or leave it blank.');
  const birthDate=optional('birthDate',10);
  if(birthDate) {
    const day=new Date(birthDate+'T00:00:00Z');
    check(/^\d{4}-\d{2}-\d{2}$/.test(birthDate)&&Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===birthDate
      &&birthDate<=now().slice(0,10),400,'Enter a valid date of birth or leave it blank.');
  }
  return {name,username,bio,github,avatar,birthDate};
}

export function audit(db:DB, workspaceId:string, actorId:string, subjectId:string, action:string) {
  db.prepare('INSERT INTO privileged_audit (id,workspaceId,actorId,subjectId,action,at) VALUES (?,?,?,?,?,?)')
    .run(id(),workspaceId,actorId,subjectId,action,now());
}

export function activeOwnerCount(db:DB, workspaceId:string) {
  return Number(db.prepare([
    "SELECT COUNT(*) AS total FROM memberships m JOIN users u ON u.id=m.userId",
    "WHERE m.workspaceId=? AND m.role='owner' AND u.disabled=0 AND u.mustChange=0 AND (u.emailRequired=0 OR u.emailVerifiedAt IS NOT NULL)",
  ].join(' ')).get(workspaceId)?.total);
}

function requireOwner(db:DB, workspaceId:string, actorId:string, token:string|undefined) {
  const allowed=token&&db.prepare([
    'SELECT 1 FROM memberships m JOIN users u ON u.id=m.userId JOIN sessions s ON s.userId=u.id',
    "WHERE m.workspaceId=? AND u.id=? AND m.role='owner' AND u.disabled=0 AND u.mustChange=0 AND (u.emailRequired=0 OR u.emailVerifiedAt IS NOT NULL) AND s.token=? AND s.expires>?",
  ].join(' ')).get(workspaceId,actorId,digest(token),Date.now());
  check(allowed,403,'An active organization owner must authorize this change.');
}

const temp = async () => {
  const temporaryPassword=randomBytes(24).toString('base64url');
  return {temporaryPassword,password:await hashPassword(temporaryPassword)};
};

export async function createManagedAccount(db:DB, workspaceId:string, actorId:string, token:string|undefined, data:Record<string,unknown>) {
  requireOwner(db,workspaceId,actorId,token);
  const username=normalizedUsername(data.username);
  const name=field(data.name,'display name',2,80);
  const email=normalizedEmail(data.email);
  const credential=await temp();
  return transaction(db, () => {
    requireOwner(db,workspaceId,actorId,token);
    check(!db.prepare('SELECT 1 FROM users WHERE email=? OR username=?').get(email,username),409,'Email or username is unavailable.');
    const account=id();
    db.prepare('INSERT INTO users (id,email,username,name,password,acceptedAt,managedBy,mustChange) VALUES (?,?,?,?,?,?,?,1)')
      .run(account,email,username,name,credential.password,'',workspaceId);
    db.prepare("INSERT INTO memberships VALUES (?,?,'member')").run(workspaceId,account);
    audit(db,workspaceId,actorId,account,'account.create');
    return {id:account,temporaryPassword:credential.temporaryPassword};
  });
}

export async function changeManagedAccount(db:DB, workspaceId:string, actorId:string, token:string|undefined, subjectId:string, action:unknown) {
  requireOwner(db,workspaceId,actorId,token);
  check(subjectId!==actorId,400,'Use your account settings to manage your own credentials.');
  check(action==='disable'||action==='enable'||action==='reset',400,'Choose a supported account action.');
  const credential=action==='reset'?await temp():null;
  return transaction(db,()=>{
    requireOwner(db,workspaceId,actorId,token);
    const subject=db.prepare([
      'SELECT u.disabled,m.role FROM memberships m JOIN users u ON u.id=m.userId',
      'WHERE m.workspaceId=? AND u.id=? AND u.managedBy=?',
    ].join(' ')).get(workspaceId,subjectId,workspaceId);
    check(subject,404,'This organization does not manage that account.');
    if(action==='disable'&&subject.role==='owner'&&subject.disabled===0) {
      check(activeOwnerCount(db,workspaceId)>1,409,'Keep at least one active owner.');
    }
    if(credential) {
      db.prepare('UPDATE users SET password=?,mustChange=1 WHERE id=?').run(credential.password,subjectId);
    } else {
      db.prepare('UPDATE users SET disabled=? WHERE id=?').run(Number(action==='disable'),subjectId);
    }
    if(action!=='enable') {
      db.prepare('DELETE FROM sessions WHERE userId=?').run(subjectId);
      db.prepare('DELETE FROM auth_tokens WHERE userId=?').run(subjectId);
    }
    audit(db,workspaceId,actorId,subjectId,'account.'+action);
    return credential?{updated:true,temporaryPassword:credential.temporaryPassword}:{updated:true};
  });
}
