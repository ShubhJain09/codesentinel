import { Bell, BookMarked, Building2, Download, EyeOff, Gauge, House, IdCard, Link2, Mail, MapPin, Monitor, Palette, ShieldCheck, Sparkles, Trash2, User } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { activeWorkspace, savePreference, selectWorkspace, updateDemo, useDemo, type DemoProfile } from '../demo/state';
import { checkUsername, demoCode, demoEmail, expire, normalizeUsername, renameDemoAccount, leaveSample, signOut, updateDemoIdentity, useAuth } from '../demo/auth';
import { DemoTable } from './Organizations';
import { Confirmation } from '../workspace/foundation';
import { useFixtureWorkspace } from '../workspace/fixture';
import './account-v21.css';

export function initials(name:string) {
  return name.trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0]).join('').toUpperCase();
}

export function ProfileAvatar({profile}: {profile: DemoProfile}) {
  const [failed,setFailed]=useState<string>();
  return profile.avatar && profile.avatar!==failed ? <img className="cs-profile-avatar-image" src={profile.avatar} alt="" onError={()=>setFailed(profile.avatar)} /> : <>{initials(profile.name)}</>;
}

export function Profile() {
  const state=useDemo();
  const {reports, findings}=useFixtureWorkspace();
  const [query,setQuery]=useSearchParams();
  const [view,setView]=useState<'you'|'member'|'public'>('you');
  const [draft,setDraft]=useState(state.profile);
  const [feedback,setFeedback]=useState('');
  const pendingAvatar=useRef<string|undefined>(undefined);
  function discardAvatar() {
    if (!pendingAvatar.current) return;
    URL.revokeObjectURL(pendingAvatar.current);
    pendingAvatar.current=undefined;
  }
  useEffect(()=>discardAvatar,[]);
  const editing=view==='you'&&query.get('edit')==='1';
  const profile=state.profile;
  const allowed=view==='you' || profile.visibility==='Public' || (view==='member' && profile.visibility==='Workspace');
  const activity = new Map<string,number>();
  const record = (at: string) => { const key=at.slice(0,10); activity.set(key,(activity.get(key)??0)+1); };
  if(view==='you') {
    reports.forEach(report=>record(report.scan.startedAt));
    const unique = new Map(findings.map(f=>[f.fingerprint,f]));
    unique.forEach(f=>f.review.history.forEach(event=>record(event.at)));
  }
  const now=Date.now();
  const last=new Date(now);
  const date=Date.UTC(last.getUTCFullYear(),last.getUTCMonth(),last.getUTCDate());
  const columnWidth=7;
  const monday=date-((last.getUTCDay()+6)%columnWidth)*86_400_000;
  const first=monday-(25*columnWidth)*86_400_000;
  const monthLabels=new Map<number,string>();
  const monthFormat=new Intl.DateTimeFormat('en',{month:'short',timeZone:'UTC'});
  const cells=Array.from({length:182},(_,i)=>{
    const time=first+i*86_400_000;
    if(i%7===0 && (i===0 || new Date(time).getUTCMonth()!==new Date(time-7*86_400_000).getUTCMonth())) monthLabels.set(i/7,monthFormat.format(time));
    return time>date?'':new Date(time).toISOString().slice(0,10);
  });
  const total=cells.reduce((sum,date)=>sum+(activity.get(date)??0),0);
  const change=<Key extends keyof DemoProfile>(key:Key,value:DemoProfile[Key])=>setDraft(d=>({...d,[key]:value}));
  return <div className="cs-core-page cs-account-page">
    <div className="cs-profile-preview"><span>Demo · preview this profile as</span><div className="cs-segment" role="group" aria-label="Profile audience">
      {([['you','You'],['member','Organization member'],['public','Public visitor']] as const).map(([value,label])=><button type="button" key={value} aria-pressed={view===value} onClick={()=>setView(value)}>{label}</button>)}</div></div>
    {!allowed ? <section className="cs-core-panel"><h1>Private profile</h1><p>The profile owner controls who can view their information.</p></section> : <div className="cs-profile-grid">
      <aside className="cs-profile-aside"><div className="cs-profile-avatar" data-edit={editing} data-initials={!(editing?draft:profile).avatar} aria-hidden="true"><ProfileAvatar profile={editing?draft:profile}/></div>
        {editing ? <form className="cs-account-form" onSubmit={event=>{
          event.preventDefault();
          const name=draft.name.trim();
          const username=normalizeUsername(draft.username);
          if(!name) {setFeedback('Enter a fictional display name.');return;}
          if(draft.website && !/^https?:\/\/[^\s]+$/i.test(draft.website)){setFeedback('Enter a website beginning with https:// or http://.');return;}
          if(username!==profile.username && (checkUsername(username)!=='available'||(state.signedIn&&!renameDemoAccount(username)))) {
            setFeedback('Choose an available username with 3–39 letters, numbers and single hyphens.');return;
          }
          if(state.signedIn) updateDemoIdentity({name});
          if(profile.avatar && profile.avatar!==draft.avatar) URL.revokeObjectURL(profile.avatar);
          pendingAvatar.current=undefined;
          updateDemo(s=>({...s,profile:{...draft,name,username},prefs:{...s.prefs,profileEdited:true},
            orgs:s.orgs.map(org=>({...org,members:org.members.map(member=>member.id==='local'?{...member,name}:member)}))}));
          setFeedback('');setQuery({});
        }}>
          <h1>Edit profile</h1><label>Display name<input value={draft.name} onChange={event=>change('name',event.currentTarget.value)} maxLength={48} required /></label>
          <label>Username<input value={draft.username} onChange={event=>change('username',event.currentTarget.value.toLowerCase())} pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={3} maxLength={39} required/></label>
          <label>Sample avatar image<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event=>{
            const image=event.currentTarget.files?.[0];
            if(!image)return;
            if(!['image/png','image/jpeg','image/webp'].includes(image.type)||image.size>350000) {setFeedback('Choose a fictional PNG, JPEG or WebP image under 350 KB.');return;}
            discardAvatar();
            pendingAvatar.current=URL.createObjectURL(image);
            change('avatar',pendingAvatar.current);setFeedback('');
          }}/></label>
          {draft.avatar && <button type="button" className="cs-button" onClick={()=>{discardAvatar();setDraft(({avatar:_avatar,...rest})=>rest);}}>Use initials</button>}
          <p className="ws-muted">Use a fictional image. The preview lasts until you reload.</p>
          <label>Professional role<input value={draft.role??''} maxLength={80} onChange={event=>change('role',event.currentTarget.value)}/></label>
          <label>Website<input type="url" value={draft.website??''} maxLength={120} placeholder="https://example.test" onChange={event=>change('website',event.currentTarget.value)}/></label>
          <label>Biography<textarea value={draft.bio} maxLength={200} onChange={event=>change('bio',event.currentTarget.value)} /></label>
          <label>Location<input value={draft.location} maxLength={48} onChange={event=>change('location',event.currentTarget.value)}/></label>
          <label>Visibility<select value={draft.visibility} onChange={event=>change('visibility',event.currentTarget.value as DemoProfile['visibility'])}><option>Private</option><option>Workspace</option><option>Public</option></select></label>
          {feedback && <p role="alert">{feedback}</p>}
          <div><button type="submit" className="cs-button cs-button-primary">Save profile</button> <Link className="cs-button" to="/app/profile" onClick={()=>{
            discardAvatar();
            setDraft(profile);setFeedback('');
          }}>Cancel</Link></div>
          <p className="ws-muted">Use fictional profile details. Birth dates and email addresses never appear on profiles.</p>
        </form> :
        <><h1>{profile.name}</h1><p><code>@{profile.username}</code></p>{profile.role&&<p>{profile.role}</p>}{profile.bio&&<p>{profile.bio}</p>}
          {view==='you' && <button type="button" className="cs-button" onClick={()=>{setDraft(profile);setQuery({edit:'1'});}}>Edit profile</button>}
          {profile.location && <p><MapPin size={14} aria-hidden="true" /> {profile.location}</p>}
          {profile.website && <p><Link2 size={14} aria-hidden="true"/> {profile.website}</p>}
          {view==='you' && <div className="cs-profile-organizations"><h2>Organizations</h2>{state.orgs.filter(org=>org.id!=='personal').map(org=>
            <Link to="/app/org" key={org.id} onClick={()=>selectWorkspace(org.id)}>{org.name}</Link>)}
            {state.orgs.every(org=>org.id==='personal')&&<p>No organization memberships.</p>}</div>}
          <p><EyeOff size={14} aria-hidden="true"/> {profile.visibility} profile</p></>}
      </aside>
      <div className="cs-profile-content">
        <section><h2>Pinned public projects</h2><div className="cs-profile-pins">
          {!state.signedIn?<><article className="cs-core-panel"><strong><BookMarked size={15} aria-hidden="true"/> auth-sdk <span className="cs-core-tag">Public demo</span></strong><p>Shared authentication client for browser and Node.</p><small>TypeScript</small></article>
          <article className="cs-core-panel"><strong><BookMarked size={15} aria-hidden="true"/> dotfiles <span className="cs-core-tag">Public demo</span></strong><p>Personal configuration.</p><small>Shell · Outside scanner scope</small></article></>:<p className="cs-core-message">No public projects pinned.</p>}
        </div></section>
        {(view==='you'||!state.prefs['hide-activity'])&&<section><div className="cs-profile-section-head"><h2>{view==='you'?`${total} recorded activities`:'Public contributions'}</h2><small>Scans run and review decisions</small></div>
          <div className="cs-core-panel cs-activity-wrap" tabIndex={0} role="region" aria-label="Contribution heatmap">
            <div className="cs-heat-layout"><div className="cs-heat-months">{[...monthLabels].map(([column,month])=>
              <span key={column} style={{gridColumn:column+1}}>{month}</span>)}</div>
              <div className="cs-heat-labels"><span>Mon</span><span>Wed</span><span>Fri</span></div>
              <div className="cs-heat-map">{cells.map((date,index)=>{const count=activity.get(date)??0;return <span key={index}
                title={date?`${date} · ${count} recorded activities`:undefined} data-level={Math.min(count,4)} data-future={!date}/>;})}</div>
            </div>
          </div><small className="ws-muted">Last 26 weeks · {total?'Brighter shades indicate more activity.':'No activities are visible for this audience and date range.'}</small>
        </section>}
        <section><h2>Selected security contributions</h2><p>{view==='you'?(reports.length?`Recorded activity in ${activeWorkspace(state).name}.`:'No security activity has been recorded.'): 'Private security work is hidden from this audience.'}</p>
          {view==='you' && reports.slice(0,3).map(report=><div className="cs-change-row" key={report.scan.id}>
            <ShieldCheck size={15} aria-hidden="true"/><span>Ran a scan on {report.pr.repo} #{report.pr.number}</span><small>{report.scan.startedAt.slice(0,10)}</small>
          </div>)}
        </section>
      </div>
    </div>}
  </div>;
}

const settingsGroups = [
  ['Account',[['profile','Public profile',User],['account','Account',IdCard],['emails','Emails',Mail],['security','Password and authentication',ShieldCheck],['sessions','Sessions',Monitor],['connections','Connected accounts',Link2]]],
  ['Preferences',[['appearance','Appearance',Palette],['notifications','Notifications',Bell],['ai','AI preferences',Sparkles]]],
  ['Workspaces',[['orgs','Organizations',Building2],['workspace','Personal workspace',House],['usage','Usage',Gauge]]],
  ['Privacy and data',[['privacy','Privacy',EyeOff],['export','Export data',Download],['delete','Delete account',Trash2]]],
] as const;

function Preference({ id, label, note }: {id:string;label:string;note?:string}) {
  const checked=Boolean(useDemo().prefs[id]??(id==='retain-conversations'));
  return <label className="cs-pref-toggle"><span><strong>{label}</strong>{note&&<small>{note}</small>}</span>
    <input type="checkbox" role="switch" checked={checked} onChange={event=>savePreference(id,event.currentTarget.checked)}/>
  </label>;
}

export function AccountSettings() {
  const [query]=useSearchParams();
  const {hash}=useLocation();
  const state=useDemo();
  const source=useFixtureWorkspace();
  const section=settingsGroups.flatMap(([,links])=>[...links]).find(([id])=>id===(query.get('section')??hash.replace('#settings-','')))?.[0] ?? 'profile';
  const profile=state.profile;
  const heading=settingsGroups.flatMap(([,links])=>[...links]).find(([id])=>id===section)?.[1];
  const [notice,setNotice]=useState('');
  const auth=useAuth();
  const navigate=useNavigate();
  const [confirm,setConfirm]=useState<'end'|'expire'|'delete'|'disconnect'|null>(null);
  const [enableCode,setEnableCode]=useState(false);
  const [code,setCode]=useState('');
  const [address,setAddress]=useState('');
  const [problem,setProblem]=useState('');
  const primary=state.signedIn && auth.account?.provider==='email'
    ? auth.account.id.replace(/^email-/,'')+'@example.test'
    : !state.signedIn?'mira@example.test':'';
  const samples=String(state.prefs.demoAddresses??'').split(',').filter(Boolean);
  const emails=[...new Set([primary,...samples].filter(Boolean))];
  const defaultAddress=String(state.prefs.demoPrimary??primary);
  const factor=state.signedIn ? Boolean(auth.account?.twoFactor) : Boolean(state.prefs.demoTwoFactor);
  const connected=state.signedIn ? auth.account?.provider ?? 'email' : 'email';
  const setFactor=(value:boolean)=>{
    if(state.signedIn) updateDemoIdentity({twoFactor:value});
    else savePreference('demoTwoFactor',value);
    setEnableCode(false);setCode('');setProblem('');
    setNotice(value?'Two-factor verification enabled for this demo account.':'Two-factor verification disabled.');
  };
  useEffect(()=>{setNotice('');setProblem('');setEnableCode(false);setCode('');},[section]);
  const finishConfirmation=()=>{
    if(confirm==='delete') {setNotice('Account deletion preview completed. No account data was removed.');setConfirm(null);return;}
    if(confirm==='disconnect') {savePreference('demoProviderLink','');setNotice('Provider link preview disconnected.');setConfirm(null);return;}
    if(!state.signedIn) {leaveSample();navigate('/app/enter',{replace:true});return;}
    if(confirm==='expire') {expire();navigate('/auth/expired',{replace:true});}
    else {signOut();navigate('/signin',{replace:true});}
  };
  const exportProfile=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify({profile,prefs:state.prefs},null,2)],{type:'application/json'}));
    const a=document.createElement('a'); a.href=url; a.download='codesentinel-demo-profile.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return <div className="cs-core-page cs-account-page"><header className="cs-account-head">
    <span className="cs-account-avatar" aria-hidden="true"><ProfileAvatar profile={profile}/></span><div><h1>{profile.name} <small>· Settings</small></h1><p>Your personal account. Organization settings live in the organization.</p></div>
    <Link className="cs-button" to="/app/profile">Go to your profile</Link></header>
    <div className="cs-account-grid"><label className="cs-settings-mobile">
      Settings section<select className="cs-core-select" value={section} onChange={event=>navigate(`?section=${event.currentTarget.value}`)}>
        {settingsGroups.map(([group,links])=><optgroup key={group} label={group}>{links.map(([id,label])=><option key={id} value={id}>{label}</option>)}</optgroup>)}
      </select></label><nav className="cs-settings-nav" aria-label="Account settings">{settingsGroups.map(([group,links])=><div key={group}>
      <p>{group}</p>{links.map(([id,label,Icon])=><Link key={id} to={`?section=${id}`} aria-current={section===id?'page':undefined}><Icon size={15} aria-hidden="true"/>{label}</Link>)}
    </div>)}</nav>
    <section className="cs-account-content" id={`settings-${section}`} key={section} aria-label={heading}><h2>{heading}</h2>
      {section==='profile' && <><p>What people see on your developer profile. Edit it from the profile page.</p><dl className="cs-account-ledger">
        {[['Display name',profile.name],['Username','@'+profile.username],['Professional role',profile.role||'—'],['Biography',profile.bio||'—'],['Website',profile.website||'—'],['Location',profile.location||'—'],['Visibility',profile.visibility]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <Link className="cs-button" to="/app/profile?edit=1">Edit on your profile page</Link></>}
      {section==='account' && <><p>Your CodeSentinel identity and profile address.</p><dl className="cs-account-ledger">
        <div><dt>Profile address</dt><dd><code>codesentinel.dev/{profile.username}</code></dd></div>
        <div><dt>Sign-in method</dt><dd>{state.signedIn?({email:'Email',google:'Google',github:'GitHub'})[connected]:'Sample workspace access'}</dd></div>
        <div><dt>Account setup</dt><dd>{state.signedIn?'Complete':'Independent sample profile'}</dd></div></dl>
        <Link className="cs-button" to="/app/profile?edit=1">Change username</Link></>}
      {section==='emails' && <><p>Only fictional @example.test addresses can be saved. Addresses are private.</p>
        <DemoTable label="Demonstration addresses" heads={['Email address','Status','Action']} rows={emails.map(email=>[
          <code>{email}</code>, email===defaultAddress?'Primary · Verified sample':email===primary?'Verified sample':state.prefs['verified:'+email]?'Verified sample':'Unverified',
          <div className="cs-core-toolbar">{email!==primary && <>
            {!state.prefs['verified:'+email] ? <button type="button" className="cs-button" onClick={()=>{savePreference('verified:'+email,true);setNotice('Demonstration address verified.');}}>Preview verification</button>
              : email!==defaultAddress && <button type="button" className="cs-button" onClick={()=>savePreference('demoPrimary',email)}>Make primary</button>}
            <button type="button" className="cs-button" onClick={()=>{savePreference('demoAddresses',samples.filter(value=>value!==email).join(','));if(email===defaultAddress)savePreference('demoPrimary',primary);}}>Remove</button></>}
            {email===primary&&email!==defaultAddress&&<button type="button" className="cs-button" onClick={()=>savePreference('demoPrimary',primary)}>Make primary</button>}</div>,
        ])}/>
        <form className="cs-account-form cs-settings-form" onSubmit={event=>{
          event.preventDefault();const candidate=address.trim().toLowerCase();
          if(!demoEmail(candidate)||emails.includes(candidate)){setProblem('Choose an unused fictional address ending in @example.test.');return;}
          savePreference('demoAddresses',[...samples,candidate].join(','));setAddress('');setProblem('');setNotice('Demonstration address added.');
        }}><label>Add an email address<input type="email" value={address} onChange={event=>setAddress(event.currentTarget.value)} required maxLength={60}/></label>
          <div><button type="submit" className="cs-button">Add email address</button></div></form></>}
      {section==='security' && <><p>Manage password and two-factor demonstration settings.</p>
        <div className="cs-settings-row"><div><h3>Password</h3><p>Open the password reset interface.</p></div><Link className="cs-button" to="/auth/forgot">Reset password</Link></div>
        <div className="cs-settings-row"><div><h3>Two-factor authentication</h3><p>{factor?'Enabled for the local demonstration.':'Add a verification challenge at sign-in.'}</p></div>
          <button className="cs-button" type="button" onClick={()=>factor?setFactor(false):setEnableCode(true)}>{factor?'Disable two-factor':'Enable two-factor'}</button></div>
        {enableCode && <form className="cs-core-panel cs-account-form cs-settings-form" onSubmit={event=>{
          event.preventDefault();if(code===demoCode)setFactor(true);else setProblem('That demonstration code did not match.');
        }}><p>Use the demonstration code <code>{demoCode}</code>. Production will provide an authenticator setup key.</p>
          <label>Six-digit verification code<input value={code} onChange={event=>setCode(event.currentTarget.value)} inputMode="numeric" pattern="[0-9]{6}" required maxLength={6}/></label>
          <div><button type="submit" className="cs-button cs-button-primary">Verify and enable</button> <button type="button" className="cs-button" onClick={()=>{setEnableCode(false);setProblem('');}}>Cancel</button></div></form>}
        {factor&&<details className="cs-settings-form"><summary>Recovery codes</summary><p>Use <code>DEMO-ONLY</code> to preview account recovery. This code has no access to a real account.</p></details>}</>}
      {section==='sessions' && <><p>Inspect and end access in this browser tab.</p>
        <div className="cs-settings-row"><div><h3><Monitor size={16} aria-hidden="true"/> This browser</h3><p>{state.signedIn?'Demonstration session active':'Sample workspace access'}</p></div>
          <button type="button" className="cs-button" onClick={()=>setConfirm('end')}>End demo session</button></div>
        {state.signedIn&&<button className="cs-button cs-settings-form" type="button" onClick={()=>setConfirm('expire')}>Preview session expiration</button>}</>}
      {section==='connections' && <><p>Connected sign-in accounts and repository permissions are managed separately.</p>
        {([['github','GitHub'],['google','Google']] as const).map(([id,label])=><div key={id} className="cs-settings-row"><div><h3>{label}</h3><p>{connected===id?'Current demonstration sign-in':state.prefs.demoProviderLink===id?'Linked in this preview':'No linked identity'}</p></div>
          {connected===id?<span className="cs-core-tag">Sign-in method</span>:state.prefs.demoProviderLink===id
            ? <button type="button" className="cs-button" onClick={()=>setConfirm('disconnect')}>Disconnect preview</button>
            : <button type="button" className="cs-button" onClick={()=>{savePreference('demoProviderLink',id);setNotice('Provider link preview saved.');}}>Link preview</button>}</div>)}
        <p className="cs-settings-form">Manage the GitHub App in <Link to="/app/integrations">Integrations</Link>.</p></>}
      {section==='appearance' && <><p>Choose how CodeSentinel looks in this workspace.</p><div className="cs-theme-cards" aria-label="Theme">
        {[['Dark','Active workspace theme'],['Light','Unavailable · preview'],['System','Unavailable · preview']].map(([label,note])=><div key={label} data-theme={label}><input type="radio" className="visually-hidden" aria-label={label} checked={label==='Dark'} readOnly disabled/><i aria-hidden="true"/><strong>{label}</strong><small>{note}</small></div>)}</div>
        <Preference id="reduce-workspace-motion" label="Reduce motion" note="Turn off nonessential transitions in the workspace."/>
        <Preference id="code-ligatures" label="Font ligatures in code" note="Enable supported joined glyphs in technical code regions."/></>}
      {section==='notifications' && <><p>Choose where to see each event. Email delivery is simulated.</p>
        <table className="cs-notification-settings"><thead><tr><th scope="col">Event</th><th scope="col">In app</th><th scope="col">Email</th></tr></thead>
        <tbody>{['Scan completed','Scan failed','Finding assigned','Review decision updated','Organization invitations','Studio verification'].map(label=><tr key={label}><th scope="row">{label}</th>
          <td><input type="checkbox" role="switch" aria-label={label} checked={Boolean(state.prefs[label])} onChange={event=>savePreference(label,event.currentTarget.checked)}/></td>
          <td><input type="checkbox" aria-label={label+' by email'} checked={Boolean(state.prefs['email:'+label])} onChange={event=>savePreference('email:'+label,event.currentTarget.checked)}/></td></tr>)}</tbody></table></>}
      {section==='ai' && <><p>Choose local preferences for Code Detective.</p>
        {[['detective-mode','Default mode',['Ask','Investigate','Build']],['detective-model','Intelligence',['Balanced','Fast','Thorough']]] .map(([id,label,options])=>
          <label key={String(id)} className="cs-settings-row"><strong>{label}</strong><select className="cs-core-select" value={String(state.prefs[String(id)]??(options as string[])[0])}
            onChange={event=>savePreference(String(id),event.currentTarget.value)}>{(options as string[]).map(value=><option key={value}>{value}</option>)}</select></label>)}
        <Preference id="retain-conversations" label="Keep conversations in this browser" note="Turn off to remove previously saved local conversations."/>
        <Preference id="include-source" label="Attach the open finding automatically"/>
        <Preference id="personal-read" label="Offer personal repository context" note="This records a preference for future connected services."/></>}
      {section==='orgs' && <><p>Manage memberships and accept invitations.</p><ul className="cs-core-rows">{state.orgs.filter(o=>o.id!=='personal').map(org=><li key={org.id} className="cs-change-row">
        <strong>{org.name}</strong><Link to="/app/org" className="cs-button" onClick={()=>selectWorkspace(org.id)}>Open</Link></li>)}</ul>
        {state.orgs.every(org=>org.id==='personal')&&<p>No organization memberships.</p>}<h3>Pending invitations</h3><p>No pending invitations for this account.</p>
        <Link className="cs-button" to="/app/orgs">Create or join an organization</Link></>}
      {section==='workspace' && <><p>Manage where CodeSentinel opens after sign-in.</p>
        <label className="cs-settings-row"><strong>Default workspace after sign-in</strong><select className="cs-core-select" value={String(state.prefs.defaultWorkspace??'personal')} onChange={event=>savePreference('defaultWorkspace',event.currentTarget.value)}>
          {state.orgs.map(org=><option key={org.id} value={org.id}>{org.name}</option>)}</select></label>
        <Preference id="pre-pr-scan" label="Scan branches before pull requests" note="Automatic scans need connected repositories."/>
        <Preference id="personal-detective" label="Code Detective in this workspace" note="Saves a preference for the connected workspace service."/></>}
      {section==='usage' && <><p>Measured from browser-local records. No billing or live quotas are attached.</p><dl className="cs-account-ledger">
        <div><dt>Recorded scans</dt><dd>{source.reports.length}</dd></div><div><dt>Findings</dt><dd>{source.findings.length}</dd></div>
        <div><dt>Repositories</dt><dd>{source.repositories.length}</dd></div><div><dt>Organizations</dt><dd>{state.orgs.filter(org=>org.id!=='personal').length}</dd></div></dl></>}
      {section==='privacy' && <><p>Adjust who can view the public parts of your profile.</p>
        <label className="cs-settings-row"><strong>Profile visibility</strong><select className="cs-core-select" value={profile.visibility} onChange={event=>{
          const visibility=event.currentTarget.value as DemoProfile['visibility'];updateDemo(s=>({...s,profile:{...s.profile,visibility}}));
        }}><option>Private</option><option>Workspace</option><option>Public</option></select></label>
        <Preference id="hide-activity" label="Hide my activity graph from visitors"/>
        <Preference id="admin-usage-preview" label="Allow organization admins to see my Detective usage totals" note="Conversation content remains private."/>
        <p className="cs-settings-form"><Link to="/privacy">Privacy Policy</Link> · <Link to="/ai-usage">AI Usage Policy</Link></p></>}
      {section==='export' && <><p>Download the local profile and account preferences.</p><button type="button" className="cs-button" onClick={exportProfile}>Export profile data</button></>}
      {section==='delete' && <><p>Preview the account deletion confirmation. Production deletion requires the account service.</p>
        <button type="button" className="cs-button cs-danger-button" onClick={()=>setConfirm('delete')}>Delete account</button>
        <p className="cs-settings-form"><Link to="/contact">Request help with your account</Link></p></>}
      {problem&&<p className="cs-settings-form" role="alert">{problem}</p>}
      {notice&&<p className="cs-settings-form" role="status">{notice}</p>}
      {confirm && <Confirmation title={confirm==='delete'?'Delete account':confirm==='expire'?'Expire this demo session':confirm==='disconnect'?'Disconnect sign-in preview':'End this session'}
        description={confirm==='delete'?'This demonstration displays the confirmation step. Production account deletion will require reauthentication.'
          :confirm==='disconnect'?'This will remove the local provider link preview. Your sign-in method remains available.'
          :'You will need to sign in again to open your workspace. Your local demonstration profile will remain available.'}
        confirmLabel={confirm==='delete'?'Confirm deletion preview':'Confirm'} onConfirm={finishConfirmation} onCancel={()=>setConfirm(null)}/>}
    </section></div>
  </div>;
}
