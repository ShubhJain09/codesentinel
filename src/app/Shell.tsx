import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  Activity, Bell, Box, Building2, Check, ChevronsUpDown, CircleDashed, CircleX, FileSearch, FolderGit2,
  Gauge, House, KeyRound, LifeBuoy, ListChecks, LogIn, LogOut, Menu as MenuIcon, Palette, Plug, Search, Settings as SettingsIcon, User, Users, X,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { activeWorkspace, selectWorkspace, useDemo } from './demo/state';
import { ProfileAvatar } from './screens/Account';
import { leaveSample, signOut, useAuth } from './demo/auth';
import { findingHref, repoHref, scanHref, useFixtureWorkspace } from './workspace/fixture';
import { IconButton, WorkspaceMenu } from './workspace/foundation';
import { reportLabel, Time } from './workspace/ui';
import '@fontsource-variable/geist';
import '@fontsource-variable/jetbrains-mono';
import './workspace/workspace.css';
import './workspace/console.css';
import './workspace/v21.css';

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
  if (/\/repositories\/[^/]+\/pulls\//.test(pathname)) return '/app/pulls';
  if (pathname === '/app/new-scan') return '/app/scans';
  return primary.find(([to]) => pathname === to || (to !== '/app' && pathname.startsWith(to + '/')))?.[0];
}

function Brand({ to = '/app', onNavigate }: { to?: string; onNavigate?: () => void }) {
  return <Link to={to} onClick={onNavigate} className="cs-brand" aria-label={to === '/' ? 'CodeSentinel homepage' : 'CodeSentinel workspace overview'}>
    <span className="cs-mark" aria-hidden="true"><i /><i /><i /></span><span>CodeSentinel</span>
  </Link>;
}

function PrimaryLinks({ pathname, close }: { pathname: string; close?: () => void }) {
  const active = activePrimary(pathname);
  return <nav className="cs-primary" aria-label="Primary">{primary.map(([to, label]) =>
    <Link key={to} to={to} onClick={close} aria-current={active === to ? 'page' : undefined}>{label}</Link>,
  )}</nav>;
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
  return <WorkspaceMenu align="start" label="Switch workspace" className="cs-workspace-menu"
    trigger={<button type="button" className="cs-workspace-switch" aria-label="Switch workspace">
      <span className="cs-workspace-tile" aria-hidden="true">{org.name[0]}</span>
      <span className="cs-workspace-name"><strong>{org.name}</strong><small>Local · this browser</small></span>
      <ChevronsUpDown size={14} aria-hidden="true" />
    </button>}>
    <Menu.Label className="cs-menu-label">Switch workspace</Menu.Label>
    <Menu.RadioGroup value={org.id} onValueChange={id=>{selectWorkspace(id);navigate('/app');}}>
      {state.orgs.map(item=><Menu.RadioItem key={item.id} value={item.id} className={`cs-menu-item ${item.id===org.id?'cs-current-workspace':''}`}>
        <span className="cs-workspace-tile" aria-hidden="true">{item.name[0]}</span>
        <span><strong>{item.name}</strong><small>{item.repos.length} sample repositories</small></span>
        <Menu.ItemIndicator><Check size={15} aria-hidden="true" /></Menu.ItemIndicator>
      </Menu.RadioItem>)}
    </Menu.RadioGroup>
    <Menu.Separator className="cs-menu-separator" />
    <Menu.Item className="cs-menu-item" asChild><Link to="/app/orgs"><Building2 size={15} aria-hidden="true" />All organizations</Link></Menu.Item>
  </WorkspaceMenu>;
}

function Notifications() {
  const { reports } = useFixtureWorkspace();
  return <WorkspaceMenu label="Notifications" className="cs-notifications-menu"
    trigger={<IconButton aria-label="Notifications" title="Notifications"><Bell size={18} aria-hidden="true" /></IconButton>}>
    <Menu.Label className="cs-notifications-title">Notifications <small>Recent sample activity</small></Menu.Label>
    {!reports.length && <Menu.Label className="cs-menu-label">No notifications yet</Menu.Label>}
    {reports.slice(0, 4).map(report => <Menu.Item key={report.scan.id} className="cs-menu-item cs-notification" asChild>
      <Link to={scanHref(report.scan.id)}>
        <span aria-hidden="true" /><span>{report.scan.id} · {report.pr.repo} #{report.pr.number}
          <small>{reportLabel(report)} · <Time iso={report.scan.startedAt} /></small>
        </span>
      </Link>
    </Menu.Item>)}
  </WorkspaceMenu>;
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
  return <WorkspaceMenu label="Account menu" className="cs-account-menu"
    trigger={<IconButton className="cs-avatar" aria-label="Account menu" title="Account menu">{avatar}</IconButton>}>
    <Menu.Label className="cs-account-summary"><span className="cs-avatar" aria-hidden="true">{avatar}</span>
      <span><strong>{name}</strong><small>{state.signedIn?`@${state.profile.username} · Demo`:'Sample workspace · this browser'}</small></span>
    </Menu.Label>
    <Menu.Separator className="cs-menu-separator" />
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
  </WorkspaceMenu>;
}

function CommandSearch() {
  const { findings, repositories, reports } = useFixtureWorkspace();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const changeOpen = (next: boolean) => { setOpen(next); if (next) setQuery(''); };

  useEffect(() => {
    function handleShortcut(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(current => !current);
        setQuery('');
      }
    }
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const commands = [
    ...primary.map(([to, title]) => ({ to, title, kind: 'Page' })),
    { to: '/app/new-scan', title: 'New scan', kind: 'Command' },
    ...organization.flatMap(({ to, label }) => to ? [{ to, title: label, kind: 'Page' }] : []),
    ...repositories.map(repo => ({ to: repoHref(repo.name), title: repo.name, kind: 'Repository' })),
    ...findings.map(f => ({ to: findingHref(f.scanId, f.fingerprint), title: `${f.rule.id} · ${f.rule.name}`, kind: 'Finding', extra: f.path })),
    ...reports.map(r => ({ to: scanHref(r.scan.id), title: `${r.scan.id} · ${r.pr.repo} #${r.pr.number}`, kind: 'Scan' })),
  ];
  const trimmed = query.trim();
  const matches = commands.filter(item => `${item.title} ${item.kind} ${'extra' in item ? item.extra : ''}`.toLowerCase().includes(trimmed.toLowerCase()));
  if (trimmed) matches.push({ to: `/app/findings?${new URLSearchParams({ q: trimmed })}`, title: `Search all findings for “${trimmed}”`, kind: 'Search' });

  function navigateResults(event: KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const links = [...(results.current?.querySelectorAll('a') ?? [])];
    if (!links.length) return;
    if (event.key === 'Enter') {
      if (event.target === input.current) { event.preventDefault(); links[0]?.click(); }
      return;
    }
    event.preventDefault();
    const index = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (event.key === 'ArrowUp' && index === 0) input.current?.focus();
    else links[index < 0 ? (event.key === 'ArrowDown' ? 0 : links.length - 1) : (index + (event.key === 'ArrowDown' ? 1 : -1)) % links.length]?.focus();
  }

  return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger asChild>
      <button type="button" className="cs-search-trigger" aria-label="Search or jump to" title="Search or jump to (⌘K or Ctrl+K)">
        <Search size={15} aria-hidden="true" /><span>Search or jump to…</span><kbd aria-hidden="true">⌘K</kbd>
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="cs-veil" />
      <Dialog.Content className="cs-portal cs-palette" aria-describedby={undefined}
        onOpenAutoFocus={event => { event.preventDefault(); input.current?.focus(); }} onKeyDown={navigateResults}>
        <Dialog.Title className="visually-hidden">Command palette</Dialog.Title>
        <div className="cs-palette-field"><Search size={16} aria-hidden="true" />
          <input ref={input} type="search" aria-label="Jump to a page, repository, finding or command"
            placeholder="Jump to a page, repository, finding or command" value={query} onChange={event => setQuery(event.currentTarget.value)} />
          <Dialog.Close className="cs-key-close" aria-label="Close command palette">esc</Dialog.Close>
        </div>
        <div className="cs-palette-results" ref={results}>{matches.slice(0, 14).map(({ to, title, kind }) =>
          <Link to={to} key={to} onClick={() => setOpen(false)}><span>{title}</span><small>{kind}</small></Link>,
        )}</div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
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
  const [sidebar, setSidebar] = useState<'open' | 'collapsed'>();
  const [drawer, setDrawer] = useState(false);
  const expandedByDefault = useSyncExternalStore(subscribeSidebarBreakpoint, sidebarExpandedByDefault);
  const expandedSidebar = sidebar ? sidebar === 'open' : expandedByDefault;
  const { pathname, hash } = useLocation();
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

  const flowing = ['/app', '/app/repositories', '/app/pulls', '/app/orgs', '/app/integrations'].includes(pathname) || pathname.startsWith('/console/');
  return <div className="ws-frame cs-app" data-workspace-theme="dark" data-reduce-motion={Boolean(account.prefs['reduce-workspace-motion'])} data-ligatures={Boolean(account.prefs['code-ligatures'])} data-sidebar={expandedSidebar ? 'open' : 'collapsed'}>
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
              <PrimaryLinks pathname={pathname} close={closeDrawer} />
              <SidebarGroups pathname={pathname} close={closeDrawer} />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <Brand />
      </div>
      <WorkspaceSwitcher />
      <PrimaryLinks pathname={pathname} />
      <div className="cs-header-tools"><CommandSearch /><Notifications /><AccountMenu /></div>
    </header>
    <div className="cs-body">
      <aside className="cs-sidebar" id="cs-sidebar" aria-label="Workspace navigation"><SidebarGroups pathname={pathname} /></aside>
      <main className="ws-main cs-main" id="workspace-main" ref={main} tabIndex={-1}>
        <Outlet />
        {flowing && <footer className="cs-footer"><Brand to="/" /><span>© 2026 CodeSentinel · {account.signedIn?'Local demonstration':'Sample workspace'}</span>
          <nav aria-label="Footer"><Link to="/docs">Documentation</Link><Link to="/changelog">Changelog</Link><Link to="/help">Support</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link></nav>
        </footer>}
      </main>
    </div>
  </div>;
}
