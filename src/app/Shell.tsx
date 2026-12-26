import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  Activity, Box, Building2, CircleDashed, CircleX, FileSearch, FolderGit2,
  Gauge, GitPullRequest, House, KeyRound, LifeBuoy, ListChecks, LogIn, LogOut, Menu as MenuIcon, Palette, Plug, Search, Settings as SettingsIcon, User, Users, X,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { activeWorkspace, selectWorkspace, useDemo } from './demo/state';
import { initials, ProfileAvatar } from './screens/Account';
import { publicSpecimen } from './Access';
import { CONNECTED, PAGES_CONNECTED, useAcademic } from '../academic/client';
import { ConnectedAccountMenu, ConnectedSidebar, ConnectedSwitcher } from '../academic/Frame';
import { leaveSample, signOut, useAuth } from './demo/auth';
import { findingHref, repoHref, scanHref, useFixtureWorkspace } from './workspace/fixture';
import { IconButton } from './workspace/foundation';
import { AccountControl, ActivityMenu, CommandPalette, WorkspacePicker, type ShellDestination } from './workspace/ShellControls';
import {
  ConnectedAccountControl, ConnectedHeaderActions, ConnectedNavigation, ConnectedWorkspacePicker, useWorkspaceChrome,
} from '../academic/WorkspaceChrome';
import { reportLabel } from './workspace/ui';
import '@fontsource-variable/geist';
import '@fontsource-variable/jetbrains-mono';
import './workspace/workspace.css';
import './workspace/console.css';
import './workspace/v21.css';

const ConnectedWorkspace=lazy(()=>import('../academic/Workspace').then(module=>({default:module.ConnectedWorkspace})));

const primary = [
  ['/app', 'Overview'],
  ['/app/repositories', 'Repositories'],
  ['/app/pulls', 'Pull requests'],
  ['/app/findings', 'Findings'],
  ['/app/scans', 'Scans'],
  ['/app/detective', 'Detective'],
  ['/app/studio', 'Studio'],
] as const;

const organization = [
  { label: 'Organization', icon: Building2, to: '/app/org' },
  { label: 'Teams and people', icon: Users, to: '/app/members' },
  { label: 'Environments', icon: Box, to: '/app/org/environments' },
  { label: 'Security rules', icon: ListChecks, to: '/app/rules' },
  { label: 'Integrations', icon: Plug, to: '/app/integrations' },
  { label: 'Settings', icon: SettingsIcon, to: '/app/settings' },
];

function activePrimary(pathname: string) {
  if (pathname.includes('/findings/')) return '/app/findings';
  if (pathname.startsWith('/app/pull-requests/') || pathname.startsWith('/app/issues/')) return '/app/pulls';
  if (pathname==='/app/pre-push') return '/app/repositories';
  if (/\/repositories\/[^/]+\/pulls\//.test(pathname)) return '/app/pulls';
  if (pathname === '/app/new-scan' || pathname === '/app/builds') return '/app/scans';
  return primary.find(([to]) => pathname === to || (to !== '/app' && pathname.startsWith(to + '/')))?.[0];
}

const connectedPages:ShellDestination[]=primary.map(([to,title])=>({
  to,title:to==='/app/scans'?'Scans and builds':title,kind:'Page',
}));

function Brand({ to = '/app', onNavigate }: { to?: string; onNavigate?: () => void }) {
  return <Link to={to} onClick={onNavigate} className="cs-brand" aria-label={to === '/' ? 'CodeSentinel homepage' : 'CodeSentinel workspace overview'}>
    <span className="cs-mark" aria-hidden="true"><i /><i /><i /></span><span>CodeSentinel</span>
  </Link>;
}

const setupNavigationIcons=[House,FolderGit2,GitPullRequest,FileSearch,CircleDashed,Search,Box];

function PrimaryLinks({ pathname, close, connected = false, setup = false }: { pathname: string; close?: () => void; connected?: boolean; setup?:boolean }) {
  const active = activePrimary(pathname);
  return <nav className={setup?'cs-setup-primary':'cs-primary'} aria-label="Primary">{primary.map(([to,label],index)=>{
    if(PAGES_CONNECTED&&connected&&to!=='/app')return null;
    const Icon=setupNavigationIcons[index];
    return <Link key={to} to={to} onClick={close} aria-current={active===to?'page':undefined}>{setup&&Icon&&<Icon size={19} aria-hidden="true"/>}
      {connected&&to==='/app/scans'?'Scans and builds':label}</Link>;
  })}</nav>;
}

function SidebarGroups({ pathname, close }: { pathname: string; close?: () => void }) {
  const { repositories } = useFixtureWorkspace();
  const state = useDemo();
  return <>
    <nav className="cs-side-group" aria-label="Repository navigation">
      <p>Repositories</p>
      {repositories.map(repo => {
        const to = repoHref(repo.name);
        const label = repo.latest ? reportLabel(repo.latest) : 'No scans';
        const StateIcon = repo.outcome === 'findings' ? FileSearch : repo.outcome === 'failed' ? CircleX : CircleDashed;
        return <Link key={repo.name} to={to} onClick={close} title={`${repo.name} · ${label}`}
          aria-label={`${repo.name}, ${label}`} aria-current={pathname === to || pathname.startsWith(to + '/') ? 'page' : undefined}>
          <FolderGit2 size={17} aria-hidden="true" /><span>{repo.name}</span>
          <StateIcon className="cs-repo-state" size={13} data-outcome={repo.outcome} aria-hidden="true" />
        </Link>;
      })}
    </nav>
    <nav className="cs-side-group" aria-label="Organization navigation">
      <p>Organization</p>
      {organization.map(({ to, label, icon: Icon }) =>
        <Link key={label} to={to} onClick={close} title={label} aria-label={label} aria-current={pathname === to ? 'page' : undefined}>
          <Icon size={17} aria-hidden="true" /><span>{label}</span>
        </Link>)}
    </nav>
    {pathname.startsWith('/console')&&<nav className="cs-side-group" aria-label="Platform preview">
      <p>Platform · Demo</p><Link to="/console/admin?preview=admin" onClick={close} aria-label="Admin console" aria-current={pathname.endsWith('/admin')?'page':undefined}><Activity size={17} aria-hidden="true"/><span>Admin console</span></Link>
      <Link to="/console/owner?preview=owner" onClick={close} aria-label="Owner console" aria-current={pathname.endsWith('/owner')?'page':undefined}><KeyRound size={17} aria-hidden="true"/><span>Owner console</span></Link>
    </nav>}
    <p className="cs-side-note">{state.signedIn ? 'Local workspace demonstration. Connected services are unavailable.' : 'Sample workspace. Scans and decisions run locally. Connected services are unavailable.'}</p>
  </>;
}

function WorkspaceSwitcher() {
  const state=useDemo();
  const org=activeWorkspace(state);
  const navigate=useNavigate();
  return <WorkspacePicker selected={{id:org.id,name:org.name,detail:'Local · this browser'}}
    choices={state.orgs.map(item=>({id:item.id,name:item.name,detail:item.repos.length+' sample repositories'}))}
    choose={id=>{selectWorkspace(id);navigate('/app');}} />;
}

function Notifications() {
  const { reports } = useFixtureWorkspace();
  return <ActivityMenu label="Recent sample activity" items={reports.map(report=>({
    to:scanHref(report.scan.id),
    title:report.scan.id+' · '+report.pr.repo+' #'+report.pr.number,
    detail:reportLabel(report),
    time:report.scan.startedAt,
  }))}/>;
}

function AccountMenu() {
  const state=useDemo();
  const navigate=useNavigate();
  const auth=useAuth();
  const showProfile=state.signedIn || auth.sample;
  const name=showProfile?state.profile.name:'Local reviewer';
  const avatar=showProfile?<ProfileAvatar profile={state.profile}/>:<User size={17} aria-hidden="true" />;
  const links=[
    ['/app/profile','Your profile',User],['/app/profile?edit=1','Edit profile',User],
    ['/app/orgs','Your organizations',Building2],['/app/settings','Account settings',SettingsIcon],
    ['/app/settings#settings-appearance','Appearance',Palette],
    ['/app/settings?section=usage','Usage',Gauge],['/console/admin','Platform demonstrations',Activity],['/help','Help and documentation',LifeBuoy],
  ] as const;
  return <AccountControl name={name} description={state.signedIn?'@'+state.profile.username+' · Demo':'Sample workspace · this browser'} avatar={avatar} avatarText={showProfile?initials(name):''}>
    {links.map(([to,label,Icon])=><Menu.Item key={to} className="cs-menu-item" asChild><Link to={to}><Icon size={15} aria-hidden="true"/>{label}</Link></Menu.Item>)}
    <Menu.Item className="cs-menu-item" onSelect={()=>{selectWorkspace('personal');navigate('/app');}}><House size={15} aria-hidden="true"/>Personal workspace</Menu.Item>
    <Menu.Separator className="cs-menu-separator" />
    {state.signedIn || auth.sample ? <Menu.Item className="cs-menu-item" onSelect={()=>{
      if(auth.sample){leaveSample();navigate('/app/enter',{replace:true});}
      else {signOut();navigate('/signin',{replace:true});}
    }}>
      <LogOut size={15} aria-hidden="true"/>{state.signedIn ? 'Sign out' : 'Leave sample workspace'}
    </Menu.Item> : null}
    {!state.signedIn && <Menu.Item className="cs-menu-item" asChild><Link to="/app/enter"><LogIn size={15} aria-hidden="true"/>Sign in</Link></Menu.Item>}
  </AccountControl>;
}

function CommandSearch() {
  const { findings, repositories, reports }=useFixtureWorkspace();
  return <CommandPalette commands={[
    ...primary.map(([to,title])=>({to,title,kind:'Page'})),
    {to:'/app/new-scan',title:'New scan',kind:'Command'},
    ...organization.map(({to,label})=>({to,title:label,kind:'Page'})),
    ...repositories.map(repo=>({to:repoHref(repo.name),title:repo.name,kind:'Repository'})),
    ...findings.map(f=>({to:findingHref(f.scanId,f.fingerprint),title:f.rule.id+' · '+f.rule.name,kind:'Finding',extra:f.path})),
    ...reports.map(r=>({to:scanHref(r.scan.id),title:r.scan.id+' · '+r.pr.repo+' #'+r.pr.number,kind:'Scan'})),
  ]}/>;
}

const desktop = '(min-width: 900px)';
const expanded = '(min-width: 1360px)';
function subscribeSidebarBreakpoint(onChange: () => void) {
  const media = window.matchMedia(expanded);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
const sidebarExpandedByDefault = () => window.matchMedia(expanded).matches;

export function AppShell() {
  const account=useDemo();
  const connected=useAcademic();
  const {sample}=useAuth();
  const [sidebar, setSidebar] = useState<'open' | 'collapsed'>();
  const [drawer, setDrawer] = useState(false);
  const expandedByDefault = useSyncExternalStore(subscribeSidebarBreakpoint, sidebarExpandedByDefault);
  const expandedSidebar = sidebar ? sidebar === 'open' : expandedByDefault;
  const { pathname, hash } = useLocation();
  const membership=connected.session.workspaces.find(workspace=>workspace.id===connected.workspaceId);
  const live = CONNECTED && !sample && !!connected.session.account && !!membership &&
    (pathname==='/app'||pathname.startsWith('/app/')||pathname.startsWith('/console/')) && !publicSpecimen(pathname);
  const settingUp=live&&pathname==='/app/complete-profile';
  const liveChrome=live&&!settingUp?membership:undefined;
  const chrome=useWorkspaceChrome(liveChrome?.id??'');
  const sidebarContent=(close?:()=>void)=>liveChrome
    ? <ConnectedNavigation workspace={liveChrome} chrome={chrome} pathname={pathname} close={close}/>
    : settingUp?<ConnectedSidebar close={close}/>:<SidebarGroups pathname={pathname} {...(close?{close}:{})}/>;
  const main = useRef<HTMLElement>(null);
  const closeDrawer = () => setDrawer(false);

  function toggleSidebar() {
    if (!window.matchMedia(desktop).matches) setDrawer(current => !current);
    else setSidebar(current => (current === 'collapsed' || (!current && !window.matchMedia(expanded).matches)) ? 'open' : 'collapsed');
  }

  useEffect(() => {
    const media = window.matchMedia(desktop);
    const closeOnDesktop = () => { if (media.matches) setDrawer(false); };
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (event.key === '[' && !event.metaKey && !event.ctrlKey && !event.altKey &&
          target instanceof HTMLElement && !target.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"]')) {
        event.preventDefault();
        toggleSidebar();
      }
    };
    media.addEventListener('change', closeOnDesktop);
    window.addEventListener('keydown', onKey);
    return () => {
      media.removeEventListener('change', closeOnDesktop);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!hash) main.current?.scrollTo(0, 0);
    else document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [pathname, hash]);

  const flowing = ['/app', '/app/repositories', '/app/pulls', '/app/orgs', '/app/integrations', '/app/firebase-workspace', '/app/pre-push', '/app/pull-requests/compose', '/app/issues/compose', '/app/pull-requests/review'].includes(pathname) || pathname.startsWith('/console/');
  const shellClass=settingUp?' cs-setup-shell':liveChrome?' cs-connected-shell':'';
  return <div className={'ws-frame cs-app'+shellClass} data-workspace-theme="dark"
    data-reduce-motion={!live&&Boolean(account.prefs['reduce-workspace-motion'])}
    data-ligatures={!live&&Boolean(account.prefs['code-ligatures'])} data-sidebar={expandedSidebar?'open':'collapsed'}>
    <a href="#workspace-main" className="skip-link">Skip to workspace content</a>
    <header className="cs-header">
      <div className="cs-brand-cell">
        <IconButton className="cs-desktop-toggle" aria-label="Toggle navigation" aria-expanded={expandedSidebar} aria-controls="cs-sidebar"
          title="Toggle navigation ([)" onClick={toggleSidebar}><MenuIcon size={18} aria-hidden="true" /></IconButton>
        <Dialog.Root open={drawer} onOpenChange={setDrawer}>
          <Dialog.Trigger asChild><IconButton className="cs-drawer-toggle" aria-label="Open workspace menu"><MenuIcon size={18} aria-hidden="true" /></IconButton></Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="cs-veil" />
            <Dialog.Content className="cs-portal cs-drawer" aria-describedby={undefined}>
              <Dialog.Title className="visually-hidden">Workspace navigation</Dialog.Title>
              <div className="cs-drawer-head"><Brand onNavigate={closeDrawer} /><Dialog.Close asChild>
                <IconButton aria-label="Close workspace menu"><X size={18} aria-hidden="true" /></IconButton>
              </Dialog.Close></div>
              <PrimaryLinks pathname={pathname} close={closeDrawer} connected={live} />
              {sidebarContent(closeDrawer)}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <Brand />
      </div>
      {liveChrome?<ConnectedWorkspacePicker workspace={liveChrome}/>:settingUp?<ConnectedSwitcher/>:<WorkspaceSwitcher/>}
      {!settingUp&&<PrimaryLinks pathname={pathname} connected={live} />}
      <div className="cs-header-tools">
        {liveChrome&&connected.session.account
          ? <><ConnectedHeaderActions key={liveChrome.id} workspace={liveChrome} chrome={chrome} pages={connectedPages}/>
              <ConnectedAccountControl key={connected.session.account.id} account={connected.session.account}/></>
          : settingUp?<ConnectedAccountMenu/>:<><CommandSearch/><Notifications/><AccountMenu/></>}
      </div>
    </header>
    <div className="cs-body">
      <aside className="cs-sidebar" id="cs-sidebar" aria-label="Workspace navigation">
        {settingUp&&<PrimaryLinks pathname={pathname} connected setup/>}{sidebarContent()}
      </aside>
      <main className="ws-main cs-main" id="workspace-main" ref={main} tabIndex={-1}>
        {PAGES_CONNECTED&&(sample||publicSpecimen(pathname))&&
          <p className="cs-core-message" role="note">Browser sample. Activity stays in this browser.</p>}
        <Suspense fallback={<p className="cs-core-message" role="status">Loading workspace page…</p>}>
          {live?<ConnectedWorkspace workspaceId={connected.workspaceId} key={connected.workspaceId}/>:<Outlet />}
        </Suspense>
        {flowing && <footer className="cs-footer"><Brand to="/" /><span>© 2026 CodeSentinel · {live?(PAGES_CONNECTED?'Connected preview':'Connected academic workspace'):account.signedIn?'Local demonstration':'Sample workspace'}</span>
          <nav aria-label="Footer"><Link to="/docs">Documentation</Link><Link to="/changelog">Changelog</Link><Link to="/help">Support</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link></nav>
        </footer>}
      </main>
    </div>
  </div>;
}
