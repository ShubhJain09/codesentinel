import { SealCheck } from '@phosphor-icons/react';
import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { SEVERITY_LABEL, SEVERITY_ORDER } from '../../data/rules';
import { STATUS_LABEL, type ReviewStatus } from '../../lib/store';
import { useFixtureWorkspace, type FixtureFinding } from '../workspace/fixture';
import { EmptyState, queueTrail, SearchField, SelectField, Tabs, type QueueTrail } from '../workspace/ui';
import { FindingTable } from './shared';

let lastQueueEntry: QueueTrail | undefined;

const filterKeys = ['q', 'severity', 'status', 'repository', 'scan'] as const;

function matches(finding: FixtureFinding, query: URLSearchParams, ignore?: string) {
  for (const [param, value] of [
    ['severity', finding.severity], ['status', finding.review.status], ['repository', finding.repo], ['scan', finding.scanId],
  ] as const) {
    if (param === ignore) continue;
    const filter = query.get(param);
    if (filter && filter !== value) return false;
  }
  const search = query.get('q')?.trim().toLowerCase();
  return !search || `${finding.rule.name} ${finding.rule.id} ${finding.path} ${finding.repo} ${finding.prNumber}`.toLowerCase().includes(search);
}

export function Findings() {
  const { findings, reports, repositories } = useFixtureWorkspace();
  const [query, setQuery] = useSearchParams();
  const location = useLocation();
  const navigationType = useNavigationType();
  const searchRef = useRef<HTMLInputElement>(null);
  const sort = query.get('sort') === 'newest' ? 'newest' : 'severity';
  const startedAt = new Map(reports.map(report => [report.scan.id, report.scan.startedAt]));
  const visible = findings.filter(finding => matches(finding, query)).sort((a, b) => sort === 'newest'
    ? (startedAt.get(b.scanId) ?? '').localeCompare(startedAt.get(a.scanId) ?? '') || SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)
    : SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || (startedAt.get(b.scanId) ?? '').localeCompare(startedAt.get(a.scanId) ?? ''));
  const active = filterKeys.some(key => query.get(key));
  const status = (query.get('status') ?? '') as ReviewStatus | '';
  // Tab counts respect every other filter so they always describe what the tab will show.
  const scoped = findings.filter(finding => matches(finding, query, 'status'));
  const tabs = [
    { id: 'all' as const, label: 'All', count: scoped.length },
    ...(Object.keys(STATUS_LABEL) as ReviewStatus[]).map(value => ({ id: value, label: STATUS_LABEL[value], count: scoped.filter(finding => finding.review.status === value).length })),
  ];

  useEffect(() => {
    const trail = queueTrail(location.state) ?? (navigationType === 'POP' ? lastQueueEntry : undefined);
    if (!trail || trail.queueSearch !== location.search) return;
    lastQueueEntry = undefined;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(trail.queueFocus) ?? searchRef.current;
      target?.scrollIntoView({ block: 'nearest' });
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [location.search, location.state, navigationType]);

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(query);
    if (value) next.set(key, value);
    else next.delete(key);
    setQuery(next, { replace: true, state: null });
  };

  return <div className="cs-core-page ws-queue-page">
    <div className="cs-core-heading"><div><h1>Findings</h1><p>Findings from scans in this workspace. Open a case to inspect source evidence and record a decision.</p></div></div>
    <Tabs label="Review status" idBase="status" value={status || 'all'} onChange={value => update('status', value === 'all' ? '' : value)} tabs={tabs} />
    <section aria-label="Findings queue" role="tabpanel" id={`status-panel-${status || 'all'}`} aria-labelledby={`status-tab-${status || 'all'}`} className="ws-tab-panel">
      <div className="ws-toolbar" role="search" aria-label="Filter findings">
        <SearchField inputRef={searchRef} label="Search findings" placeholder="Search rules, IDs or paths…" value={query.get('q') ?? ''} onChange={value => update('q', value)} className="ws-toolbar-grow" />
        <SelectField label="Severity" allLabel="All severities" value={query.get('severity') ?? ''} onChange={value => update('severity', value)}
          options={SEVERITY_ORDER.filter(item => item !== 'info').map(item => ({ value: item, label: SEVERITY_LABEL[item] }))} />
        <SelectField label="Repository" allLabel="All repositories" value={query.get('repository') ?? ''} onChange={value => update('repository', value)}
          options={repositories.map(repository => ({ value: repository.name, label: repository.name }))} />
        <SelectField label="Scan" allLabel="All scans" value={query.get('scan') ?? ''} onChange={value => update('scan', value)}
          options={reports.filter(report => report.outcome.kind === 'findings').map(report => ({ value: report.scan.id, label: report.scan.id }))} />
        <SelectField label="Sort" allLabel="Sort: severity" value={sort === 'newest' ? 'newest' : ''} onChange={value => update('sort', value)}
          options={[{ value: 'newest', label: 'Sort: newest' }]} />
      </div>
      <div className="ws-results-bar">
        <span role="status">{visible.length} {visible.length === 1 ? 'finding' : 'findings'}{active ? ' match these filters' : ''}</span>
        {active && <button type="button" className="ws-text-button" onClick={() => setQuery(sort === 'newest' ? { sort } : {}, { replace: true, state: null })}>Clear filters</button>}
      </div>
      {visible.length ? <FindingTable findings={visible} reports={reports} label="Findings" search={location.search} onOpen={trail => { lastQueueEntry = trail; }} />
        : <EmptyState icon={<SealCheck size={22} />} title={active ? 'No findings match these filters' : 'No findings yet'}
          action={active ? undefined : <Link className="ws-button" to="/app/new-scan">Run a scan</Link>}>
          {active ? 'Try changing the filters or search terms.' : 'Run a sample pull request to see findings here.'}
        </EmptyState>}
    </section>
  </div>;
}
