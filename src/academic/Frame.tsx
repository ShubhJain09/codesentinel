import { localContributionReview } from './client';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Building2, ChevronsUpDown, FileText, FolderGit2, GitCompare, GitPullRequest, KeyRound, LogOut, Plug, ScanLine, Settings, Shield, ShieldCheck, User } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useState, type ReactNode } from 'react';
import { IconButton, WorkspaceMenu, Ledger } from '../app/workspace/foundation';
import { academicPath, humanError, request, useAcademic, useRemote } from './client';
import type { AcademicSession, Repository } from '../../shared/types';
import './academic.css';

export function Page({title, summary, actions, children}: {title:string;summary?:string;actions?:ReactNode;children?:ReactNode}) {
  return <div className="cs-core-page cs-academic">
    <div className="cs-core-heading"><div><h1>{title}</h1>{summary&&<p>{summary}</p>}</div>{actions}</div>
    {children}
  </div>;
}

export function RequestState({loading,error,children}: {loading:boolean;error:string;children:ReactNode}) {
  if (loading) return <p className="cs-core-message" role="status">Loading connected workspace…</p>;
  if (error) return <p className="cs-core-message" role="alert">{error}</p>;
  return <>{children}</>;
}

export function Details({items}: {items: {label:string;value:ReactNode}[]}) { return <Ledger items={items}/>; }
export const Action = ({to, children}: {to:string;children:ReactNode}) => <Link className="cs-button" to={to}>{children}</Link>;

export function ConnectedSwitcher() {
  const {session,workspaceId,choose}=useAcademic();
  const navigate=useNavigate();
  const current=session.workspaces.find(workspace => workspace.id===workspaceId);
  return <WorkspaceMenu align="start" label="Switch workspace" className="cs-workspace-menu"
    trigger={<button type="button" className="cs-workspace-switch" aria-label="Switch workspace">
      <span className="cs-workspace-tile" aria-hidden="true">{current?.name[0] ?? 'C'}</span>
      <span className="cs-workspace-name"><strong>{current?.name}</strong><small>Connected · {current?.role}</small></span>
      <ChevronsUpDown size={14} aria-hidden="true"/>
    </button>}>
    <Menu.Label className="cs-menu-label">Switch workspace</Menu.Label>
    <Menu.RadioGroup value={workspaceId} onValueChange={id=>{choose(id);navigate('/app');}}>
      {session.workspaces.map(workspace=><Menu.RadioItem className="cs-menu-item" key={workspace.id} value={workspace.id}>
        {workspace.name} · {workspace.role}
      </Menu.RadioItem>)}
    </Menu.RadioGroup>
    <Menu.Item className="cs-menu-item" asChild><Link to="/app/orgs">Manage organizations</Link></Menu.Item>
  </WorkspaceMenu>;
}

export function ConnectedSidebar({close}: {close?: (()=>void) | undefined}) {
  const {workspaceId,session}=useAcademic();
  const repos=useRemote<Repository[]>(academicPath(workspaceId,'/repositories'));
  const workspace=session.workspaces.find(item=>item.id===workspaceId);
  const admin=workspace?.role==='admin'||workspace?.role==='owner';
  const {pathname}=useLocation();
  const nav=(to:string,label:string,Icon:typeof FolderGit2)=>(
    <Link key={to} to={to} onClick={close} aria-label={label} title={label} aria-current={pathname===to?'page':undefined}>
      <Icon size={16} aria-hidden="true"/><span>{label}</span>
    </Link>
  );
  return <>
    <nav className="cs-side-group" aria-label="Repository navigation"><p>Repositories</p>
      {nav('/app/repositories','All repository records',FolderGit2)}
      {nav('/app/pre-push','Pre-push review',GitCompare)}
      {localContributionReview()&&<>
        {nav('/app/pull-requests/compose','Prepare pull request',GitPullRequest)}
        {nav('/app/issues/compose','Prepare issue',FileText)}
      </>}
      {(repos.value??[]).slice(0,10).map(repo=>nav('/app/repositories/'+repo.id,repo.name,FolderGit2))}
    </nav>
    <nav className="cs-side-group" aria-label="Organization navigation"><p>Workspace</p>
      {nav('/app/org','Organization and members',Building2)}
      {nav('/app/new-scan','New scan',ScanLine)}
      {nav('/app/rules','Security rules',Shield)}
      {nav('/app/integrations','Integrations',Plug)}
      {nav('/app/settings','Settings',Settings)}
      {admin&&nav('/console/admin',workspace?.kind==='personal'?'Personal workspace settings':'Organization administration',ShieldCheck)}
      {workspace?.kind==='organization'&&workspace.role==='owner'&&nav('/console/owner','Organization ownership',KeyRound)}
    </nav>
    {pathname==='/app/complete-profile'&&<div className="cs-setup-sidebar"><strong>Set up your account</strong>
      Review your profile and verify your number to finish account setup.
      <progress max={2} value={session.onboarding?.pending?1:2} aria-label="Account setup progress"/></div>}
    <p className="cs-side-note">Connected academic workspace. Scans use bounded, server-side Semgrep.</p>
  </>;
}

export function ConnectedAccountMenu() {
  const {session,replaceSession}=useAcademic();
  const navigate=useNavigate();
  const [error,setError]=useState('');
  const signOut=async()=> {
    try { replaceSession(await request<AcademicSession>('/logout',{method:'POST'}));navigate('/signin',{replace:true}); }
    catch(error) {setError(humanError(error));}
  };
  return <>
    {error&&<span role="alert" className="cs-academic-account-error">{error}</span>}
    <WorkspaceMenu align="end" label="Account menu" className="cs-account-menu"
      trigger={<IconButton className="cs-avatar" aria-label="Account menu" title="Account menu">{session.account?.avatar?<img src={session.account.avatar} alt="" width={28} height={28} referrerPolicy="no-referrer" style={{borderRadius:'50%'}}/>:session.account?.name.slice(0,2).toUpperCase()}</IconButton>}>
      <Menu.Label className="cs-menu-label">{session.account?.name} · @{session.account?.username}</Menu.Label>
      <Menu.Item className="cs-menu-item" asChild><Link to="/app/profile"><User size={15}/>Profile</Link></Menu.Item>
      <Menu.Item className="cs-menu-item" asChild><Link to="/app/settings"><Settings size={15}/>Settings</Link></Menu.Item>
      <Menu.Item className="cs-menu-item" asChild><Link to="/app/help">Workspace help</Link></Menu.Item>
      <Menu.Item className="cs-menu-item" asChild><Link to="/app/sample">Explore browser sample</Link></Menu.Item>
      <Menu.Item className="cs-menu-item" onSelect={()=>void signOut()}><LogOut size={15}/>Sign out</Menu.Item>
    </WorkspaceMenu>
  </>;
}
