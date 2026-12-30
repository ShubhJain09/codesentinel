import { Building2, House, IdCard, KeyRound, Link2, Lock, Mail, Monitor, Pencil, ShieldCheck, User } from 'lucide-react';
import { GitHubIcon } from '../../components/GitHubIcon';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { initials } from '../../app/screens/Account';
import { GoogleIcon } from '../../components/GoogleIcon';
import { Ledger } from '../../app/workspace/foundation';
import { humanError, request, useAcademic, useRemote } from '../client';
import { RequestState } from '../Frame';
import { PhoneStatus, SecuritySettings } from './SecuritySettings';
import type { AcademicAccount, AcademicSession, AccountSecurity, EmailDelivery, ProfileSetup } from '../../../shared/types';

export function AccountAvatar({name,avatar}: {name:string;avatar?:string|undefined}) {
  const [failed,setFailed]=useState<string>();
  return avatar&&avatar!==failed
    ? <img className="cs-profile-avatar-image" src={avatar} referrerPolicy="no-referrer" alt="" onError={()=>setFailed(avatar)}/>
    : <>{initials(name)}</>;
}

export function WorkspaceIdentity({kind,name}: {kind:'organization'|'personal';name:string}) {
  const Icon=kind==='personal'?House:Building2;
  return <span className="cs-managed-identity"><span className="cs-account-avatar" aria-hidden="true"><Icon size={17}/></span><strong>{name}</strong></span>;
}

export function Feedback({message,error}: {message:string;error:string}) {
  return error?<p className="cs-management-feedback" data-state="error" role="alert">{error}</p>
    :message?<p className="cs-management-feedback" role="status">{message}</p>:null;
}

export function AccountProfile({account}: {account:AcademicAccount}) {
  const {replaceSession,session,workspaceId,choose}=useAcademic();
  const [query,setQuery]=useSearchParams();
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const security=useRemote<AccountSecurity>('/account/security',true,account.id);
  const phone=useRemote<ProfileSetup>('/account/onboarding',true,account.id);
  const editing=query.get('edit')==='1';
  const personal=session.workspaces.find(item=>item.kind==='personal');
  const memberships=session.workspaces.filter(item=>item.kind==='organization');
  const displayWorkspaces=personal?[personal,...memberships]:memberships;
  function edit(enabled:boolean) {
    setMessage('');setError('');
    const next=new URLSearchParams(query);
    if(enabled)next.set('edit','1');else next.delete('edit');
    setQuery(next,{replace:true});
  }
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy)return;
    setError('');setMessage('');setBusy(true);
    try{
      const updated=await request<AcademicSession>('/profile',{method:'PATCH',data:Object.fromEntries(new FormData(event.currentTarget))});
      replaceSession(updated);
      edit(false);
      setMessage('Profile saved.');
    }catch(problem){setError(humanError(problem));}
    finally{setBusy(false);}
  }
  return <div className="cs-core-page cs-account-page cs-management cs-connected-profile">
    <div className="cs-core-heading cs-management-heading"><div><h1>Profile</h1><p>Your CodeSentinel account and workspace memberships.</p></div>
      <Link className="cs-button" to="/app/settings">Account settings</Link></div>
    <nav className="cs-subnav cs-profile-tabs" aria-label="Account workspace">
      <Link to="/app/profile" aria-current="page"><User size={15} aria-hidden="true"/> Profile</Link>
      <Link to="/app/settings">Settings</Link><Link to="/app/settings#account-security">Security</Link><Link to="/app/integrations">Integrations</Link>
    </nav>
    <section className="cs-core-panel cs-profile-band" aria-label="Profile identity">
      <div className="cs-profile-avatar" aria-hidden="true"><AccountAvatar name={account.name} avatar={account.avatar}/></div>
      <div><h2>{account.name}</h2><p><code>@{account.username}</code></p>
        {account.bio&&<p className="cs-profile-bio">{account.bio}</p>}
        {account.github&&<p>GitHub profile · {account.github}</p>}</div>
      <button type="button" className="cs-button" disabled={editing} onClick={()=>edit(true)}><Pencil size={15} aria-hidden="true"/>{editing?'Editing':'Edit profile'}</button>
    </section>
    <div className="cs-profile-content cs-profile-ledgers">
        <Feedback message={message} error={error}/>
        {editing?<section className="cs-profile-edit" aria-labelledby="cs-edit-profile"><h2 id="cs-edit-profile">Edit profile</h2>
          <form className="cs-account-form cs-management-form" onSubmit={event=>void save(event)}>
            <div className="cs-management-fields">
              <label>Display name<input name="name" defaultValue={account.name} autoComplete="name" required maxLength={80} autoFocus/></label>
              <label>Username<input name="username" defaultValue={account.username} autoComplete="username" required minLength={3} maxLength={39}/></label>
            </div>
            <label>Bio<textarea name="bio" defaultValue={account.bio} rows={3} maxLength={300}/></label>
            <div className="cs-management-fields">
              <label>GitHub username (optional)<input name="github" defaultValue={account.github} maxLength={39}/></label>
              <label>Profile picture URL (optional)<input name="avatar" type="url" defaultValue={account.avatar} maxLength={300}/></label>
            </div>
            <label>Date of birth (private, optional)<input name="birthDate" type="date" defaultValue={account.birthDate}/></label>
            <div className="cs-management-actions"><button className="cs-button cs-button-primary" type="submit" disabled={busy}>{busy?'Saving…':'Save profile'}</button>
              <button type="button" className="cs-button" disabled={busy} onClick={()=>edit(false)}>Cancel</button></div>
          </form></section>:<section aria-labelledby="cs-profile-account"><h2 id="cs-profile-account">Account details</h2>
          <dl className="cs-account-ledger">
            <div><dt>Email address</dt><dd><span>{account.email}</span><small>Visible only to you</small></dd></div>
            {security.value&&<>
              <div><dt>Email verification</dt><dd>{security.value.emailVerifiedAt?'Verified':'Unverified'}</dd></div>
            </>}
            {phone.value&&<div><dt>Private phone</dt><dd><PhoneStatus phone={phone.value}/></dd></div>}
          </dl>
          {security.error&&<Feedback message="" error={security.error}/>}
          {phone.error&&<Feedback message="" error={phone.error}/>}
          {security.loading&&<p role="status">Loading account verification…</p>}
          <Link className="cs-management-link" to="/app/settings#account-security">Manage account security</Link>
        </section>}
        <section aria-labelledby="cs-profile-connections"><div className="cs-management-section-head">
          <h2 id="cs-profile-connections">Connected accounts</h2><Link className="cs-management-link" to="/app/settings#sign-in-accounts">Manage sign-in methods</Link></div>
          {security.value&&<ul className="cs-core-rows cs-management-rows">
            {(['github','google'] as const).map(provider=>{
              const label=provider==='github'?'GitHub':'Google';
              const state=security.value!;
              const linked=state.providers.includes(provider);
              return <li className="cs-core-row" key={provider}>
                <span className="cs-managed-identity"><span className="cs-account-avatar" aria-hidden="true">{provider==='github'?<GitHubIcon size={17}/>:<GoogleIcon/>}</span>
                  <strong>{label}<small>Account sign-in</small></strong></span>
                <span className="cs-core-tag" data-connected={linked}>{linked?'Connected':state[provider]?'Not connected':'Setup required'}</span>
              </li>;
            })}
          </ul>}
        </section>
        <section aria-labelledby="cs-profile-memberships"><div className="cs-management-section-head">
          <h2 id="cs-profile-memberships">Workspace memberships</h2><Link className="cs-management-link" to="/app/orgs">Manage organizations</Link></div>
          {displayWorkspaces.length>0&&<ul className="cs-core-rows cs-management-rows">{displayWorkspaces.map(item=><li className="cs-core-row" key={item.id}>
            <WorkspaceIdentity name={item.name} kind={item.kind}/>
            <div className="cs-management-actions"><span className="cs-core-tag">{item.role}{workspaceId===item.id?' · Current':''}</span>
              <Link className="cs-button" to={item.kind==='personal'?'/app':'/app/org'} onClick={()=>choose(item.id)} aria-label={'Open '+item.name}>Open</Link></div>
          </li>)}</ul>}
          {!memberships.length&&<p className="ws-muted">No organization memberships.</p>}
        </section>
    </div>
  </div>;
}

const settingsLinks=[
  {title:'Account',items:[['profile','Profile',User],['email-and-phone','Email and phone',Mail],['policy','Policies',IdCard]]},
  {title:'Security',items:[['account-security','Authentication',ShieldCheck],['sign-in-accounts','Connected accounts',Link2],['two-factor','Two-factor authentication',KeyRound],['active-sessions','Sessions',Monitor],['security-activity','Security activity',Lock]]},
  {title:'Workspace',items:[['organizations','Organizations',Building2]]},
] as const;
const settingsPaths:Record<string,string>={
  profile:'/app/profile?edit=1',organizations:'/app/orgs',
};
const settingsAliases:Record<string,string>={
  profile:'profile',account:'account-security',security:'account-security',emails:'email-and-phone',sessions:'active-sessions',
  connections:'sign-in-accounts',privacy:'policy',notifications:'security-activity',orgs:'organizations',workspace:'organizations',
};
function settingsHref(id:string){return Object.hasOwn(settingsPaths,id)?settingsPaths[id]!:'#'+id;}

function PasswordSettings({state,reload,email}: {state:AccountSecurity;reload:()=>void;email:string}) {
  const [note,setNote]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const needsIdentity=(state.totpEnabled||!state.hasPassword)&&!state.recent;
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||needsIdentity)return;
    const form=event.currentTarget;
    setBusy(true);setNote('');setError('');
    try{
      const result=await request<{passwordNotice?:EmailDelivery}>('/password',{method:'POST',data:Object.fromEntries(new FormData(form))});
      form.reset();reload();
      setNote('Password changed and other sessions revoked.'+(result.passwordNotice==='sent'?' A security notice was sent.':
        result.passwordNotice==='failed'?' The security notice could not be sent.':''));
    }catch(problem){setError(humanError(problem));}
    finally{setBusy(false);}
  }
  if(state.firebaseLive){
    if(!state.hasPassword)return null;
    async function sendReset() {
      setBusy(true);setError('');setNote('');
      try {
        await request('/firebase/recovery',{method:'POST',data:{email}});
        setNote('If a reset link is available for this account, you’ll receive it by email.');
      }catch(problem){setError(humanError(problem));}
      finally{setBusy(false);}
    }
    return <section className="cs-security-section" aria-labelledby="cs-password-heading">
      <h3 id="cs-password-heading">Change password</h3>
      <p>Request a password reset link by email.</p>
      <button type="button" className="cs-button" disabled={busy} onClick={()=>void sendReset()}>Send reset link</button>
      <Feedback message={note} error={error}/>
    </section>;
  }
  return <section className="cs-security-section" aria-labelledby="cs-password-heading">
    <h3 id="cs-password-heading">{state.hasPassword?'Change password':'Set a password'}</h3>
    {needsIdentity&&<p>Confirm your identity above to continue.</p>}
    <form className="cs-account-form cs-management-form" onSubmit={event=>void save(event)}>
      <div className="cs-management-fields">
        {state.hasPassword&&<label>Current password<input name="previous" type="password" autoComplete="current-password" required/></label>}
        <label>New password<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128}/></label>
      </div>
      <div><button className="cs-button" type="submit" disabled={busy||needsIdentity}>{state.hasPassword?'Change password':'Set password'}</button></div>
    </form>
    <Feedback message={note} error={error}/>
  </section>;
}

export function AccountSettingsPage({account}: {account:AcademicAccount}) {
  const security=useRemote<AccountSecurity>('/account/security',true,account.id);
  const phone=useRemote<ProfileSetup>('/account/onboarding',true,account.id);
  const {hash,state}=useLocation();
  const navigate=useNavigate();
  const [query]=useSearchParams();
  const legacy=query.get('section')??(hash.startsWith('#settings-')?hash.slice(10):'');
  const target=(Object.hasOwn(settingsAliases,legacy)?settingsAliases[legacy]:undefined)??hash.slice(1);
  const selected=target||'account-security';
  useEffect(()=>{
    if(!target||!security.value||(state as {oauthNotice?:unknown}|null)?.oauthNotice)return;
    const heading=document.getElementById(target);
    if(heading){heading.scrollIntoView({block:'start'});heading.focus({preventScroll:true});}
  },[target,security.loading,state]);
  return <div className="cs-core-page cs-account-page cs-management cs-connected-settings">
    <header className="cs-account-head"><span className="cs-account-avatar" aria-hidden="true"><AccountAvatar name={account.name} avatar={account.avatar}/></span>
      <div><h1>Settings</h1><p>{account.name} · Personal account</p></div><Link className="cs-button" to="/app/profile">Go to your profile</Link>
    </header>
    <div className="cs-account-grid">
      <label className="cs-settings-mobile">Settings section<select className="cs-core-select" value={selected} onChange={event=>navigate(settingsHref(event.currentTarget.value))}>
        {settingsLinks.map(group=><optgroup key={group.title} label={group.title}>
          {group.items.map(([id,title])=><option key={id} value={id}>{title}</option>)}
        </optgroup>)}
      </select></label>
      <nav className="cs-settings-nav cs-management-nav" aria-label="Account settings">{settingsLinks.map(group=><div key={group.title}><p>{group.title}</p>
        {group.items.map(([id,title,Icon])=><Link key={id} to={settingsHref(id)} aria-current={id===selected?'location':undefined}>
          <Icon size={15} aria-hidden="true"/>{title}</Link>)}</div>)}</nav>
      <div className="cs-account-content">
        <RequestState loading={security.loading} error={security.error}>{security.value&&<SecuritySettings state={security.value} email={account.email}
          reload={security.reload} phone={phone.value} phoneError={phone.error} area={target}
          password={<PasswordSettings state={security.value} reload={security.reload} email={account.email}/>}/>}</RequestState>
        <section className="cs-security-section" aria-labelledby="cs-settings-workspace"><h2 id="cs-settings-workspace">Workspace preferences</h2>
          <Ledger items={[{label:'Organizations',value:<Link to="/app/orgs">Manage memberships and workspaces</Link>}]}/>
        </section>
      </div>
    </div>
  </div>;
}
