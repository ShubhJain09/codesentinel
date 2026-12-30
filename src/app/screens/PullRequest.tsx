import { ArrowRight, ClockCounterClockwise, FileCode, Folders, GitBranch, GitPullRequest, Play, User } from '@phosphor-icons/react';
import { useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import type { ReviewStatus } from '../../lib/store';
import { findingHref, repoHref, scanHref, useFixtureWorkspace, type FixtureFinding, type FixturePull } from '../workspace/fixture';
import { CopyButton, DiffStat, DiffView } from '../workspace/Evidence';
import { ReviewActivity, ReviewDecision } from '../workspace/Review';
import {
  NotFound, Breadcrumbs, EmptyState, KeyValue, MenuLink, OverflowMenu, PageHeader, ReviewLabel, ScanStatus, scanState, Severity, Tabs,
} from '../workspace/ui';
import { ScanTable } from './shared';
import { useDemo } from '../demo/state';
import { RepositoryBar } from './RepositoryDetail';
import { pullNotesKey, readPullNotes, savePullNotes, type PullNote } from './pullNotes';

type PullTab = 'conversation' | 'commits' | 'checks' | 'findings' | 'files' | 'scans';
const pullTabs: readonly PullTab[] = ['conversation', 'commits', 'checks', 'findings', 'files', 'scans'];

export function PullDetail() {
  const { repositoryId = '', pullNumber = '' } = useParams();
  const source = useFixtureWorkspace();
  const { workspace } = useDemo();
  const [query] = useSearchParams();
  const repository = source.repositories.find(item => item.name === repositoryId);
  const pull = source.getPull(repositoryId, Number(pullNumber));
  if (!repository || !pull || String(pull.pr.number) !== pullNumber) return <NotFound title="Pull request unavailable" description="Choose a pull request from a sample repository." />;
  const finding=pull.latest?.findings.find(item=>item.fingerprint===query.get('finding'));
  return <><RepositoryBar repository={repository} tab="pulls" branch={pull.pr.branch} file={finding?.path??query.get('path')??''}
    {...(finding?{scan:finding.scanId,finding:finding.fingerprint}:{})} />
    <PullView key={`${workspace}-${repositoryId}-${pullNumber}`} pull={pull} saveReview={source.saveReview} /></>;
}

function PullView({ pull, saveReview }: { pull: FixturePull; saveReview: ReturnType<typeof useFixtureWorkspace>['saveReview'] }) {
  const { pr, latest, runs, files } = pull;
  const { profile, workspace }=useDemo();
  const location = useLocation();
  const [query, setQuery] = useSearchParams();
  const findings = latest?.findings ?? [];
  const requested = query.get('tab') as PullTab | null;
  const tab: PullTab = requested && pullTabs.includes(requested) ? requested : query.has('finding') ? 'findings' : 'conversation';
  const noteKey = pullNotesKey(workspace, pr.repo, pr.number);
  const [notes, setNotes] = useState<PullNote[]>(() => readPullNotes(noteKey));
  const [draft, setDraft] = useState('');
  const selected = findings.find(finding => finding.fingerprint === query.get('finding')) ?? findings[0];
  const set = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(query);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setQuery(next, { replace: true, state: location.state });
  };
  const scanLink = `/app/new-scan?${new URLSearchParams({ repo: pr.repo, pr: String(pr.number) })}`;

  return <div className="cs-core-page cs-pull-page ws-pull-page">
    <PageHeader
      crumbs={<Breadcrumbs items={[{ label: 'Repositories', to: '/app/repositories' }, { label: pr.repo, to: repoHref(pr.repo) }, { label: `PR #${pr.number}` }]} />}
      title={<>{pr.title} <span className="ws-title-number">#{pr.number}</span></>}
      action={<>
        <OverflowMenu label="More pull request actions">
          {latest && <MenuLink to={scanHref(latest.scan.id)} icon={<ClockCounterClockwise size={15} aria-hidden="true" />}>Open latest report</MenuLink>}
          <MenuLink to={repoHref(pr.repo)} icon={<Folders size={15} aria-hidden="true" />}>Open repository</MenuLink>
        </OverflowMenu>
        <Link className={`ws-button${latest ? '' : ' ws-button-primary'}`} to={scanLink}><Play size={15} aria-hidden="true" />{latest ? 'Scan again' : 'Run scan'}</Link>
      </>}
      meta={<ul className="ws-meta-list" aria-label="Pull request details">
        <li><GitBranch size={14} aria-hidden="true" /><span className="ws-mono">{pr.branch}</span><ArrowRight size={12} aria-hidden="true" className="ws-muted" /><span className="ws-mono">{pr.base}</span></li>
        <li><User size={14} aria-hidden="true" />{pr.author}</li>
        <li><FileCode size={14} aria-hidden="true" />{files.length} changed files</li>
        <li>{latest ? <Link to={scanHref(latest.scan.id)} className="ws-status-link"><ScanStatus layout="inline" state={scanState(latest)}
          label={latest.outcome.kind === 'findings' ? `${latest.findings.length} findings in ${latest.scan.id}` : `${latest.outcome.kind === 'clean' ? 'No rule matched' : 'Failed'} · ${latest.scan.id}`} /></Link>
          : <ScanStatus layout="inline" state="unscanned" />}</li>
      </ul>}
    />

    <Tabs label="Pull request sections" idBase="pull" value={tab} onChange={value => set({ tab: value })} tabs={[
      { id: 'conversation', label: 'Conversation', count: notes.length + 1 },
      { id: 'commits', label: 'Commits' },
      { id: 'checks', label: 'Checks', count: runs.length },
      { id: 'files', label: 'Files changed', count: files.length },
      { id: 'findings', label: 'Findings', count: findings.length },
      { id: 'scans', label: 'Scans', count: runs.length },
    ]} />

    <div role="tabpanel" id={`pull-panel-${tab}`} aria-labelledby={`pull-tab-${tab}`} className="ws-tab-panel">
      {tab === 'conversation' && <div className="cs-pr-conversation">
        <article className="cs-source-frame"><header><strong>{pr.author}</strong> opened this sample pull request</header><p className="cs-core-message">{pr.summary}</p></article>
        {notes.map((note,index)=><article className="cs-source-frame" key={index}><header><strong>{note.author}</strong> · local review note</header><p className="cs-core-message">{note.text}</p></article>)}
        <form className="cs-source-frame" onSubmit={event=>{event.preventDefault(); if(draft.trim()) { const next=[...notes,{text:draft.trim(),author:profile.name}]; savePullNotes(noteKey,next); setNotes(next); setDraft(''); } }}>
          <header>Leave a local review note</header>
          <textarea aria-label="Local review note" value={draft} onChange={event=>setDraft(event.currentTarget.value)} maxLength={1000} placeholder="Write a note for this session" />
          <button type="submit" disabled={!draft.trim()} className="cs-button">Add note</button>
        </form>
      </div>}
      {tab === 'commits' && <section className="cs-source-frame"><header>Committed changes</header><div className="cs-change-row"><strong>{pr.title}</strong><small>{pr.author} · {pr.branch}</small></div><p className="cs-core-message">This fixture contains a PR snapshot. Individual commit IDs are unavailable.</p></section>}
      {tab === 'checks' && <section className="cs-source-frame"><header>CodeSentinel checks</header>
        {latest ? <div className="cs-change-row"><ScanStatus state={scanState(latest)} layout="inline" /><Link to={scanHref(latest.scan.id)}>Open report {latest.scan.id}</Link></div>
          : <p className="cs-core-message">No checks recorded for this sample.</p>}
      </section>}
      {tab === 'findings' && (!latest
        ? <EmptyState title="This pull request has not been scanned" action={<Link className="ws-button ws-button-primary" to={scanLink}><Play size={15} aria-hidden="true" />Run scan</Link>}>
          Findings appear after the local scanner checks its added lines.
        </EmptyState>
        : latest.outcome.kind === 'failed'
          ? <EmptyState title="The latest run failed" action={<Link className="ws-button" to={scanHref(latest.scan.id)}>Open report</Link>}>
            {latest.outcome.reason}. No rules ran, so there are no findings to review.
          </EmptyState>
          : !selected
            ? <EmptyState title="No configured rule matched the checked scope">
              {latest.coverage.linesScanned} added lines were checked. This is not a security guarantee.
            </EmptyState>
            : <PullFindings pull={pull} findings={findings} selected={selected} onSelect={fp => set({ finding: fp })} saveReview={saveReview} />)}

      {tab === 'files' && <div className="ws-files-layout">
        <nav className="ws-file-nav" aria-label="Changed files">
          <p className="ws-file-nav-head">{files.length} files · <DiffStat additions={files.reduce((sum, file) => sum + file.additions, 0)} deletions={files.reduce((sum, file) => sum + file.deletions, 0)} /></p>
          <ul>{files.map(file => {
            const flagged = file.hunks.reduce((sum, hunk) => sum + hunk.lines.filter(line => line.occurrences.length).length, 0);
            return <li key={file.path}><a href={`#diff-${file.path.replace(/[^a-z0-9]+/gi, '-')}-title`}>
              <span className="ws-mono ws-break">{file.path}</span>
              <span className="ws-file-nav-meta">{flagged > 0 && <span className="ws-flag-count">{flagged}</span>}{!file.eligible && <span className="ws-file-state">Not scannable</span>}</span>
            </a></li>;
          })}</ul>
        </nav>
        <div className="ws-file-diffs">
          {!latest && <p className="ws-inline-note">Not scanned yet. Lines are shown without finding annotations; secret-like values are masked.</p>}
          {files.map(file => <DiffView key={file.path} {...file} collapsible level={2}
            findingHref={latest ? id => `?${new URLSearchParams({ finding: id })}` : undefined} />)}
        </div>
      </div>}

      {tab === 'scans' && (runs.length ? <ScanTable reports={runs} label={`Scans of PR #${pr.number}`} repository={false} />
        : <EmptyState title="No scans yet" action={<Link className="ws-button ws-button-primary" to={scanLink}>Run scan</Link>}>Run the local scanner to create the first report.</EmptyState>)}
    </div>
  </div>;
}

function PullFindings({ pull, findings, selected, onSelect, saveReview }: {
  pull: FixturePull;
  findings: readonly FixtureFinding[];
  selected: FixtureFinding;
  onSelect: (fingerprint: string) => void;
  saveReview: ReturnType<typeof useFixtureWorkspace>['saveReview'];
}) {
  const [saved, setSaved] = useState('');
  const file = pull.files.find(item => item.path === selected.path);
  const { rule } = selected;
  const submit = (status: ReviewStatus, reason?: string) => setSaved(saveReview(selected.fingerprint, status, reason)
    ? 'Decision saved in this browser.' : 'Saved for this session only. Browser storage is unavailable.');

  return <div className="ws-pull-findings">
    <nav className="ws-finding-list" aria-label="Findings in this pull request">
      <p className="ws-finding-list-head">{findings.length} findings · <span className="ws-mono">{selected.scanId}</span></p>
      <ul>{findings.map(finding => <li key={finding.fingerprint}>
        <button type="button" aria-current={finding.fingerprint === selected.fingerprint ? 'true' : undefined} onClick={() => { onSelect(finding.fingerprint); setSaved(''); }}>
          <span className="ws-list-title">{finding.rule.name}</span>
          <span className="ws-row-meta ws-mono ws-break">{finding.path}:{finding.line}</span>
          <span className="ws-finding-list-tags"><Severity severity={finding.severity} /><ReviewLabel status={finding.review.status} /></span>
        </button>
      </li>)}</ul>
    </nav>

    <article className="ws-pull-detail" aria-labelledby="pull-finding-title">
      <header className="ws-pull-detail-head">
        <h2 id="pull-finding-title">{rule.name}</h2>
        <p className="ws-muted">{rule.summary}</p>
        <div className="ws-chip-row">
          <Severity severity={selected.severity} variant="emphasized" />
          <span className="ws-chip ws-mono">{rule.cwe}</span>
          <span className="ws-chip ws-mono">{selected.path}:{selected.line}<CopyButton text={`${selected.path}:${selected.line}`} label="Copy location" iconOnly /></span>
        </div>
      </header>
      {file && <DiffView {...file} selected={selected.fingerprint} findingHref={id => `?${new URLSearchParams({ finding: id })}`} />}
      <div className="ws-pull-detail-foot">
        <p className="ws-muted">{rule.remediation} <span className="ws-tag">Advisory</span></p>
        <Link className="ws-button" to={findingHref(selected.scanId, selected.fingerprint)}>Open finding<ArrowRight size={14} aria-hidden="true" /></Link>
      </div>
    </article>

    <aside className="ws-pull-review" aria-label="Security review">
      <section className="ws-panel" aria-labelledby="pull-review-facts">
        <div className="ws-panel-head"><h2 id="pull-review-facts"><GitPullRequest size={16} aria-hidden="true" className="ws-panel-icon" />Security review</h2></div>
        <KeyValue className="ws-kv-panel" items={[
          { label: 'Severity', value: <Severity severity={selected.severity} /> },
          { label: 'Rule', value: <><span className="ws-mono">{rule.id}</span> · {rule.category}</> },
          { label: 'CWE', value: <span className="ws-mono">{rule.cwe}</span> },
          { label: 'Detection', value: 'Pattern match' },
          { label: 'Introduced', value: 'Added line in this pull request' },
          { label: 'Run', value: <Link to={scanHref(selected.scanId)} className="ws-mono">{selected.scanId}</Link> },
        ]} />
      </section>
      <ReviewDecision key={selected.fingerprint} mode="local" panel status={selected.review.status} notice={saved} onSave={submit} />
      <div className="ws-panel ws-side-activity">
        <ReviewActivity history={selected.review.history} reported={{ scanId: selected.scanId, at: pull.latest!.scan.startedAt }} panel limit={2} />
      </div>
    </aside>
  </div>;
}
