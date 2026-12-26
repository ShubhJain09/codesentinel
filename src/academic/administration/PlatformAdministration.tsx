import { useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { humanError,request,useAcademic,useRemote } from '../client';

type PlatformRole='platform-owner'|'platform-admin';
type Directory = {
  role:PlatformRole;
  principals:{uid:string;role:PlatformRole}[];
  audit:{action:string;target:string;at:string}[];
  counts:{accounts:number;organizations:number;scans:number};
  firestoreCounts?:{accounts:number;organizations:number;scans:number};
  accounts:{id:string;username:string;name:string;disabled:boolean;verified:boolean}[];
  organizations:{id:string;name:string;members:number}[];
};

export function PlatformAdministration() {
  const {session}=useAcademic();
  const access=useRemote<{role:PlatformRole|null}>(session.security?.firebasePreview&&session.account?'/platform/access':'',false,session.account?.id);
  const [directory,setDirectory]=useState<Directory|null>(null);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>,operation?:'role'|'account') {
    event.preventDefault();
    const form=event.currentTarget;
    const data=new FormData(form);
    const password=String(data.get('password')??'');
    setNotice('');
    setError('');
    setBusy(true);
    try {
      if(operation==='role'){
        await request('/platform/roles',{method:'POST',data:{password,target:data.get('target'),role:data.get('role')||null}});
        setNotice('The platform role was updated.');
      }
      if(operation==='account'){
        await request('/platform/accounts',{method:'POST',data:{password,target:data.get('target'),action:data.get('action')}});
        setNotice('The account action completed.');
      }
      setDirectory(await request<Directory>('/platform/view',{method:'POST',data:{password}}));
    }catch(error){
      setDirectory(null);
      setError(humanError(error));
    }finally{
      if(form.isConnected)form.reset();
      setBusy(false);
    }
  }
  if(access.loading)return <p className="cs-core-message" role="status">Checking platform access…</p>;
  if(!access.value?.role)return <p className="cs-core-message" role="alert">Platform administration is unavailable for this account.</p>;
  return <div className="cs-core-page cs-account-page cs-management cs-platform">
    <header className="cs-account-head">
      <span className="cs-account-avatar" aria-hidden="true"><KeyRound size={20}/></span>
      <div><h1>Platform administration</h1><p>CodeSentinel · {access.value.role==='platform-owner'?'Owner':'Administrator'}</p></div>
    </header>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {!directory?<form className="cs-core-panel cs-account-form cs-management-form" onSubmit={event=>void submit(event)}>
      <h2>Confirm your identity</h2>
      <label>Password<input type="password" name="password" autoComplete="current-password" required/></label>
      <button className="cs-button" disabled={busy}>Open administration</button>
    </form>:<>
      <section className="cs-core-panel">
        <h2>{directory.firestoreCounts?'SQLite-backed activity':'Platform usage'}</h2>
        <dl className="cs-account-ledger">{Object.entries(directory.counts).map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      </section>
      {directory.firestoreCounts&&<section className="cs-core-panel">
        <h2>Firestore preview activity</h2>
        <dl className="cs-account-ledger">{Object.entries(directory.firestoreCounts).map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      </section>}
      <section className="cs-core-panel" aria-label="Platform accounts">
        <h2>Account directory</h2>
        <ul>{directory.accounts.map(account=><li key={account.id}>{account.name} · @{account.username} · {account.verified?'Verified':'Unverified'} · {account.disabled?'Suspended':'Active'}</li>)}</ul>
      </section>
      <section className="cs-core-panel" aria-label="Platform organizations">
        <h2>Organizations</h2>
        {directory.organizations.length?<ul>{directory.organizations.map(org=><li key={org.id}>{org.name} · {org.members} members</li>)}</ul>:<p>No organization workspaces.</p>}
      </section>
      {directory.role==='platform-owner'&&<form className="cs-core-panel cs-account-form cs-management-form" onSubmit={event=>void submit(event,'role')}>
        <h2>Change a platform role</h2>
        <label>Account<select name="target" required defaultValue=""><option value="" disabled>Select a verified account</option>{directory.accounts.filter(a=>a.id!==session.account?.id&&a.verified&&!a.disabled).map(a=><option key={a.id} value={a.id}>@{a.username}</option>)}</select></label>
        <label>Role<select name="role" defaultValue="platform-admin"><option value="platform-admin">Platform administrator</option><option value="platform-owner">Platform owner</option><option value="">Remove platform access</option></select></label>
        <label>Password<input type="password" name="password" autoComplete="current-password" required/></label>
        <button className="cs-button" disabled={busy}>Save role</button>
      </form>}
      {directory.role==='platform-owner'&&<form className="cs-core-panel cs-account-form cs-management-form" onSubmit={event=>void submit(event,'account')}>
        <h2>Manage account access</h2>
        <label>Account<select name="target" required defaultValue=""><option value="" disabled>Select an account</option>{directory.accounts.filter(a=>a.id!==session.account?.id&&directory.principals.every(p=>p.uid!==a.id||p.role!=='platform-owner')).map(a=><option key={a.id} value={a.id}>@{a.username} · {a.disabled?'Suspended':'Active'}</option>)}</select></label>
        <label>Action<select name="action" required defaultValue=""><option value="" disabled>Select an action</option><option value="revoke">Revoke existing sessions</option><option value="suspend">Suspend account and revoke sessions</option><option value="reactivate">Reactivate account</option></select></label>
        <label>Password<input type="password" name="password" autoComplete="current-password" required/></label>
        <button className="cs-button" disabled={busy}>Apply account action</button>
      </form>}
      <section className="cs-core-panel" aria-label="Platform audit">
        <h2>Administrative audit</h2>
        {directory.audit.length?<ul>{directory.audit.map((event,index)=><li key={event.at+index}>{event.action} · {event.target} · <time dateTime={event.at}>{new Date(event.at).toLocaleString()}</time></li>)}</ul>:<p>No administrative events.</p>}
      </section>
    </>}
  </div>;
}
