import { localContributionReview, PAGES_CONNECTED } from './client';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  Activity, Building2, CircleDashed, CircleX, FileSearch, FileText, FolderGit2, GitCompare,
  GitPullRequest, House, KeyRound, LifeBuoy, ListChecks, LogOut, Plug, Settings, ShieldCheck, User, Users,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { initials } from '../app/screens/Account';
import { AccountControl, ActivityMenu, CommandPalette, WorkspacePicker, type ShellDestination } from '../app/workspace/ShellControls';
import { humanError, request, useAcademic, useRemote } from './client';
import { useWorkspaceResource } from './workspace-data';
import { findingLink, outcomeLabel, scanLink } from './evidence/Scans';
import { lookupRule } from '../../shared/rules';
import type { AcademicAccount, AcademicSession, Repository, Scan, Workspace } from '../../shared/types';
import './workspace-chrome.css';

type NavigationItem = {to:string;title:string;icon:typeof FolderGit2;name?:string};

const organizationLinks: NavigationItem[] = [
  {to:'/app/org',title:'Organization',name:'Organization and members',icon:Building2},
  {to:'/app/members',title:'Teams and people',icon:Users},
  {to:'/app/rules',title:'Security rules',icon:ListChecks},
  {to:'/app/integrations',title:'Integrations',icon:Plug},
  {to:'/app/settings',title:'Settings',icon:Settings},
];

function contributionLinks(){
  const out: NavigationItem[]=[
    {to:'/app/pre-push',title:'Pre-push review',icon:GitCompare},
  ];
  if(localContributionReview()){
    out.push(
      {to:'/app/pull-requests/compose',title:'Prepare pull request',icon:GitPullRequest},
      {to:'/app/issues/compose',title:'Issues',icon:FileText},
      {to:'/app/pull-requests/review',title:'Review pull request',icon:FileSearch},
    );
  }
  return out;
}

function roleLinks({role,kind}:Workspace): NavigationItem[]{
  if(role==='member')return [];
  return [
    {to:'/console/admin',title:kind==='personal'?'Personal workspace settings':'Organization administration',icon:ShieldCheck},
    ...(kind==='organization'&&role==='owner'?[{to:'/console/owner',title:'Organization ownership',icon:KeyRound}]:[]),
  ];
}

export function useWorkspaceChrome(workspaceId:string) {
  const repositories=useWorkspaceResource(PAGES_CONNECTED?'':workspaceId,'/repositories',{watch:true});
  const scans=useWorkspaceResource(PAGES_CONNECTED?'':workspaceId,'/scans',{watch:true,retain:true});
  const scanning=scans.value?.some(scan=>scan.state==='scanning')??false;
  useEffect(()=>{
    if(!scanning||scans.error)return;
    const timer=window.setTimeout(scans.reload,1600);
    return ()=>window.clearTimeout(timer);
  },[scanning,scans.value,scans.error,scans.reload]);
  return {repositories,scans};
}
type ChromeData=ReturnType<typeof useWorkspaceChrome>;

function scanActivityLabel(scan:Scan) {
  return scan.state==='completed'&&scan.filesChecked===0?'No supported files checked':outcomeLabel(scan);
}

function RepositoryLink({repository,last,pathname,close}:{
  repository:Repository;last:Scan|undefined;pathname:string;close?: (()=>void)|undefined;
}) {
  const to='/app/repositories/'+repository.id;
  const text=last?repository.name+' · '+scanActivityLabel(last):repository.name;
  const state=last?.state==='failed'||last?.state==='timed_out'?'failed':last?.outcome??'';
  const StateIcon=state==='findings'?FileSearch:state==='failed'?CircleX:CircleDashed;
  return <Link to={to} onClick={close} title={text} aria-label={text}
    aria-current={pathname===to||pathname.startsWith(to+'/')?'page':undefined}>
    <FolderGit2 size={17} aria-hidden="true" /><span>{repository.name}</span>
    {last&&<StateIcon className="cs-repo-state" size={13} data-outcome={state} aria-hidden="true" />}
  </Link>;
}

export function ConnectedNavigation({workspace,chrome,pathname,close}:{
  workspace:Workspace;chrome:ChromeData;pathname:string;close?: (()=>void)|undefined;
}) {
  const {repositories,scans}=chrome;
  const nav=({to,title,icon:Icon,name}: NavigationItem)=>
    <Link key={to} to={to} onClick={close} title={title} aria-label={name??title}
      aria-current={pathname===to?'page':undefined}><Icon size={17} aria-hidden="true" /><span>{title}</span></Link>;
  const {session}=useAcademic();
  const platform=useRemote<{role:string|null}>(session.security?.firebasePreview&&session.account?'/platform/access':'',false,session.account?.id);
  if(PAGES_CONNECTED)return <nav className="cs-side-group" aria-label="Personal workspace navigation">
    <p>Personal workspace</p>
    {nav({to:'/app/profile',title:'Profile',icon:User})}
    {nav({to:'/app/settings#account-security',title:'Account security',icon:KeyRound})}
    {nav({to:'/app/rules',title:'Security rules',icon:ListChecks})}
    {nav({to:'/app/help',title:'Workspace help',icon:LifeBuoy})}
    {nav({to:'/app/sample',title:'Explore browser sample',icon:Activity})}
  </nav>;
  const restricted=roleLinks(workspace);
  if(platform.value?.role)restricted.push({to:'/console/platform',title:'Platform administration',icon:KeyRound});
  return <>
    <nav className="cs-side-group" aria-label="Repository navigation"><p>Repositories</p>
      {repositories.value?.slice(0,6).map(repository=><RepositoryLink key={repository.id} repository={repository}
        last={scans.error?undefined:scans.value?.find(scan=>scan.repositoryId===repository.id)} pathname={pathname} close={close}/>)}
      {nav({to:'/app/repositories',title:'All repositories',icon:FolderGit2})}
      {repositories.loading&&<p className="cs-connected-nav-status" role="status">Loading repositories…</p>}
      {repositories.error&&<p className="cs-connected-nav-status">
        <button type="button" className="cs-button" onClick={repositories.reload}>Retry repositories</button>
      </p>}
      {!repositories.loading&&!repositories.error&&repositories.value?.length===0&&<p className="cs-connected-nav-status">No repository records</p>}
    </nav>
    <nav className="cs-side-group" aria-label="Contribution navigation"><p>Contributions</p>
      {contributionLinks().map(nav)}
    </nav>
    <nav className="cs-side-group" aria-label="Organization navigation"><p>Organization</p>
      {organizationLinks.map(nav)}
    </nav>
    {restricted.length>0&&<nav className="cs-side-group" aria-label="Administration navigation"><p>Administration</p>
      {restricted.map(nav)}
    </nav>}
    <p className="cs-side-note">Connected workspace · Semgrep</p>
  </>;
}

export function ConnectedWorkspacePicker({workspace}:{workspace:Workspace}) {
  const {session,choose}=useAcademic();
  const navigate=useNavigate();
  return <WorkspacePicker
    selected={{id:workspace.id,name:workspace.name,detail:'Connected · '+workspace.role}}
    choices={session.workspaces.map(item=>({id:item.id,name:item.name,detail:(item.kind==='personal'?'Personal':'Organization')+' · '+item.role}))}
    choose={id=>{choose(id);navigate('/app');}} />;
}

function AccountAvatar({account}:{account:AcademicAccount}) {
  const [failed,setFailed]=useState<string>();
  return account.avatar&&account.avatar!==failed
    ? <img className="cs-connected-avatar" src={account.avatar} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(account.avatar)} />
    : <>{initials(account.name)}</>;
}

export function ConnectedAccountControl({account}:{account:AcademicAccount}) {
  const {session,choose,replaceSession}=useAcademic();
  const navigate=useNavigate();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const personal=session.workspaces.find(item=>item.kind==='personal');
  async function signOut(){
    if(busy)return;
    setBusy(true);setError('');
    try{
      replaceSession(await request<AcademicSession>('/logout',{method:'POST'}));
      navigate('/signin',{replace:true});
    }catch(error){setError(humanError(error));}
    finally{setBusy(false);}
  }
  const links=[
    ['/app/profile','Profile',User],['/app/orgs','Your organizations',Building2],
    ['/app/settings','Settings',Settings],['/app/settings#account-security','Account security',KeyRound],
    ['/app/help','Workspace help',LifeBuoy],['/app/sample','Explore browser sample',Activity],
  ] as const;
  const icon=<AccountAvatar account={account}/>;
  let personalItem:ReactNode=null;
  if(personal)personalItem=<Menu.Item className="cs-menu-item" onSelect={()=>{choose(personal.id);navigate('/app');}}>
    <House size={15} aria-hidden="true"/>Personal workspace
  </Menu.Item>;
  return <>
    {error&&<span role="alert" className="cs-academic-account-error">{error}</span>}
    <AccountControl name={account.name} description={'@'+account.username} avatar={icon} avatarText={initials(account.name)}>
      {links.filter(([to])=>!PAGES_CONNECTED||!['/app/orgs','/app/settings'].includes(to)).map(([to,label,Icon])=><Menu.Item key={to} className="cs-menu-item" asChild>
        <Link to={to}><Icon size={15} aria-hidden="true"/>{label}</Link>
      </Menu.Item>)}
      {personalItem}
      <Menu.Separator className="cs-menu-separator" />
      <Menu.Item className="cs-menu-item" disabled={busy} onSelect={()=>void signOut()}>
        <LogOut size={15} aria-hidden="true"/>{busy?'Signing out…':'Sign out'}
      </Menu.Item>
    </AccountControl>
  </>;
}

export function ConnectedHeaderActions({workspace,chrome,pages}:{workspace:Workspace;chrome:ChromeData;pages:ShellDestination[]}) {
  const [open,setOpen]=useState(false);
  const findings=useWorkspaceResource(workspace.id,'/findings',{enabled:open&&!PAGES_CONNECTED});
  if(PAGES_CONNECTED)return <CommandPalette commands={[
    {to:'/app',title:'Overview',kind:'Page'},
    {to:'/app/profile',title:'Profile',kind:'Page'},
    {to:'/app/rules',title:'Security rules',kind:'Page'},
  ]}/>;
  const {repositories,scans}=chrome;
  const navigation=[
    ...pages,...[...organizationLinks, ...contributionLinks(), ...roleLinks(workspace)].map(link=>({
      to:link.to,title:link.name??link.title,kind:'Page',
    })),
    {to:'/app/new-scan',title:'New scan',kind:'Command'},
    {to:'/app/profile',title:'Profile',kind:'Page'},
    {to:'/app/orgs',title:'All organizations',kind:'Page'},
  ];
  const records=repositories.error?[]:repositories.value??[];
  const activity=scans.error?[]:scans.value??[];
  const commands:ShellDestination[]=[
    ...navigation,
    ...records.map(repository=>({to:'/app/repositories/'+repository.id,title:repository.name,kind:'Repository'})),
    ...(findings.value??[]).map(finding=>({to:findingLink(finding.scanId,finding.id),
      title:finding.ruleId+' · '+(lookupRule(finding.ruleId)?.name??finding.message),kind:'Finding',extra:finding.fileName})),
    ...activity.map(scan=>({to:scanLink(scan.id),title:scan.fileName,kind:'Scan',extra:scan.context?.repository??scan.id})),
  ];
  const retry=()=>{
    if(repositories.error)repositories.reload();
    if(scans.error)scans.reload();
    if(findings.error)findings.reload();
  };
  return <>
    <CommandPalette commands={commands} onVisibilityChange={setOpen} retry={retry}
      loading={repositories.loading||scans.loading||findings.loading} error={!!(repositories.error||scans.error||findings.error)}/>
    <ActivityMenu label="Recent scan activity" loading={scans.loading} error={scans.error} retry={scans.reload}
      items={activity.map(scan=>({to:scanLink(scan.id),title:scan.context?scan.context.repository+' · '+scan.fileName:scan.fileName,
        detail:scanActivityLabel(scan),time:scan.startedAt}))} />
  </>;
}
