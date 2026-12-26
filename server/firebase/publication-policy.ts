import { randomUUID } from 'node:crypto';
import type { DocumentReference, Firestore, Transaction } from 'firebase-admin/firestore';
import { digest } from '../db.ts';
import type { PublicationCommand, PublicationOperation, PublicationTarget } from '../beta-publication.ts';

export function createPublicationPolicy(firestore:Firestore, root:DocumentReference,
  requireOwner:(tx:Transaction,uid:string)=>Promise<void>) {
  const settings=root.collection('publication').doc('settings');
  const grantFor=({user,workspace,repository,installation}:PublicationTarget)=>settings.collection('grants')
    .doc(digest(JSON.stringify([user,workspace,repository,installation])));
  async function revision(target:PublicationTarget, operation:PublicationOperation) {
    return firestore.runTransaction(async tx=>{
      const [control,grant]=await tx.getAll(settings,grantFor(target));
      const global=control?.get('revision'), current=grant?.get('revision'), operations=grant?.get('operations');
      return control?.get('enabled')===true&&typeof global==='string'&&typeof current==='string'
        &&Array.isArray(operations)&&operations.includes(operation)?global+':'+current:null;
    });
  }

  async function manage(uid:string,command:PublicationCommand,recheck:()=>void) {
    return firestore.runTransaction(async tx=>{
      await requireOwner(tx,uid);
      const control=await tx.get(settings), enabled=control.get('enabled')===true;
      if(!('target' in command)) {
        const next=command.action==='enable';
        recheck();
        if(next!==enabled) {
          tx.set(settings,{enabled:next,revision:randomUUID()});
          tx.create(root.collection('audit').doc(),{actor:uid,action:'publication.'+command.action,target:'publication',at:new Date()});
        }
        return {enabled:next};
      }
      const ref=grantFor(command.target), existing=await tx.get(ref);
      recheck();
      if(command.action==='inspect')return {enabled,operations:existing.get('operations')??[]};
      if(command.action==='grant'&&'operations' in command.target)tx.set(ref,{...command.target,revision:randomUUID()});
      else if(existing.exists)tx.delete(ref);
      tx.create(root.collection('audit').doc(),{actor:uid,action:'publication.'+command.action,target:command.target.user,
        workspace:command.target.workspace,repository:command.target.repository,installation:command.target.installation,at:new Date()});
      return {enabled,operations:'operations' in command.target?command.target.operations:[]};
    });
  }

  return { manage, revision };
}
