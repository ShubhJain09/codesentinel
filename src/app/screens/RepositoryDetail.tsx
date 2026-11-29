import { BookOpen, ChevronDown, CodeXml, File, Folder, FolderGit2, GitBranch } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { NotFound } from '../pages';
import { CopyButton, Syntax } from '../workspace/Evidence';
import { findingHref, repoHref, scanHref, useFixtureWorkspace, type FixtureRepository } from '../workspace/fixture';
import { Ledger, SeverityBars } from '../workspace/foundation';
import { EmptyState, executionLabel, pendingReview, reportLabel, Time } from '../workspace/ui';
import { FindingTable, PullList, ScanTable } from './shared';

export const repoTabs = [
  ['code', 'Code'], ['commits', 'Commits'], ['pulls', 'Pull requests'],
  ['findings', 'Findings'], ['scans', 'Scans'], ['settings', 'Settings'],
] as const;

export function RepositoryBar({ repository, tab, branch, onBranch, file, scan, finding }: {
  repository: FixtureRepository;
  tab: string;
  branch: string;
  onBranch?: (branch: string) => void;
  file?: string;
  scan?: string;
  finding?: string;
}) {
  const base = repoHref(repository.name);
  const branches = [...new Set(repository.pulls.flatMap(pr => [pr.branch,pr.base]))];
  const context = new URLSearchParams({ repo: repository.name, branch, ...(file?{file}:{}), ...(scan&&finding?{scan,finding}:{}) });
  return <header className="cs-repo-bar">
    <Link to={base} className="cs-repo-bar-name"><FolderGit2 size={15} aria-hidden="true" /><span>Sample /</span> {repository.name}</Link>
    <nav aria-label="Repository sections" className="cs-subnav">{repoTabs.map(([id,label]) => {
      const query = new URLSearchParams({ branch, tab: id });
      return <Link key={id} to={`${base}?${query}`} aria-current={tab===id ? 'page':undefined}>{label}</Link>;
    })}</nav>
    <div className="cs-repo-bar-tools">
      {onBranch && branches.length ? <label className="cs-repo-branch"><GitBranch size={14} aria-hidden="true" /><span className="visually-hidden">Branch</span>
        <select aria-label="Branch" value={branch} onChange={event=>onBranch(event.currentTarget.value)}>{branches.map(value=><option key={value}>{value}</option>)}</select><ChevronDown size={12} aria-hidden="true" /></label>
        : <span className="cs-repo-branch"><GitBranch size={14} aria-hidden="true" /><code>{branch}</code></span>}
      <Link className="cs-button" to={`/app/detective?${context}`}>Ask Detective</Link>
      <Link className="cs-button cs-button-primary" to={`/app/studio?${context}`}><CodeXml size={14} aria-hidden="true" />Open in Studio</Link>
    </div>
  </header>;
}

export function RepositoryDetail() {
  const { repositoryId } = useParams();
  const workspace = useFixtureWorkspace();
  const [query, setQuery] = useSearchParams();
  const repository = workspace.repositories.find(item => item.name === repositoryId);
  if (!repository) return <NotFound title="Repository unavailable" description="This repository is not in the current sample workspace." />;

  const tab = repoTabs.find(([key]) => key===query.get('tab'))?.[0] ?? 'code';
  const branches = [...new Set(repository.pulls.flatMap(pr => [pr.branch,pr.base]))];
  const requested = query.get('branch');
  const branch = branches.find(value => value===requested) ?? branches[0] ?? 'main';
  const fromBase = repository.pulls.some(pr => pr.base===branch) && !repository.pulls.some(pr=>pr.branch===branch);
  const pull = repository.pulls.find(pr => pr.branch===branch) ?? repository.pulls[0];
  const snapshot = pull && workspace.getPull(repository.name,pull.number);
  const files = snapshot?.files.filter(file => !fromBase || file.status!=='added') ?? [];
  const selected = files.find(file=>file.path===query.get('path'));
  const requestedFolder = query.get('folder') ?? '';
  const folder = files.some(file=>file.path.startsWith(requestedFolder)) && (!requestedFolder || requestedFolder.endsWith('/')) ? requestedFolder : '';
  const entries = [...new Set(files.filter(file=>file.path.startsWith(folder)).map(file => file.path.slice(folder.length).split('/')[0]!))].sort();
  const runs = workspace.reports.filter(report => report.pr.repo === repository.name);
  const findings = repository.pulls.flatMap(pr => pr.latest?.findings ?? []);
  const latest = repository.latest;
  const change = (values: Record<string,string>) => setQuery(previous => {
    const next = new URLSearchParams(previous);
    for (const [key,value] of Object.entries(values)) if(value) next.set(key,value); else next.delete(key);
    return next;
  }, {replace:true});
  const lines = selected?.hunks.flatMap(hunk => hunk.lines).filter(line => fromBase ? line.kind!=='add' : line.kind!=='del') ?? [];
  const scanTarget = pull && `/app/new-scan?${new URLSearchParams({ repo: repository.name, pr: String(pull.number) })}`;
  return <>
    <RepositoryBar repository={repository} branch={branch} tab={tab} file={selected?.path??''} onBranch={value=>change({branch:value,path:'',folder:''})} />
    <div className="cs-core-page cs-repo-page">
      <div className="cs-core-heading"><div><h1>{repository.name}</h1><p>{repository.description}</p></div><small>Sample · {repository.language} · Browser-local evidence</small></div>
      {tab==='code' && <div className="cs-repo-content">
        <div>
          <div className="cs-repo-path"><Link to={`${repoHref(repository.name)}?branch=${encodeURIComponent(branch)}`}>{repository.name}</Link> / {selected?.path ?? folder}</div>
          <p className="cs-repo-scope">Viewing {fromBase ? 'base-side' : 'head-side'} content recorded in {pull ? `PR #${pull.number}`:'the sample'}.</p>
          {selected ? <section className="cs-source-frame" aria-label={selected.path}>
            <header><File size={15} aria-hidden="true" />{selected.path}<CopyButton text={lines.map(line=>line.displayText).join('\n')} label="Copy visible source" iconOnly /></header>
            {lines.length ? <div className="cs-repo-source" role="region" tabIndex={0} aria-label="Scrollable repository source">
              {lines.map(line=><div key={line.id}><span>{fromBase?line.oldNo:line.newNo}</span><code><Syntax text={line.displayText} ranges={line.occurrences.flatMap(match=>match.ranges)} /></code>
                {line.occurrences.map(match => snapshot?.latest && <Link key={match.id} to={findingHref(snapshot.latest.scan.id,match.id)}>{match.title} →</Link>)}</div>)}
            </div> : <p className="cs-core-message">Text is unavailable for this file in the sample snapshot.</p>}
          </section> : <section className="cs-source-frame" aria-label="File explorer">
            <header><GitBranch size={15} aria-hidden="true" /><strong>{branch}</strong><span>{pull?.title ?? 'Sample snapshot'}</span></header>
            <div className="cs-directory-label">Name</div>
            {folder && <button type="button" onClick={()=>change({folder:folder.split('/').slice(0,-2).join('/') + (folder.split('/').length>2 ? '/' : '')})}>↑ Parent directory</button>}
            {entries.map(entry=>{
              const path=folder+entry;
              const isFolder = files.some(file=>file.path.startsWith(path+'/'));
              const Icon = isFolder ? Folder : File;
              const flags = findings.filter(item=>isFolder?item.path.startsWith(path+'/'):item.path===path);
              return <button type="button" key={path} onClick={()=>change(isFolder?{folder:path+'/'}:{path})}><Icon size={15} aria-hidden="true" />{entry}
                {flags.length>0 && <span className="cs-directory-flags" aria-label={`${flags.length} findings`}><SeverityBars severity={flags[0]!.severity} /> {flags.length}</span>}
              </button>;
            })}
          </section>}
          <section className="cs-source-frame cs-repo-readme" aria-label="README">
            <header><BookOpen size={15} aria-hidden="true" />README.md</header>
            <div><h2>{repository.name}</h2><p>{repository.description}</p><h3>Repository snapshot</h3>
              <p>This sample presents the source context and files touched by the bundled pull request. Use the file explorer to browse the recorded lines.</p></div>
          </section>
        </div>
        <aside className="cs-repo-aside">
          <section><h2>Latest scan</h2>{latest ? <Ledger items={[
            {label:'Scan',value:<Link to={scanHref(latest.scan.id)}>{latest.scan.id}</Link>},
            {label:'Execution',value:executionLabel(latest)},{label:'Outcome',value:reportLabel(latest)},
            {label:'Coverage',value:`${latest.coverage.filesScanned} of ${latest.coverage.filesChanged} files · ${latest.coverage.linesScanned} added lines`},
            {label:'Review',value:`${latest.findings.filter(item=>!pendingReview(item.review.status)).length} of ${latest.findings.length} decided`},
          ]} /> : <p>No scans recorded.</p>}</section>
          <section><h2>Branches</h2><ul>{branches.map(value=><li key={value}><button type="button" onClick={()=>change({branch:value,folder:'',path:''})}><code>{value}</code></button></li>)}</ul></section>
          {pull && <section><h2>Pull request</h2><p><Link to={`${repoHref(repository.name)}/pulls/${pull.number}`}>#{pull.number} {pull.title}</Link></p><p>{pull.author} · Base <code>{pull.base}</code></p></section>}
          <section><h2>Access</h2><p>Sample access · browser-local. GitHub write operations require a connected service.</p></section>
        </aside>
      </div>}
      {tab==='commits' && <section className="cs-source-frame" aria-label="Commit history"><header>Recorded changes in this sample</header>
        {repository.pulls.map(pr=><div className="cs-change-row" key={pr.number}><strong>{pr.title}</strong><small>{pr.author} · {pr.branch} · PR #{pr.number}</small></div>)}
        <p className="cs-core-message">This fixture records pull-request snapshots. Individual commits and commit SHAs are unavailable.</p>
      </section>}
      {tab==='pulls' && <div className="cs-source-frame"><PullList pulls={repository.pulls.map(pr=>({repo:repository.name,pr}))} /></div>}
      {tab==='scans' && <>{scanTarget && <Link className="cs-button" to={scanTarget}>New scan</Link>}
        {runs.length ? <ScanTable reports={runs} label={`Scans of ${repository.name}`} repository={false} /> : <EmptyState title="No scans yet" />}</>}
      {tab==='findings' && (findings.length ? <FindingTable findings={findings} reports={runs} label={`Findings in ${repository.name}`} repository={false} />
        : <EmptyState title={latest?.outcome.kind==='failed'?'The latest run produced no findings':'No findings in the latest runs'}>
          {latest?.outcome.kind==='failed'?'It stopped before rules ran. See the report for the reason.':'A no-match result is limited to the checked scope.'}</EmptyState>)}
      {tab==='settings' && <section className="cs-core-panel cs-repo-settings"><h2>Scanning and access</h2>
        <Ledger items={[{label:'Repository',value:repository.name},{label:'Default branch',value:pull?.base??'main'},
          {label:'Source',value:'Local sample'},{label:'Latest scan',value:latest?<Time iso={latest.scan.startedAt} />:'None'}]} />
        <h2>Scan scope</h2><p>Added lines in supported files are checked. Change scan inputs from the scan form.</p>
        {scanTarget && <Link className="cs-button" to={scanTarget}>Configure scan</Link>}
        <h2>Connection</h2><Link to="/app/integrations">Manage GitHub access →</Link>
      </section>}
    </div>
  </>;
}
