import { createPublicationPolicy } from './publication-policy.ts';
import type { PublicationCommand } from '../beta-publication.ts';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { firebaseAccountId, verifyFirebaseIdentity } from './identity.ts';
import { check } from '../security.ts';
import { operationalNamespace } from './operational.ts';

export type PlatformAccountAction = 'suspend' | 'reactivate' | 'revoke';
export type PlatformRole = 'platform-owner' | 'platform-admin';
const validRole = (role:unknown):role is PlatformRole => role==='platform-owner'||role==='platform-admin';

export function createPlatformDirectory(auth:Auth,firestore:Firestore,namespace='roles',workspaceNamespace=operationalNamespace) {
  const root=firestore.collection('platformControl').doc(namespace);
  const principal=(uid:string)=>root.collection('principals').doc(uid);
  const audit=root.collection('audit');
  const restricted=(uid:string)=>root.collection('restrictions').doc(uid);
  const activeMutations=new Set<string>();

  // Host-operator only. This is never registered as an HTTP route.
  async function bootstrap(uid:string) {
    check(firebaseAccountId.test(uid),400,'Provide an explicit application Firebase UID.');
    const user=await auth.getUser(uid);
    check(user.emailVerified&&!user.disabled&&user.email?.endsWith('@example.test'),403,'Select a verified active synthetic Firebase account.');
    await firestore.runTransaction(async tx=>{
      const state=await tx.get(root);
      const record=await tx.get(principal(uid));
      if(state.exists){
        check(state.get('bootstrapUid')===uid&&record.get('role')==='platform-owner',409,'The platform is already initialized.');
        return;
      }
      tx.create(root,{owners:1,bootstrapUid:uid});
      tx.create(principal(uid),{role:'platform-owner'});
      tx.create(audit.doc(),{action:'bootstrap',target:uid,at:new Date()});
    });
    await auth.setCustomUserClaims(uid,{...user.customClaims,codeSentinelPlatformRole:'platform-owner'});
  }

  async function requireMaybe(tx:Transaction,uid:string,role:PlatformRole) {
    const record=await tx.get(principal(uid));
    check(record.get('role')===role,403,'Your platform role changed.');
  }

  async function roleFor(uid:string) {
    const [local,account]=await Promise.all([
      principal(uid).get(),
      auth.getUser(uid).catch((error:unknown)=>{
        if((error as {code?:unknown}).code==='auth/user-not-found')return null;
        throw error;
      }),
    ]);
    const role=local.get('role');
    return account?.emailVerified&&!account.disabled&&validRole(role)&&account.customClaims?.codeSentinelPlatformRole===role?role:null;
  }

  async function verify(token:string,appUser:string) {
    const identity=await verifyFirebaseIdentity(auth,token).catch(()=>null);
    check(identity?.uid===appUser,403,'Confirm the same Firebase identity as the signed-in account.');
    const account=await auth.getUser(appUser);
    const role=account.customClaims?.codeSentinelPlatformRole;
    check(account.emailVerified&&!account.disabled&&validRole(role)&&identity.platformRole===role,403,'This account has no platform role.');
    // A stale Firebase claim can only deny access; it cannot restore a removed role.
    return {uid:appUser,role};
  }

  async function confirm(token:string,appUser:string) {
    const {uid,role}=await verify(token,appUser);
    await firestore.runTransaction(tx=>requireMaybe(tx,uid,role));
  }

  async function view(token:string,appUser:string) {
    const {uid,role}=await verify(token,appUser);
    return firestore.runTransaction(async tx=>{
      await requireMaybe(tx,uid,role);
      const users=await tx.get(root.collection('principals').limit(100));
      const events=await tx.get(audit.orderBy('at','desc').limit(50));
      return {role,principals:users.docs.map(doc=>({uid:doc.id,role:doc.get('role')})),
        audit:events.docs.map(doc=>({action:doc.get('action'),target:doc.get('target'),at:doc.get('at').toDate().toISOString()}))};
    });
  }

  async function changeRole(token:string,appUser:string,target:string,next:PlatformRole|null,recheck:()=>void=()=>{}) {
    const {uid,role}=await verify(token,appUser);
    check(role==='platform-owner'&&uid!==target,403,'Only a platform owner can change another administrator’s role.');
    check(firebaseAccountId.test(target)&&(next===null||validRole(next)),400,'Choose a valid role and account.');
    const recipient=await auth.getUser(target);
    check(next===null||recipient.emailVerified&&!recipient.disabled,403,'Grant roles only to verified active accounts.');
    await firestore.runTransaction(async tx=>{
      await requireMaybe(tx,uid,role);
      const current=await tx.get(principal(target));
      const state=await tx.get(root);
      const restriction=await tx.get(restricted(target));
      check(next===null||!restriction.exists,409,'Complete the pending account status operation first.');
      const owners=Number(state.get('owners'));
      const delta=Number(next==='platform-owner')-Number(current.get('role')==='platform-owner');
      check(Number.isSafeInteger(owners)&&owners+delta>=1,409,'Keep at least one platform owner.');
      recheck();
      if((current.get('role')??null)===next)return;
      if(next)tx.set(principal(target),{role:next});
      else tx.delete(principal(target));
      tx.update(root,{owners:owners+delta});
      tx.create(audit.doc(),{action:'role.change',actor:uid,target,role:next,at:new Date()});
    });
    // The directory is authoritative. SDK failures here leave access denied until repair.
    const latest=(await principal(target).get()).get('role');
    const claims={...recipient.customClaims};
    if(validRole(latest))claims.codeSentinelPlatformRole=latest;
    else delete claims.codeSentinelPlatformRole;
    await auth.setCustomUserClaims(target,claims);
  }

  async function changeAccount(token:string,appUser:string,target:string,action:PlatformAccountAction,
    recheck:()=>void, local:(disabled:boolean|undefined)=>void) {
    const {uid,role}=await verify(token,appUser);
    check(role==='platform-owner'&&uid!==target,403,'Only a platform owner can manage another account.');
    check(firebaseAccountId.test(target),400,'Choose a valid account.');
    const recipient=await auth.getUser(target).catch((error:unknown)=>{
      if((error as {code?:unknown}).code==='auth/user-not-found')return null;
      throw error;
    });
    check(recipient?.email?.endsWith('@example.test'),404,'Synthetic Firebase account not found.');
    check(!activeMutations.has(target),409,'An account operation is already running.');
    activeMutations.add(target);
    const event=audit.doc();
    try {
      await firestore.runTransaction(async tx=>{
        await requireMaybe(tx,uid,role);
        const targetRole=await tx.get(principal(target));
        check(targetRole.get('role')!=='platform-owner',409,'Transfer platform ownership before managing this account.');
        if(action==='suspend'){
          const organizations=await tx.get(firestore.collection('operational').doc(workspaceNamespace)
            .collection('accounts').doc(target).collection('workspaces').where('role','==','owner').limit(40));
          check(!organizations.docs.some(doc=>doc.get('kind')==='organization'),409,'Transfer any Firestore organization ownership first.');
        }
        recheck();
        tx.set(restricted(target),{action,at:new Date()});
        tx.create(event,{action:'account.'+action+'.requested',actor:uid,target,at:new Date()});
      });
      recheck();
      if(action==='suspend')local(true);
      if(action==='revoke')local(undefined);
      try {
        if(action!=='revoke')await auth.updateUser(target,{disabled:action==='suspend'});
        await auth.revokeRefreshTokens(target);
      } catch {
        check(false,503,'The Firebase operation has not finished. Retry from the Owner console.');
      }
      await firestore.runTransaction(async tx=>{
        await requireMaybe(tx,uid,role);
        recheck();
        tx.delete(restricted(target));
        tx.create(audit.doc(),{action:'account.'+action+'.completed',actor:uid,target,at:new Date()});
      });
      if(action==='reactivate'){
        recheck();
        local(false);
      }
    }finally{
      activeMutations.delete(target);
    }
  }

  const publication = createPublicationPolicy(firestore,root,(tx,uid)=>requireMaybe(tx,uid,'platform-owner'));
  async function managePublication(token:string,appUser:string,command:PublicationCommand,recheck:()=>void) {
    const {uid,role}=await verify(token,appUser);
    check(role==='platform-owner',403,'Only a platform owner may manage beta publication.');
    return publication.manage(uid,command,recheck);
  }

  return {bootstrap,view,confirm,changeRole,roleFor,changeAccount,managePublication,publicationRevision:publication.revision};
}

export type PlatformDirectory = ReturnType<typeof createPlatformDirectory>;
