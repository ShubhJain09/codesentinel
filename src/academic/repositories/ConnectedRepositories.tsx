import { ArrowRight, Book, Globe2, Plug } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, ScanStatus, SearchField, Time } from '../../app/workspace/ui';
import { academicPath, humanError, request, useAcademic } from '../client';
import { RequestState } from '../Frame';
import { ImportedRepositoryBrowser } from './GitHubApp';
import { FindingsIndex, ScanHistory } from '../evidence/Scans';
import { outcomeLabel, scanLink, scanState } from '../evidence/security-presentation';
import type { Repository } from '../../../shared/types';
import { useWorkspaceResource } from '../workspace-data';

export function ConnectedRepositories({workspaceId}:{workspaceId:string}) {
  const repos=useWorkspaceResource(workspaceId,'/repositories',{watch:true});
  const scans=useWorkspaceResource(workspaceId,'/scans',{watch:true});
  const {session}=useAcademic();
  const role=session.workspaces.find(item=>item.id===workspaceId)?.role;
  const [query,setQuery]=useSearchParams();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const search=query.get('q')??'';
  const update=(key:string,value:string)=>setQuery(current=>{
    const next=new URLSearchParams(current);
    if(value)next.set(key,value);else next.delete(key);
    return next;
  },{replace:true});
  async function create(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy)return;
    const form=event.currentTarget;
    setBusy(true);setError('');
    try {
      await request(academicPath(workspaceId,'/repositories'),{method:'POST',data:{name:new FormData(form).get('name')}});
      form.reset();
    } catch (error) {setError(humanError(error));}
    finally {setBusy(false);}
  }
  const kind=query.get('kind')??'';
  const rows=(repos.value??[]).filter(repo=>repo.name.toLowerCase().includes(search.trim().toLowerCase())
    &&(!kind||(kind==='app'?repo.integration==='app':kind==='public'?repo.kind==='github'&&repo.integration!=='app':repo.kind===kind)));
  const latest=new Map((scans.value??[]).slice().reverse().flatMap(scan=>scan.repositoryId?[[scan.repositoryId,scan] as const]:[]));
  return <div className="cs-core-page cs-connected-repositories">
    <div className="cs-core-heading"><div><h1>Repositories</h1><p>Authorized GitHub repositories and local repository records in this workspace.</p></div>
      <Link className="cs-button" to="/app/integrations"><Plug size={15} aria-hidden="true"/>Manage access</Link></div>
    <div role="search" aria-label="Filter repositories" className="cs-core-toolbar">
      <SearchField label="Find a repository" placeholder="Find a repository…" value={search} onChange={value=>update('q',value)}/>
      <select className="cs-core-select" aria-label="Repository source" value={kind} onChange={event=>update('kind',event.currentTarget.value)}>
        <option value="">All sources</option><option value="app">GitHub App</option><option value="public">Public fallback</option>
        <option value="local">Local records</option><option value="fixture">Samples</option>
      </select>
    </div>
    <RequestState loading={repos.loading} error={repos.error}>
      {rows.length>0?<ul className="cs-core-rows" aria-label="Repositories">{rows.map(repo=>{
        const scan=latest.get(repo.id);
        const base='/app/repositories/'+repo.id;
        const app=repo.integration==='app';
        const fallback=repo.kind==='github'&&!app;
        return <li className="cs-core-row cs-directory-row" key={repo.id}>
          <span className="cs-directory-icon">{fallback?<Globe2 size={18} aria-hidden="true"/>:<Book size={18} aria-hidden="true"/>}</span>
          <div className="cs-directory-identity"><div className="cs-core-row-title">
            <Link to={base}>{repo.name}</Link>
            <span className="cs-core-tag">{app?'GitHub App':fallback?'Public fallback':repo.kind==='fixture'?'Sample':'Local record'}</span>
          </div><div className="cs-core-row-meta">{app?'Authorized repository':fallback?'Public GitHub adapter':'Workspace scan history'}</div></div>
          <div className="cs-directory-outcome">
            {scan?<><Link to={scanLink(scan.id)}><ScanStatus state={scanState(scan)} label={outcomeLabel(scan)} layout="inline"/></Link>
              <small>Latest visible scan · <Time iso={scan.startedAt}/></small></>
              :<span>{scans.loading?'Loading scan activity…':scans.error?'Scan activity unavailable':'No scan in recent history'}</span>}
          </div>
          <Link className="cs-button" to={base} aria-label={(app?'Browse ':'View ')+repo.name}>{app?'Browse':'View record'} <ArrowRight size={14} aria-hidden="true"/></Link>
        </li>;
      })}</ul>:<EmptyState title={search||kind?'No repositories match these filters.':'No repositories yet'}
        action={search||kind?<button type="button" className="cs-button" onClick={()=>setQuery({})}>Clear filters</button>
          :<Link className="cs-button" to="/app/integrations">Import a repository</Link>}>
        {!search&&!kind&&'Connect an eligible GitHub repository or add a local record to group your scans.'}
      </EmptyState>}
    </RequestState>
    {role&&role!=='member'&&<details className="cs-extra-filters cs-local-record" open={!repos.loading&&!repos.error&&!repos.value?.length||undefined}>
      <summary>Add a repository record</summary>
      <form className="cs-core-toolbar" onSubmit={create} aria-busy={busy}>
        <label>Repository name<input className="cs-input" name="name" required maxLength={100} placeholder="owner/repository"/></label>
        <button className="cs-button" type="submit" disabled={busy}>{busy?'Adding…':'Add repository'}</button>
      </form>
      {error&&<p role="alert">{error}</p>}
    </details>}
  </div>;
}

export function ConnectedRepository({workspaceId,repositoryId}:{workspaceId:string;repositoryId:string}) {
  const {value:repo,loading,error}=useWorkspaceResource(workspaceId,'/repositories/:id',{id:repositoryId});
  return <RequestState loading={loading} error={error}>{repo&&(repo.integration==='app'
    ? <ImportedRepositoryBrowser key={repo.id} workspaceId={workspaceId} repository={repo} />
    : <RecordedRepository repository={repo} workspaceId={workspaceId}/>)}</RequestState>;
}

function RecordedRepository({repository,workspaceId}:{repository:Repository;workspaceId:string}) {
  const [query]=useSearchParams();
  const tab=query.get('tab')??'scans';
  const base='/app/repositories/'+repository.id;
  return <>
    <header className="cs-repo-bar">
      <Link className="cs-repo-bar-name" to="/app/repositories"><Book size={15} aria-hidden="true"/>Repositories</Link>
      <nav className="cs-subnav" aria-label="Repository sections">{[['scans','Scans'],['findings','Findings']].map(([id,label])=>
        <Link key={id} to={base+'?tab='+id} aria-current={tab===id?'page':undefined}>{label}</Link>)}</nav>
      <div className="cs-repo-bar-tools"><Link className="cs-button cs-button-primary" to={'/app/new-scan?'+new URLSearchParams({repository:repository.id})}>New scan</Link></div>
    </header>
    <div className="cs-core-page cs-repo-page">
      <div className="cs-core-heading"><div><h1>{repository.name}</h1><p>{repository.kind==='github'?'Public GitHub repository · Fallback adapter':'Workspace repository record'}</p></div>
        <Link className="cs-button" to="/app/integrations">{repository.kind==='github'?'Browse verified GitHub':'Connect GitHub'}</Link></div>
      <p className="cs-repo-scope">Source browsing uses an authorized GitHub App import. This record groups saved evidence and scan runs.</p>
      {tab==='findings'?<FindingsIndex workspaceId={workspaceId} repositoryId={repository.id} embedded/>:
        <ScanHistory workspaceId={workspaceId} repositoryId={repository.id} embedded/>}
    </div>
  </>;
}
