import { GitPullRequest, Plug } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { SEVERITY_LABEL, SEVERITY_ORDER, type Severity } from '../../data/rules';
import { pullHref, repoHref, scanHref, useFixtureWorkspace } from '../workspace/fixture';
import { EmptyState, reportLabel, ScanStatus, SearchField, Time } from '../workspace/ui';

const matches = (term: string, ...parts: string[]) => parts.join(' ').toLowerCase().includes(term);
const visibility = (repo: string) => repo === 'docs-site' ? 'Internal' : 'Private';

export function Repositories() {
  const { repositories } = useFixtureWorkspace();
  const [query, setQuery] = useSearchParams();
  const term = query.get('q') ?? '';
  const sort = query.get('sort') ?? '-scan';
  const vis = query.get('visibility') ?? '';
  const outcome = query.get('outcome') ?? '';
  const severity = query.get('severity') as Severity | null;
  const update = (key: string, value: string) => setQuery(previous => {
    const next = new URLSearchParams(previous);
    if (value) next.set(key,value); else next.delete(key);
    return next;
  }, { replace:true });
  const rows = repositories.filter(repo=>(
    matches(term.trim().toLowerCase(),repo.name,repo.description) && (!vis || visibility(repo.name) === vis) &&
    (!outcome || repo.outcome===outcome) && (!severity || repo.severity[severity]>0)
  )).sort((a,b)=>{
    if (sort.endsWith('name')) return a.name.localeCompare(b.name) * (sort==='-name'?-1:1);
    const order = (b.latest?.scan.startedAt??'').localeCompare(a.latest?.scan.startedAt??'');
    return sort==='scan'?-order:order;
  });
  return <div className="cs-core-page">
    <div className="cs-core-heading"><div><h1>Repositories</h1><p>{repositories.length} repositories in the sample workspace. Repository data comes from bundled snapshots.</p></div>
      <Link className="cs-button" to="/app/integrations"><Plug size={15} aria-hidden="true" />Manage access</Link></div>
    <div role="search" aria-label="Filter repositories" className="cs-core-toolbar">
      <SearchField label="Find a repository" placeholder="Find a repository…" value={term} onChange={value=>update('q',value)} />
      <select className="cs-core-select" aria-label="Repository visibility" value={vis} onChange={event=>update('visibility',event.currentTarget.value)}>
        <option value="">Any visibility</option><option>Private</option><option>Internal</option>
      </select>
      <select className="cs-core-select" aria-label="Sort repositories" value={sort} onChange={event=>update('sort',event.currentTarget.value)}>
        <option value="-scan">Sort: last scanned</option><option value="scan">Oldest scan</option><option value="name">Name: A–Z</option><option value="-name">Name: Z–A</option>
      </select>
    </div>
    <details className="cs-extra-filters" open={Boolean(outcome || severity) || undefined}>
      <summary>Scan and severity filters</summary>
      <div className="cs-core-toolbar">
        <select className="cs-core-select" aria-label="Latest scan outcome" value={outcome} onChange={event=>update('outcome',event.currentTarget.value)}>
          <option value="">All outcomes</option><option value="findings">With findings</option><option value="clean">No rule matched</option><option value="failed">Scan failed</option><option value="unscanned">Not scanned</option>
        </select>
        <select className="cs-core-select" aria-label="Finding severity" value={severity ?? ''} onChange={event=>update('severity',event.currentTarget.value)}>
          <option value="">All severities</option>{SEVERITY_ORDER.map(level=><option key={level} value={level}>{SEVERITY_LABEL[level]}</option>)}
        </select>
      </div>
    </details>
    <ul className="cs-core-rows" aria-label="Repositories">
      {rows.map(repo=>{
        const links = new URLSearchParams({ repo:repo.name });
        const latest=repo.latest;
        return <li className="cs-core-row" key={repo.name}>
          <div><div className="cs-core-row-title"><Link to={repoHref(repo.name)}>{repo.name}</Link><span className="cs-core-tag">{visibility(repo.name)}</span></div>
            <p>{repo.description}</p>
            <div className="cs-core-row-meta"><span>{repo.language}</span><span>{repo.pulls.length} sample pull requests</span><span>Bundled sample data</span></div>
          </div><div className="cs-core-row-aside">
            {latest ? <Link to={scanHref(latest.scan.id)}><ScanStatus state={repo.outcome} label={reportLabel(latest)} layout="inline" /></Link> : <ScanStatus state="unscanned" />}
            {latest && <small>Latest scan {latest.scan.id} · <Time iso={latest.scan.startedAt} /></small>}
            <div><Link className="cs-button" aria-label={`Ask Detective for ${repo.name}`} to={`/app/detective?${links}`}>Ask Detective</Link><Link className="cs-button" aria-label={`Open in Studio for ${repo.name}`} to={`/app/studio?${links}`}>Open in Studio</Link></div>
          </div></li>;
      })}
    </ul>
    {repositories.length === 0 ? (
      <EmptyState
        title="No repositories in this workspace yet."
        action={<Link className="cs-button" to="/app/integrations"><Plug size={15} aria-hidden="true" />Manage access</Link>}
      >
        Connect GitHub repository access to bring repositories into this workspace.
      </EmptyState>
    ) : !rows.length ? (
      <EmptyState
        title="No repositories match these filters."
        action={<button type="button" className="cs-button" onClick={()=>setQuery({})}>Reset filters</button>}
      />
    ) : null}
  </div>;
}

export function PullRequests() {
  const { repositories } = useFixtureWorkspace();
  const [query,setQuery]=useSearchParams();
  const q=query.get('q')??'';
  const repo=query.get('repo')??'';
  const outcome=query.get('outcome')??'';
  const rows=repositories.flatMap(r=>r.pulls.map(pr=>({name:r.name,pr}))).filter(({ name,pr })=>
    (!repo || repo===name) && (!outcome || outcome===(pr.latest?.outcome.kind ?? 'unscanned')) && matches(q.toLowerCase().trim(),name,pr.title,pr.branch,`#${pr.number}`));
  const change=(key:string,value:string)=>setQuery(current=>{
    const next=new URLSearchParams(current);
    if(value) next.set(key,value); else next.delete(key);
    return next;
  },{replace:true});
  return <div className="cs-core-page">
    <div className="cs-core-heading"><div><h1>Pull requests</h1><p>Inspect changed files and review local scanner results across the sample workspace.</p></div></div>
    <div className="cs-core-toolbar" role="search" aria-label="Find pull requests">
      <SearchField label="Search pull requests" placeholder="Search pull requests…" value={q} onChange={value=>change('q',value)} />
      <select className="cs-core-select" aria-label="Repository" value={repo} onChange={event=>change('repo',event.currentTarget.value)}>
        <option value="">All repositories</option>{repositories.map(r=><option key={r.name}>{r.name}</option>)}</select>
      <select className="cs-core-select" aria-label="Scan outcome" value={outcome} onChange={event=>change('outcome',event.currentTarget.value)}>
        <option value="">Any outcome</option><option value="findings">Findings</option><option value="clean">No rule matched</option><option value="failed">Failed</option><option value="unscanned">Not scanned</option></select>
    </div>
    <ul className="cs-core-rows" aria-label="Pull requests">{rows.map(({name,pr})=><li key={`${name}-${pr.number}`} className="cs-core-row">
      <div><div className="cs-core-row-title"><GitPullRequest size={17} aria-hidden="true" /><Link to={pullHref(name,pr.number)}>{pr.title} <small>#{pr.number}</small></Link></div>
        <div className="cs-core-row-meta"><Link to={repoHref(name)}>{name}</Link><code>{pr.branch} → {pr.base}</code><span>{pr.author}</span></div>
      </div><div className="cs-core-row-aside">{pr.latest ? <Link to={scanHref(pr.latest.scan.id)}>
        <ScanStatus state={pr.latest.outcome.kind} label={reportLabel(pr.latest)} layout="inline" /></Link> : <ScanStatus state="unscanned" />}</div>
    </li>)}</ul>
    {!rows.length && <EmptyState title="No pull requests match these filters." />}
  </div>;
}
