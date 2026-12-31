import { ArrowLeft, ChevronLeft, ChevronRight, Search, WrapText } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { CharacterAvatar } from './character/Character';
import { SEVERITY_LABEL, SEVERITY_ORDER, type Severity } from '../data/rules';
import { STATUS_LABEL, type ReviewStatus } from '../lib/store';
import { CopyButton, Syntax } from './workspace/Evidence';
import { findingHref, pullHref, repoHref, scanHref, useFixtureWorkspace, type DisplayHunk, type DisplayLine, type FixtureFinding } from './workspace/fixture';
import { DecisionLabel, Ledger, SeverityBars } from './workspace/foundation';
import { DockedReviewDecision } from './workspace/Review';
import { NotFound, executionLabel, queueTrail, reportLabel, Tabs, Time } from './workspace/ui';

type FindingTab = 'evidence' | 'diff' | 'scan' | 'history';
type StatusGroup = 'open' | 'in_review' | 'decided' | 'all';
type Workspace = ReturnType<typeof useFixtureWorkspace>;
type Entry = NonNullable<ReturnType<Workspace['getFinding']>>;

function belongsTo(status: ReviewStatus, group: StatusGroup) {
  if (group === 'all') return true;
  if (group === 'decided') return status === 'resolved' || status === 'accepted_risk';
  return status === group;
}

const statusGroups = [
  ['open', 'Open'], ['in_review', 'In review'], ['decided', 'Decided'], ['all', 'All'],
] as const;

function CaseList({ entries, current, trail }: {
  entries: readonly FixtureFinding[];
  current: FixtureFinding;
  trail: ReturnType<typeof queueTrail>;
}) {
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState<Severity>();
  const [group, setGroup] = useState<StatusGroup>(belongsTo(current.review.status, 'open') ? 'open' : 'all');
  const term = search.trim().toLowerCase();
  const filtered = entries.filter(finding =>
    (!severity || finding.severity === severity) &&
    `${finding.rule.name} ${finding.rule.id} ${finding.path} ${finding.repo} ${finding.fingerprint}`.toLowerCase().includes(term),
  );
  const shown = filtered.filter(f => belongsTo(f.review.status, group));

  return <aside className="cs-case-list" aria-labelledby="cs-case-list-title">
    <div className="cs-case-list-controls">
      <div className="cs-case-list-heading"><h2 id="cs-case-list-title">Findings</h2><span role="status">{shown.length} shown</span></div>
      <label className="cs-list-search">
        <Search size={14} aria-hidden="true" /><span className="visually-hidden">Search title, rule or path</span>
        <input type="search" placeholder="Search title, rule or path" value={search} onChange={event => setSearch(event.currentTarget.value)} />
      </label>
      <div className="cs-severity-filters" role="group" aria-label="Filter by severity">
        <button type="button" aria-pressed={severity === undefined} onClick={() => setSeverity(undefined)}>All<span className="visually-hidden"> severities</span></button>
        {SEVERITY_ORDER.filter(level => level !== 'info' || entries.some(f => f.severity === 'info')).map(level => <button key={level} type="button" aria-pressed={severity === level} onClick={() => setSeverity(level)}>
          <SeverityBars severity={level} label />
        </button>)}
      </div>
      <div className="cs-list-status" role="group" aria-label="Filter by review status">
        {statusGroups.map(([value, label]) => <button type="button" key={value} aria-pressed={group === value} onClick={() => setGroup(value)}>
          {label} <span>{filtered.filter(f => belongsTo(f.review.status, value)).length}</span>
        </button>)}
      </div>
    </div>
    <div className="cs-case-rows">
      {shown.map(f => <Link key={`${f.scanId}-${f.fingerprint}`} to={findingHref(f.scanId, f.fingerprint)} state={trail}
        className="cs-case-row" aria-current={f.scanId === current.scanId && f.fingerprint === current.fingerprint ? 'page' : undefined}>
        <SeverityBars severity={f.severity} /><span className="visually-hidden">{SEVERITY_LABEL[f.severity]} severity. </span>
        <div><strong>{f.rule.name}</strong>
          <p className="cs-row-path" title={`${f.path}:${f.line}`}>{f.path}:{f.line}</p>
          <p className="cs-row-meta"><code>{f.rule.id}</code><DecisionLabel status={f.review.status} />{f.repo}</p>
        </div>
      </Link>)}
      {shown.length === 0 && <p className="cs-list-empty">No findings match these filters.</p>}
    </div>
  </aside>;
}

const LINE_KIND_LABEL: Record<DisplayLine['kind'], string> = { add: 'Added line', del: 'Removed line', ctx: 'Context line' };

function EvidenceWindow({ entry, diff }: { entry: Entry; diff: boolean }) {
  const [wrap, setWrap] = useState(false);
  const { selected, hunks, finding, file, report } = entry;
  const hunk = hunks.find(part => part.lines.includes(selected));
  const source = hunk?.lines.filter(line => line.kind !== 'del') ?? [];
  const focalIndex = source.indexOf(selected);
  const windowLines = source.slice(Math.max(0, focalIndex - 5), focalIndex + 6);
  const rows: readonly DisplayHunk[] = diff ? hunks : [{ header: '', lines: windowLines }];

  const showLine = (line: DisplayLine) => {
    const marked = line.occurrences.find(occurrence => occurrence.id === finding.fingerprint);
    return <div className="cs-code-line" data-kind={line.kind} data-flagged={Boolean(marked)} key={line.id}>
      <span aria-hidden="true" />
      <span className="cs-gutter" aria-hidden="true">{diff ? line.oldNo : ''}</span>
      <span className="cs-gutter"><span className="visually-hidden">{LINE_KIND_LABEL[line.kind]}{diff && line.oldNo !== null ? `, old line ${line.oldNo}` : ''}{line.newNo !== null ? `, new line ${line.newNo}` : ''}. </span>{line.newNo ?? <span aria-hidden="true">{line.oldNo}</span>}</span>
      <span className="cs-code-sign" aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}</span>
      <code>{marked && <span className="visually-hidden">Flagged evidence. </span>}
        <Syntax text={line.displayText} ranges={marked?.ranges ?? []} />
        {diff && line.occurrences.filter(occurrence => occurrence.id !== finding.fingerprint).map(occurrence =>
          <Link key={occurrence.id} className="cs-line-link" to={`${findingHref(finding.scanId, occurrence.id)}?tab=diff`}
            aria-label={`Open finding: ${occurrence.title}`}>↗</Link>,
        )}
      </code>
    </div>;
  };

  return <section className="cs-code-card" aria-label={diff ? 'File diff' : 'Source evidence'}>
    <header><span>{file.path}</span><div className="cs-code-tools">
      <span title="The local fixture does not record a commit SHA">{report.pr.branch}</span>
      <button type="button" className="cs-icon-button" aria-label="Wrap lines" title="Wrap lines" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
        <WrapText size={14} aria-hidden="true" />
      </button>
      <CopyButton text={selected.displayText} label="Copy flagged line" iconOnly />
    </div></header>
    <div className="cs-code-scroll" data-wrap={wrap} tabIndex={0} role="region" aria-label={diff ? 'Scrollable file diff' : 'Scrollable source evidence'}>
      <div className="cs-code-grid">
        {rows.map(hunk => <Fragment key={hunk.lines[0]?.id ?? hunk.header}>
          {diff && <div className="cs-hunk">{hunk.header}</div>}
          {hunk.lines.map(showLine)}
        </Fragment>)}
      </div>
    </div>
  </section>;
}

export function Finding() {
  const { scanId = '', fp = '' } = useParams();
  const location = useLocation();
  const workspace = useFixtureWorkspace();
  const entry = workspace.getFinding(scanId, fp);
  if (!entry) return <NotFound title="Finding unavailable" description="This finding may belong to a scan run in a different browser." />;

  const entries = [...workspace.findings].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const trail = queueTrail(location.state);
  return <div className="cs-investigation">
    <CaseList entries={entries} current={entry.finding} trail={trail} />
    <FindingView key={`${scanId}-${fp}`} entry={entry} saveReview={workspace.saveReview} trail={trail} />
  </div>;
}

const knownTabs: readonly FindingTab[] = ['evidence', 'diff', 'scan', 'history'];

function FindingView({ entry, saveReview, trail }: {
  entry: Entry;
  saveReview: Workspace['saveReview'];
  trail: ReturnType<typeof queueTrail>;
}) {
  const { finding, report, selected, file } = entry;
  const { scan, pr, coverage } = report;
  const { rule, review, fingerprint } = finding;
  const location = useLocation();
  const [query, setQuery] = useSearchParams();
  const requested = query.get('tab') as FindingTab | null;
  const tab = requested && knownTabs.includes(requested) ? requested : 'evidence';
  const [saved, setSaved] = useState('');
  const [copyNotice, setCopyNotice] = useState('');

  useEffect(() => {
    if (!copyNotice) return;
    const timeout = window.setTimeout(() => setCopyNotice(''), 4200);
    return () => window.clearTimeout(timeout);
  }, [copyNotice]);

  function setTab(value: FindingTab) {
    const params = new URLSearchParams(query);
    if (value === 'evidence') params.delete('tab');
    else params.set('tab', value);
    setQuery(params, { replace: true, state: location.state });
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopyNotice('Link copied.');
    } catch {
      setCopyNotice('Clipboard unavailable. Copy the link from the address bar.');
    }
  }

  const ruleUrl = `/app/rules?${new URLSearchParams({ rule: rule.id })}`;
  const toolContext = new URLSearchParams({ repo: pr.repo, branch: pr.branch, file: file.path, scan: scan.id, finding: fingerprint });
  const detectiveUrl = `/app/detective?${toolContext}`;
  const exactMatch = selected.occurrences.find(item => item.id === fingerprint)?.ranges[0];
  const matchedText = exactMatch && selected.displayText.slice(exactMatch.start, exactMatch.end);
  const index = report.findings.indexOf(finding);
  const previous = report.findings[index - 1];
  const next = report.findings[index + 1];
  const rationale = rule.why.startsWith(rule.summary) ? rule.why.slice(rule.summary.length).trim() : rule.why;
  const tabs = [
    { id: 'evidence', label: 'Evidence' }, { id: 'diff', label: 'Diff' },
    { id: 'scan', label: 'Scan context' }, { id: 'history', label: `Activity · ${review.history.length + 1}` },
  ] satisfies { id: FindingTab; label: string }[];

  return <div className="cs-case">
    <div className="cs-case-scroll">
      <div className="cs-case-content">
        <div className="cs-case-top">
          <span className="cs-case-folder" title={`Finding fingerprint: ${fingerprint}`}>CASE {fingerprint}</span>
          <div className="cs-case-pager" role="group" aria-label="Findings in this scan">
            <Link className={`cs-queue-return${trail ? ' cs-trail-return' : ''}`} to={{ pathname: '/app/findings', search: trail?.queueSearch ?? '' }} state={trail}
              aria-label="Back to findings" title="Back to findings"><ArrowLeft size={14} aria-hidden="true" /></Link>
            {previous ? <Link className="cs-icon-button" to={findingHref(scan.id, previous.fingerprint)} state={trail} aria-label="Previous finding"><ChevronLeft size={13} aria-hidden="true" /></Link>
              : <button type="button" className="cs-icon-button" disabled aria-label="Previous finding"><ChevronLeft size={13} aria-hidden="true" /></button>}
            <span>{index + 1} of {report.findings.length}</span>
            {next ? <Link className="cs-icon-button" to={findingHref(scan.id, next.fingerprint)} state={trail} aria-label="Next finding"><ChevronRight size={13} aria-hidden="true" /></Link>
              : <button type="button" className="cs-icon-button" disabled aria-label="Next finding"><ChevronRight size={13} aria-hidden="true" /></button>}
          </div>
        </div>

        <header className="cs-case-card">
          <h1>{rule.name}</h1>
          <p>{rule.summary}</p>
          <div className="cs-case-meta">
            <span className="cs-case-severity"><SeverityBars severity={finding.severity} label /></span>
            <DecisionLabel status={review.status} />
            <code>{rule.cwe}</code><span>{rule.category}</span>
            <Link to={pullHref(pr.repo, pr.number)}>{pr.repo} #{pr.number}</Link>
            <span>Detected <Time iso={scan.startedAt} /> · {scan.id}</span>
          </div>
          <div className="cs-case-actions">
            <Link className="cs-button cs-with-portrait" to={detectiveUrl}><CharacterAvatar className="cs-detective-portrait" />Investigate with Detective</Link>
            <Link className="cs-button" to={`/app/studio?${toolContext}`}>Open in Studio</Link>
            <button type="button" className="cs-button cs-button-quiet" onClick={() => void copyLink()}>Copy link</button>
          </div>
        </header>

        <Tabs label="Finding detail" tabs={tabs} idBase="finding-v21" value={tab} onChange={setTab} />
        {tabs.map(({ id }) => <div key={id} id={`finding-v21-panel-${id}`} hidden={tab !== id} role="tabpanel" aria-labelledby={`finding-v21-tab-${id}`} tabIndex={0}>
          {tab === id && <>
            {(id === 'evidence' || id === 'diff') && <EvidenceWindow entry={entry} diff={id === 'diff'} />}
            {id === 'evidence' && <>
              <div className="cs-evidence-facts">
                <section aria-labelledby="cs-ledger-title">
                  <div className="cs-section-heading"><h2 id="cs-ledger-title">Evidence ledger</h2><Link to={ruleUrl}>Rule details →</Link></div>
                  <Ledger items={[
                    { label: 'Matched text', value: matchedText ? <code>{matchedText}</code> : 'Line match' },
                    { label: 'Location', value: <code title={file.path}>{file.path.split('/').at(-1)}:{finding.line}</code> },
                    { label: 'Rule', value: <><code>{rule.id}</code> · {rule.category} · {rule.cwe}</> },
                    { label: 'Detection', value: 'Pattern match on an added line' },
                    { label: 'Pinned revision', value: 'Unavailable for local fixture' },
                    { label: 'Redaction', value: rule.redactMatch ? 'Secret masked' : 'Applied where required' },
                  ]} />
                </section>
                <section className="cs-risk-copy" aria-labelledby="cs-risk-title">
                  <h2 id="cs-risk-title">Why this may be risky</h2>
                  <p>{rationale} {rule.impact}</p>
                  <p className="cs-evidence-note">The scanner reports a pattern match on an added line. Exploitability requires further review.</p>
                </section>
              </div>

              <section className="cs-suggestion" aria-labelledby="cs-suggestion-title">
                <div className="cs-section-heading">
                  <h2 id="cs-suggestion-title">Suggested correction</h2><span className="cs-advisory">Advisory · not applied</span>
                  <CopyButton label="Copy suggested line" text={rule.safer.after} iconOnly />
                </div>
                <p>{rule.remediation}</p>
                <div className="cs-suggest-code" tabIndex={0} role="region" aria-label="Advisory before and after code example">
                  <div data-kind="del"><span aria-hidden="true">−</span><span className="visually-hidden">Before: </span><code><Syntax text={rule.safer.before} /></code></div>
                  <div data-kind="add"><span aria-hidden="true">+</span><span className="visually-hidden">Suggested: </span><code><Syntax text={rule.safer.after} /></code></div>
                </div>
                <details><summary>Rule details and known limitations</summary>
                  <p>{rule.matches}</p><ul>{rule.limitations.map(item => <li key={item}>{item}</li>)}</ul>
                </details>
              </section>

              <section className="cs-detective-panel" aria-labelledby="cs-detective-title">
                <div><CharacterAvatar className="cs-detective-portrait" /><div><h2 id="cs-detective-title">Detective investigation</h2><p>Investigate this scanner finding in a simulated conversation.</p></div>
                  <Link className="cs-button cs-button-primary" to={detectiveUrl}>Open Detective</Link>
                </div>
                <p>Detective requires an AI service. The evidence on this page comes from the deterministic scanner.</p>
              </section>
            </>}
            {id === 'scan' && <section className="cs-scan-ledger" aria-label="Scan context"><Ledger items={[
              { label: 'Scan', value: <><Link to={scanHref(scan.id)}>{scan.id}</Link> · {scan.origin === 'sample' ? 'Sample record' : 'Local run'}</> },
              { label: 'Execution', value: executionLabel(report) },
              { label: 'Outcome', value: reportLabel(report) },
              { label: 'Engine', value: 'Highlight browser scanner' },
              { label: 'Ruleset', value: <code>{coverage.rulesetVersion}</code> },
              { label: 'Coverage', value: `${coverage.filesScanned} of ${coverage.filesChanged} changed files · ${coverage.linesScanned} added lines` },
              { label: 'Outside scope', value: 'Context, removed lines and unsupported files' },
              { label: 'Repository', value: <Link to={repoHref(pr.repo)}>{pr.repo}</Link> },
              { label: 'Pull request', value: <Link to={pullHref(pr.repo, pr.number)}>#{pr.number} · {pr.title}</Link> },
              { label: 'Branch', value: <code>{pr.branch} → {pr.base}</code> },
              { label: 'Author', value: pr.author },
              { label: 'Scan started', value: <Time iso={scan.startedAt} /> },
              { label: 'Review', value: <DecisionLabel status={review.status} /> },
            ]} /></section>}
            {id === 'history' && <ol className="cs-activity" aria-label="Finding activity">
              {[...review.history].reverse().map((event, index) => <li key={`${event.at}-${index}`}>
                <strong>{event.actor}</strong> set status to {STATUS_LABEL[event.status]}
                {event.reason && <blockquote>{event.reason}</blockquote>}
                <p><Time iso={event.at} /></p>
              </li>)}
              <li><Link to={scanHref(scan.id)}>{scan.id}</Link> reported this finding on <code>{pr.branch}</code>
                <p><Time iso={scan.startedAt} /> · Highlight browser scanner</p>
              </li>
            </ol>}
          </>}
        </div>)}
      </div>
    </div>
    <DockedReviewDecision status={review.status} notice={saved} onSave={(status, reason) => {
      setSaved(saveReview(fingerprint, status, reason)
        ? 'Decision saved in this browser.' : 'Saved for this session. Browser storage is unavailable.');
    }} />
    <div className={copyNotice ? 'cs-toast' : 'visually-hidden'} role="status">{copyNotice}</div>
  </div>;
}
