import { useState, type FormEvent } from 'react';
import { Confirmation } from '../../app/workspace/foundation';
import { academicPath, humanError, request, useAcademic } from '../client';
import { ManagementTable } from '../ManagementTable';
import type { Member } from '../../../shared/types';

type Change = {member:Member;action:'reset'|'enable'|'disable'};
export function ManagedAccounts({workspaceId,members,reload}: {workspaceId:string;members:Member[];reload:()=>void}) {
  const {session}=useAcademic();
  const [confirm,setConfirm]=useState<Change>();
  const [issued,setIssued]=useState('');
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const base=academicPath(workspaceId,'/managed-accounts');

  async function save(event?:FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if(busy||(!event&&!confirm)) return;
    const form=event?.currentTarget;
    setBusy(true);setIssued('');setError('');setStatus('');
    try {
      const result=await request<{temporaryPassword?:string}>(form?base:base+'/'+confirm!.member.id,
        form?{method:'POST',data:Object.fromEntries(new FormData(form))}:{method:'PATCH',data:{action:confirm!.action}});
      setIssued(result.temporaryPassword??'');
      setStatus(form?'Managed account created.':'Managed account updated.');
      form?.reset();reload();
    } catch(error) {setError(humanError(error));}
    finally {setConfirm(undefined);setBusy(false);}
  }
  const managed=members.filter(member=>member.managed&&member.id!==session.account?.id);
  return <section className="cs-security-section" aria-labelledby="cs-managed-accounts">
    <h2 id="cs-managed-accounts">Managed accounts</h2>
    <p>These accounts are scoped to this organization. Members must replace a temporary password before entering the workspace.</p>
    {managed.length>0&&<ManagementTable label="Managed accounts" heads={['Account','Status','Actions']} rows={managed.map(member=>({
      id:member.id,cells:[
        <code>@{member.username}</code>,
        <span className="cs-core-tag">{member.disabled?'Disabled':member.mustChange?'Change required':'Active'}</span>,
        <div className="cs-management-actions">
          <button className="cs-button" type="button" disabled={busy} onClick={()=>setConfirm({member,action:member.disabled?'enable':'disable'})}>
            {member.disabled?'Enable':'Disable'} @{member.username}</button>
          <button className="cs-button" type="button" disabled={busy} onClick={()=>setConfirm({member,action:'reset'})}>Reset password for @{member.username}</button>
        </div>,
      ],
    }))}/>}
    <details className="cs-management-disclosure"><summary>Create managed account</summary>
      <form className="cs-account-form cs-management-form" onSubmit={event=>void save(event)}>
        <div className="cs-management-fields">
          <label>Managed display name<input name="name" required minLength={2} maxLength={80}/></label>
          <label>Managed username<input name="username" required minLength={3} maxLength={39}/></label>
        </div>
        <label>Managed email<input name="email" type="email" required maxLength={120}/></label>
        <div><button disabled={busy} className="cs-button cs-button-primary" type="submit">Create managed account</button></div>
      </form>
    </details>
    {issued&&<div className="cs-recovery-receipt"><h3>Temporary password</h3>
      <p>Copy this password once and share it privately with the intended member.</p>
      <code>{issued}</code> <button className="cs-button" type="button" onClick={()=>setIssued('')}>Dismiss password</button>
    </div>}
    {status&&<p className="cs-management-feedback" role="status">{status}</p>}{error&&<p className="cs-management-feedback" data-state="error" role="alert">{error}</p>}
    {confirm&&<Confirmation title={confirm.action==='reset'?'Reset managed password?':confirm.action==='disable'?'Disable managed account?':'Re-enable managed account?'}
      description={'Account @'+confirm.member.username+(confirm.action==='enable'?' can sign in again.':' will lose existing sessions.')}
      confirmLabel={confirm.action==='reset'?'Reset password':confirm.action==='disable'?'Disable account':'Enable account'}
      onCancel={()=>setConfirm(undefined)} onConfirm={()=>void save()}/>}
  </section>;
}
