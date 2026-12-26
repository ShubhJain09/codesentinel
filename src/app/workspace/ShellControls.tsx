import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Bell, Building2, Check, ChevronsUpDown, Search } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { IconButton, WorkspaceMenu } from './foundation';
import { Time } from './ui';

export type ShellDestination = {to:string;title:string;kind:string;extra?:string};
type WorkspaceChoice = {id:string;name:string;detail:string};

export function WorkspacePicker({selected,choices,choose}:{
  selected:WorkspaceChoice;choices:WorkspaceChoice[];choose:(id:string)=>void;
}) {
  return <WorkspaceMenu align="start" label="Switch workspace" className="cs-workspace-menu"
    trigger={<button type="button" className="cs-workspace-switch">
      <span className="visually-hidden">Switch workspace </span>
      <span className="cs-workspace-tile" aria-hidden="true">{selected.name[0]}</span>
      <span className="cs-workspace-name"><strong title={selected.name}>{selected.name}</strong>{' '}<small>{selected.detail}</small></span>
      <ChevronsUpDown size={14} aria-hidden="true" />
    </button>}>
    <Menu.Label className="cs-menu-label">Switch workspace</Menu.Label>
    <Menu.RadioGroup value={selected.id} onValueChange={choose}>
      {choices.map(item=><Menu.RadioItem key={item.id} value={item.id}
        className={'cs-menu-item'+(item.id===selected.id?' cs-current-workspace':'')}>
        <span className="cs-workspace-tile" aria-hidden="true">{item.name[0]}</span>
        <span><strong>{item.name}</strong><small>{item.detail}</small></span>
        <Menu.ItemIndicator><Check size={15} aria-hidden="true" /></Menu.ItemIndicator>
      </Menu.RadioItem>)}
    </Menu.RadioGroup>
    <Menu.Separator className="cs-menu-separator" />
    <Menu.Item className="cs-menu-item" asChild><Link to="/app/orgs"><Building2 size={15} aria-hidden="true" />All organizations</Link></Menu.Item>
  </WorkspaceMenu>;
}

export function AccountControl({name,description,avatar,avatarText,children}:{
  name:string;description:string;avatar:ReactNode;avatarText:string;children:ReactNode;
}) {
  return <WorkspaceMenu label="Account menu" className="cs-account-menu"
    trigger={<IconButton className="cs-avatar" aria-label={avatarText?"Account menu · "+avatarText:"Account menu"} aria-description={name} title="Account menu"><span className="cs-avatar-art" aria-hidden="true">{avatar}</span></IconButton>}>
    <Menu.Label className="cs-account-summary"><span className="cs-avatar" aria-hidden="true">{avatar}</span>
      <span><strong>{name}</strong><small>{description}</small></span>
    </Menu.Label>
    <Menu.Separator className="cs-menu-separator" />
    {children}
  </WorkspaceMenu>;
}

type Notice = {to:string;title:string;detail:string;time:string};

export function ActivityMenu({label,items,loading,error,retry}:{
  label:string;items:Notice[];loading?:boolean;error?:string;retry?:()=>void;
}) {
  return <WorkspaceMenu label="Notifications" className="cs-notifications-menu"
    trigger={<IconButton aria-label="Notifications" title="Notifications"><Bell size={18} aria-hidden="true" /></IconButton>}>
    <Menu.Label className="cs-notifications-title">Notifications <small>{label}</small></Menu.Label>
    {loading&&<Menu.Label className="cs-menu-label"><span role="status">Loading scan activity…</span></Menu.Label>}
    {error&&<>
      <Menu.Label className="cs-menu-label"><span role="status">Scan activity is unavailable.</span></Menu.Label>
      <Menu.Item className="cs-menu-item" onSelect={event=>{event.preventDefault();retry?.();}}>Retry loading scan activity</Menu.Item>
    </>}
    {!loading&&!error&&!items.length&&<Menu.Label className="cs-menu-label">No notifications yet</Menu.Label>}
    {items.slice(0,4).map(item=><Menu.Item key={item.to} className="cs-menu-item cs-notification" asChild>
      <Link to={item.to}>
        <span aria-hidden="true" /><span>{item.title}<small>{item.detail} · <Time iso={item.time} /></small></span>
      </Link>
    </Menu.Item>)}
  </WorkspaceMenu>;
}

export function CommandPalette({commands,loading,error,retry,onVisibilityChange}:{
  commands:ShellDestination[];loading?:boolean;error?:boolean;retry?:()=>void;onVisibilityChange?:(open:boolean)=>void;
}) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const input=useRef<HTMLInputElement>(null);
  const results=useRef<HTMLDivElement>(null);
  const changeOpen=useCallback((next:boolean)=>{
    setOpen(next);
    if(next)setQuery('');
    onVisibilityChange?.(next);
  },[onVisibilityChange]);

  useEffect(()=>{
    function handleShortcut(event:globalThis.KeyboardEvent) {
      if ((event.metaKey||event.ctrlKey) && !event.altKey && !event.repeat && event.key.toLowerCase()==='k') {
        event.preventDefault();
        changeOpen(!open);
      }
    }
    window.addEventListener('keydown',handleShortcut);
    return ()=>window.removeEventListener('keydown',handleShortcut);
  },[changeOpen,open]);

  const trimmed=query.trim();
  const matches=commands.filter(item=>(item.title+' '+item.kind+' '+(item.extra??'')).toLowerCase().includes(trimmed.toLowerCase()));
  if(trimmed)matches.push({to:'/app/findings?'+new URLSearchParams({q:trimmed}),title:'Search all findings for “'+trimmed+'”',kind:'Search'});

  function navigateResults(event:KeyboardEvent) {
    if (!['ArrowDown','ArrowUp','Enter'].includes(event.key)) return;
    const links=[...(results.current?.querySelectorAll('a')??[])];
    if (!links.length) return;
    if (event.key==='Enter') {
      if(event.target===input.current){event.preventDefault();links[0]?.click();}
      return;
    }
    event.preventDefault();
    const index=links.indexOf(document.activeElement as HTMLAnchorElement);
    if(event.key==='ArrowUp'&&index===0)input.current?.focus();
    else links[index<0?(event.key==='ArrowDown'?0:links.length-1):(index+(event.key==='ArrowDown'?1:-1)+links.length)%links.length]?.focus();
  }

  return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger asChild>
      <button type="button" className="cs-search-trigger" aria-label="Search or jump to" title="Search or jump to (⌘K or Ctrl+K)"
        aria-keyshortcuts="Meta+K Control+K">
        <Search size={15} aria-hidden="true" /><span>Search or jump to</span><kbd aria-hidden="true">⌘K</kbd>
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="cs-veil" />
      <Dialog.Content className="cs-portal cs-palette" aria-describedby={undefined} onKeyDown={navigateResults}
        onOpenAutoFocus={event=>{event.preventDefault();input.current?.focus();}}>
        <Dialog.Title className="visually-hidden">Command palette</Dialog.Title>
        <div className="cs-palette-field"><Search size={16} aria-hidden="true" />
          <input ref={input} type="search" aria-label="Jump to a page, repository, finding or command"
            placeholder="Jump to a page, repository, finding or command" value={query} onChange={event=>setQuery(event.currentTarget.value)} />
          <Dialog.Close className="cs-key-close" aria-label="Close command palette">esc</Dialog.Close>
        </div>
        <div className="cs-palette-results" ref={results}>
          {matches.slice(0,14).map(({to,title,kind})=><Link to={to} key={to} onClick={()=>changeOpen(false)}>
            <span>{title}</span><small>{kind}</small>
          </Link>)}
          {loading&&<div className="cs-menu-label" role="status">Loading workspace records…</div>}
          {error&&<div className="cs-menu-label"><span role="status">Some workspace records are unavailable.</span>
            {' '}<button type="button" className="cs-button" onClick={retry}>Retry</button></div>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
