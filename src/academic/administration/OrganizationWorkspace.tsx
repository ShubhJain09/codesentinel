import { Building2, ClipboardList, KeyRound, LayoutList, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { EmptyState, SearchField } from '../../app/workspace/ui';
import { Feedback, WorkspaceIdentity } from '../account/AccountWorkspace';
import { academicPath, humanError, request, useAcademic, useRemote } from '../client';
import { RequestState } from '../Frame';
import { ManagedAccounts } from './ManagedAccounts';
import { ManagementTable } from '../ManagementTable';
import { useWorkspaceResource } from '../workspace-data';
import type { AcademicSession, AuditRecord, Member, Role } from '../../../shared/types';

const roles:Role[]=['owner','admin','member'];
const memberState=(member:Member)=>member.disabled?'Disabled':member.mustChange?'Password change required':'Active';

export function Organizations({workspaceId}: {workspaceId:string}) {
  const {session,replaceSession,choose}=useAcademic();
  const workspace=session.workspaces.find(item=>item.id===workspaceId);
  const {pathname}=useLocation();
  const navigate=useNavigate();
  const list=useWorkspaceResource(workspaceId,'/members',{retain:true});
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [search,setSearch]=useState('');
  const directory=pathname==='/app/orgs';
  const organization=workspace?.kind==='organization';
  const owner=organization&&workspace.role==='owner';
  const allowInvite=organization&&workspace.role!=='member';
  const shown=list.value?.filter(member=>(member.name+' '+member.username+' '+member.role).toLowerCase().includes(search.trim().toLowerCase()))??[];
  async function mutate(event:FormEvent<HTMLFormElement>, kind:'new'|'member'|'role', memberId?:string) {
    event.preventDefault();
    if(busy)return;
    const form=event.currentTarget;
    const data=Object.fromEntries(new FormData(form));
    setError('');setMessage('');setBusy(true);
    try {
      if (kind==='new') {
        const result=await request<AcademicSession & {workspace:{id:string}}>('/workspaces',{method:'POST',data});
        replaceSession(result);choose(result.workspace.id);navigate('/app/org');
      } else {
        await request(academicPath(workspaceId,kind==='role'?'/members/'+memberId:'/members'),{method:kind==='role'?'PATCH':'POST',data});
        list.reload();
        if(kind==='role')replaceSession(await request<AcademicSession>('/session'));
        else form.reset();
        setMessage(kind==='role'?'Member role saved.':'Member added.');
      }
    } catch (problem) {setError(humanError(problem));}
    finally{setBusy(false);}
  }
  const create=!session.account?.managed&&<form className="cs-core-panel cs-account-form cs-management-form" onSubmit={event=>void mutate(event,'new')}>
    <h2>Create an organization</h2><p>Use a separate workspace for shared repositories and members.</p>
    <label>Organization name<input name="name" required maxLength={70}/></label>
    <div><button className="cs-button cs-button-primary" type="submit" disabled={busy}>Create organization</button></div>
  </form>;
  return <div className="cs-core-page cs-account-page cs-management cs-org-page">
    <header className="cs-account-head">
      <span className="cs-account-avatar" aria-hidden="true"><Building2 size={20}/></span>
      <div><h1>{directory?'Organizations':'Organizations and members'}</h1>
        <p>{directory?'Workspaces you can access.':workspace?.name+' · '+(organization?'Organization workspace':'Personal workspace')+' · '+workspace?.role}</p></div>
      <Link className="cs-button" to={directory?'/app/org':'/app/orgs'}>{directory?'Open current workspace':'All organizations'}</Link>
    </header>
    <nav className="cs-subnav cs-org-nav" aria-label="Organization sections">
      <Link to="/app/orgs" aria-current={directory?'page':undefined}>Workspaces</Link>
      <Link to="/app/org" aria-current={!directory?'page':undefined}>People</Link>
      {!directory&&owner&&<Link to="/console/owner?section=accounts">Managed accounts</Link>}
    </nav>
    <Feedback message={message} error={error}/>
    {directory?<div className="cs-org-grid cs-org-directory">
      <section aria-labelledby="cs-org-directory"><h2 id="cs-org-directory">Your workspaces</h2>
        <ul className="cs-core-rows cs-management-rows">{session.workspaces.map(item=><li className="cs-core-row" key={item.id}>
          <WorkspaceIdentity kind={item.kind} name={item.name}/>
          <div className="cs-management-actions"><span className="cs-core-tag">{item.role}{workspaceId===item.id?' · Current':''}</span>
            <Link className="cs-button" to="/app/org" onClick={()=>choose(item.id)} aria-label={'Open '+item.name}>{workspaceId===item.id?'Open':'Switch'}</Link></div>
        </li>)}</ul>
      </section>
      <aside className="cs-org-aside">{create}</aside>
    </div>:<div className="cs-org-grid">
      <section className="cs-accounts-pane" aria-labelledby="cs-org-people">
        <div className="cs-management-section-head"><h2 id="cs-org-people">Members</h2>
          <SearchField label="Search workspace members" placeholder="Search members…" value={search} onChange={setSearch}/></div>
        <RequestState loading={list.loading} error={list.error}>{!shown.length?
          <EmptyState compact title={search.trim()?'No members match this search.':'No members in this workspace.'}/>:
          <ManagementTable label="Workspace members" heads={['Member','Status','Role']} rows={shown.map(member=>({
            id:member.id,cells:[
              <><strong>{member.name}</strong><small>@{member.username}{member.managed?' · Managed':''}</small></>,
              <span className="cs-core-tag">{memberState(member)}</span>,
              owner?<form className="cs-managed-role" onSubmit={event=>void mutate(event,'role',member.id)} key={member.role}>
                <select aria-label={'Role for '+member.username} className="cs-core-select" name="role" defaultValue={member.role}>
                  {roles.map(role=><option key={role} value={role}>{role[0]!.toUpperCase()+role.slice(1)}</option>)}</select>
                <button type="submit" className="cs-button" disabled={busy}>Save role</button>
              </form>:<span className="cs-core-tag">{member.role}</span>,
            ],
          }))}/>}</RequestState>
        {owner&&<ManagedAccounts workspaceId={workspaceId} members={list.value??[]} reload={list.reload}/>}
      </section>
      <aside className="cs-org-aside">
        <section><h2>Workspace access</h2>
          <p>{organization?
            (session.security?.firebaseLive?'Organization owners can change roles. Owners and admins can add existing CodeSentinel accounts.':
            'Organization owners can change roles and manage organization-issued accounts. Owners and admins can add existing CodeSentinel accounts.'):
            'Only your account belongs to this personal workspace. Create an organization to collaborate.'}</p>
        </section>
        {allowInvite&&<form className="cs-core-panel cs-account-form cs-management-form" onSubmit={event=>void mutate(event,'member')}>
          <h2>Add an existing account</h2><label>Add existing account by username<input name="username" required maxLength={39}/></label>
          <div><button className="cs-button" type="submit" disabled={busy}>Add member</button></div>
        </form>}
        {create}
      </aside>
    </div>}
  </div>;
}

type AdminSummary={role:Role;scanner:string;members:number;repositories:number;scans:number;failed:number};
const adminSections=[
  {id:'overview',title:'Workspace summary',icon:LayoutList},
  {id:'activity',title:'Privileged changes',icon:ClipboardList},
] as const;

export function Administration({workspaceId,owner}: {workspaceId:string;owner:boolean}) {
  const {session}=useAcademic();
  const workspace=session.workspaces.find(item=>item.id===workspaceId);
  const role=workspace?.role;
  const access=role==='owner'||(!owner&&role==='admin');
  const managed=access&&owner&&workspace?.kind==='organization'&&!session.security?.firebaseLive;
  const record=useRemote<AdminSummary>(access?academicPath(workspaceId,'/admin'):'',false,session.account?.id);
  const audit=useRemote<AuditRecord[]>(access?academicPath(workspaceId,'/audit'):'',false,session.account?.id);
  const members=useWorkspaceResource(workspaceId,'/members',{enabled:managed,retain:true});
  const [query]=useSearchParams();
  const selected=query.get('section');
  const section=selected==='activity'||(managed&&selected==='accounts')?selected:'overview';
  const destinations=managed?[...adminSections,{id:'accounts',title:'Managed accounts',icon:KeyRound}]:adminSections;
  const heading=owner?'Organization ownership':workspace?.kind==='personal'?'Personal workspace settings':'Organization administration';
  return <div className="cs-core-page cs-account-page cs-management cs-platform" data-console={owner?'owner':'admin'}>
    <header className={'cs-account-head'+(owner?' cs-owner-scope':'')}>
      <span className="cs-account-avatar" aria-hidden="true">{owner?<KeyRound size={20}/>:<ShieldCheck size={21}/>}</span>
      <div><h1>{heading}</h1><p>{workspace?.name} · {workspace?.kind==='organization'?'Organization workspace':'Personal workspace'}</p></div>
      {access&&<span className="cs-core-tag cs-scope-tag">{owner?'Owner only':role==='owner'?'Owner access':'Admin access'}</span>}
    </header>
    {!access?<p className="cs-core-message" role="alert">Your workspace role does not have access to this console.</p>:<>
      <div className="cs-account-grid">
        <nav className="cs-management-nav" aria-label={heading+' sections'}><div>
          {destinations.map(({id,title,icon:Icon})=><Link key={id} to={id==='overview'?'?':'?section='+id} aria-current={id===section?'page':undefined}>
            <Icon size={15} aria-hidden="true"/>{title}</Link>)}</div></nav>
        <div className="cs-account-content">
          {section==='overview'&&<>
            <h2>{owner?'Workspace ownership':'Workspace operations'}</h2>
            <p>{owner?
              'Owners can manage this workspace’s membership and view its audit records. This console is scoped to the selected workspace.':
              'Operational counts and recorded privileged changes for this workspace.'}</p>
            <RequestState loading={record.loading} error={record.error}>{record.value&&<>
              {owner?<dl className="cs-account-ledger cs-owner-ledger">
                <div><dt>Scope</dt><dd>{workspace?.name}</dd></div>
                <div><dt>Current workspace role</dt><dd>{record.value.role}</dd></div>
                <div><dt>Members</dt><dd>{record.value.members}</dd></div>
              </dl>:<>
                <dl className="cs-control-band">
                  {[['Members',record.value.members],['Visible repositories',record.value.repositories],['Scans',record.value.scans],['Failed scans',record.value.failed]].map(([label,value])=>
                    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                </dl>
                <dl className="cs-account-ledger">
                  <div><dt>Semgrep availability</dt><dd>{record.value.scanner==='unavailable'?'Unavailable':record.value.scanner}</dd></div>
                  <div><dt>Current workspace role</dt><dd>{record.value.role}</dd></div>
                </dl>
              </>}
            </>}</RequestState>
            <div className="cs-management-actions">{workspace?.kind==='organization'&&<Link className="cs-button" to="/app/org">Manage organization and members</Link>}
              {managed&&<Link className="cs-button" to="?section=accounts">Managed accounts</Link>}
              {role==='owner'&&workspace?.kind==='organization'&&<Link className="cs-management-link" to={owner?'/console/admin':'/console/owner'}>{owner?'Organization administration':'Organization ownership'}</Link>}</div>
          </>}
          {section==='accounts'&&<RequestState loading={members.loading} error={members.error}>
            <ManagedAccounts workspaceId={workspaceId} members={members.value??[]} reload={()=>{members.reload();audit.reload();}}/>
          </RequestState>}
          {(section==='activity'||section==='overview')&&<section className="cs-security-section" aria-labelledby="cs-privileged-events">
            <h3 id="cs-privileged-events">Privileged changes</h3>
            <p>Recorded member, role and managed-account changes in this workspace.</p>
            <RequestState loading={audit.loading} error={audit.error}>{audit.value?.length?
              <ManagementTable label="Privileged changes" heads={['Action','Actor','Subject','Recorded']} rows={audit.value.map(event=>({
                id:event.id,cells:[<code>{event.action}</code>,'@'+event.actor,'@'+event.subject,
                  <time dateTime={event.at}>{new Date(event.at).toLocaleString()}</time>],
              }))}/>:<EmptyState compact title="No privileged changes recorded."/>}</RequestState>
          </section>}
        </div>
      </div>
    </>}
  </div>;
}
