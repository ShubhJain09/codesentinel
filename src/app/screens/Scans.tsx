import { useEffect, useRef, useState } from 'react';
import { clearLocalScans } from '../../lib/store';
import { Play } from '@phosphor-icons/react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { getRule, SEVERITY_LABEL, SEVERITY_ORDER } from '../../data/rules';
import { countBySeverity, findingHref, pullHref, repoHref, useFixtureWorkspace, type FixtureReport } from '../workspace/fixture';
import { DiffStat } from '../workspace/Evidence';
import {
  NotFound, Breadcrumbs, EmptyState, executionLabel, Panel, pendingReview, reportLabel, ScanStatus, SearchField, SelectField,
  SeverityIcon, Tabs, Time,
} from '../workspace/ui';
import { FindingTable, ScanTable } from './shared';
import { ReportExports, ScanNav } from './ScanWorkspace';
import { Confirmation, DecisionLabel, SeverityBars } from '../workspace/foundation';

export function Scans() {
  const { reports, repositories } = useFixtureWorkspace();
  const [query, setQuery] = useSearchParams();
  const [clearing,setClearing]=useState(false);
  const [notice,setNotice]=useState('');
  const noticeRef=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{if(notice) noticeRef.current?.focus();},[notice]);
  const outcome = query.get('outcome') ?? '';
  const repository = query.get('repository') ?? '';
  const term = query.get('q') ?? '';
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(query);
    if (value) next.set(key, value);
    else next.delete(key);
    setQuery(next, { replace: true });
  };
  const visible = reports.filter(report => (!outcome || report.outcome.kind === outcome) && (!repository || report.pr.repo === repository) &&
    `${report.scan.id} ${report.pr.title} ${report.pr.branch} ${report.pr.repo}`.toLowerCase().includes(term.trim().toLowerCase()));
  return <div className="cs-core-page cs-scans-page"><ScanNav />
    <div className="cs-core-heading"><div><h1>Scans</h1><p>Each scan records execution, outcome and coverage separately. “No rule matched” means no configured rule matched the checked lines.</p></div>
      <div className="cs-report-export"><Link className="cs-button" to="/app/scans/compare">Compare</Link><Link className="cs-button cs-button-primary" to="/app/new-scan"><Play size={15} aria-hidden="true" />New scan</Link></div></div>
    <div className="cs-core-toolbar" role="search" aria-label="Filter scans">
      <SearchField label="Search scans" placeholder="Search scan, branch or pull request" value={term} onChange={value=>update('q',value)} />
      <SelectField label="Repository" allLabel="All repositories" value={repository} onChange={value => update('repository', value)}
        options={repositories.map(item => ({ value: item.name, label: item.name }))} />
      <SelectField label="Scan outcome" allLabel="Any outcome" value={outcome} onChange={value=>update('outcome',value)}
        options={[{value:'findings',label:'Findings'},{value:'clean',label:'No rule matched'},{value:'failed',label:'Failed'}]} />
      {(outcome || repository || term) && <button type="button" className="ws-button ws-button-ghost" onClick={() => setQuery({}, { replace: true })}>Clear</button>}
      <span className="ws-toolbar-note" role="status">{visible.length} of {reports.length} runs</span>
    </div>
    {visible.length ? <ScanTable reports={visible} label="Scan history" />
      : <EmptyState title="No runs match these filters" action={<button type="button" className="ws-text-button" onClick={() => setQuery({}, { replace: true })}>Clear filters</button>} />}
    {reports.some(report=>report.scan.origin==='local')&&<div className="cs-report-export">
      <button className="cs-button" type="button" onClick={()=>{setClearing(true);setNotice('');}}>Clear local scan runs</button>
    </div>}
    {clearing&&<Confirmation title="Clear local sample runs?"
      description="Remove recorded sample runs from this browser. Built-in runs, decisions and preferences stay available."
      confirmLabel="Confirm clear" onCancel={()=>setClearing(false)} onConfirm={()=>{
        setNotice(clearLocalScans()?'Local scan runs cleared.':'Runs cleared in this tab. Browser storage is unavailable.');
        setClearing(false);
      }}/>}
    {notice&&<p role="status" tabIndex={-1} ref={noticeRef}>{notice}</p>}
  </div>;
}

type ReportTab = 'summary' | 'findings' | 'coverage';
const reportTabs: readonly ReportTab[] = ['summary', 'findings', 'coverage'];

export function ScanReport() {
  const { scanId } = useParams();
  const { reports } = useFixtureWorkspace();
  const location = useLocation();
  const [query, setQuery] = useSearchParams();
  const report = reports.find(item => item.scan.id === scanId);
  if (!report) return <NotFound title="Scan unavailable" description="This run may belong to a different browser." />;
  const requested = query.get('tab') as ReportTab | null;
  const tab: ReportTab = requested && reportTabs.includes(requested) ? requested : 'summary';
  const setTab = (value: ReportTab) => {
    const next = new URLSearchParams(query);
    if (value === 'summary') next.delete('tab');
    else next.set('tab', value);
    setQuery(next, { replace: true, state: location.state });
  };
  const { scan, pr, findings, coverage, outcome } = report;
  const reviewed = findings.filter(finding => !pendingReview(finding.review.status)).length;
  const first = findings.find(finding => pendingReview(finding.review.status));
  const failed = outcome.kind === 'failed';

  const previous=reports.find(item=>item.scan.startedAt<=scan.startedAt&&item.scan.id!==scan.id&&item.pr.repo===pr.repo&&item.pr.number===pr.number&&
    item.outcome.kind!=='failed'&&item.coverage.rulesetVersion===coverage.rulesetVersion);
  const before=new Set(previous?.findings.map(f=>f.fingerprint));
  const filters=new URLSearchParams({head:scan.id,...(previous?{base:previous.scan.id}:{})});
  const title=failed?'The scan stopped before its rules ran':outcome.kind==='clean'?'No configured rule matched the checked scope':`${reviewed} of ${findings.length} reviewed`;
  return <div className="cs-core-page cs-scans-page cs-report"><ScanNav />
    <Breadcrumbs items={[{label:'Scans',to:'/app/scans'},{label:scan.id,mono:true}]} />
    <header className="cs-scan-report-head">
      <h1>{pr.title}</h1>
      <p><Link to={repoHref(pr.repo)}>{pr.repo}</Link><Link to={pullHref(pr.repo,pr.number)}>Pull request #{pr.number} · <code>{pr.branch}</code></Link><Time iso={scan.startedAt}/></p>
      <p>Highlight browser scanner · {coverage.rulesetVersion} · {scan.origin==='sample'?'Bundled sample record':'Local run'}</p>
      <div className="cs-report-export"><ReportExports report={report}/>
        <Link className="cs-button" to={`/app/scans/compare?${filters}`}>Compare</Link>
        <Link className="cs-button" to={`/app/new-scan?${new URLSearchParams({repo:pr.repo,pr:String(pr.number)})}`}>Run again</Link>
        {first&&<Link className="cs-button" to={findingHref(scan.id,first.fingerprint)}>Start review</Link>}
      </div>
    </header>
    <div className="cs-scan-status-board" aria-label="Run summary">
      {[
        ['Execution',executionLabel(report),'Highlight browser scanner'],
        ['Outcome',reportLabel(report),failed?'No results produced':`${findings.length} rule matches`],
        ['Coverage',`${coverage.filesScanned} of ${coverage.filesChanged} files`,`${coverage.linesScanned} added lines evaluated`],
        ['Review',findings.length?`${reviewed} of ${findings.length} decided`:'Nothing to review','Human decisions in Findings'],
      ].map(([label,value,info])=><section key={label}><h2>{label}</h2><strong>{value}</strong><p>{info}</p></section>)}
    </div>
    <Tabs label="Report sections" idBase="report" value={tab} onChange={setTab} tabs={[
      { id: 'summary', label: 'Summary' },
      { id: 'findings', label: 'Findings', count: findings.length },
      { id: 'coverage', label: 'Coverage', count: report.files.length },
    ]} />
    <div role="tabpanel" id={`report-panel-${tab}`} aria-labelledby={`report-tab-${tab}`} className="ws-tab-panel">
      {tab === 'summary' && <>
        <div className="cs-scan-summary"><h2>{title}</h2>
          <p>{failed?outcome.reason:outcome.kind==='clean'?'This result applies to the checked lines and rules. It is not a security guarantee.':'Decisions are recorded separately from the scan result.'}</p></div>
        {findings.length>0&&<ul className="cs-scan-finding-list" aria-label="Report findings">{findings.map(f=><li key={f.fingerprint}>
          <SeverityBars severity={f.severity}/><span><Link to={findingHref(scan.id,f.fingerprint)}>{f.rule.name}</Link><code>{f.path}:{f.line} · {f.rule.id}</code></span>
          <span className="cs-core-tag">{previous?(before.has(f.fingerprint)?'Recurring':'New'):'Baseline'}</span><DecisionLabel status={f.review.status}/>
        </li>)}</ul>}
        <div className="cs-compare-grid cs-report-timeline"><section className="cs-core-panel"><h2>Coverage</h2><p>{coverage.filesScanned} of {coverage.filesChanged} changed files · {coverage.linesScanned} added lines</p>
          <Link className="cs-button" to="?tab=coverage">Inspect files</Link></section>
          <section className="cs-core-panel"><h2>Timeline</h2><p><Time iso={scan.startedAt}/> · Scan requested</p><p>{scan.finishedAt&&<><Time iso={scan.finishedAt}/> · </>}{executionLabel(report)}</p></section></div>
        {findings.length>0&&<details><summary>Counts by severity and rule</summary><ReportBreakdown report={report}/></details>}
      </>}

      {tab === 'findings' && (findings.length
        ? <FindingTable findings={findings} reports={reports} label={`Findings in ${scan.id}`} repository={false} detected={false} />
        : <EmptyState title={failed ? 'No findings were produced' : 'No matches to review'}>
          {failed ? 'The scan stopped before its rules ran.' : 'This result covers only the checked changes and configured rules.'}
        </EmptyState>)}

      {tab === 'coverage' && <CoverageTable report={report} />}
    </div>
  </div>;
}

function ReportBreakdown({ report }: { report: FixtureReport }) {
  const counts = countBySeverity(report.findings);
  const peak = Math.max(...SEVERITY_ORDER.map(severity => counts[severity]));
  const byRule = [...new Set(report.findings.map(finding => finding.rule.id))].map(id => ({
    rule: getRule(id), count: report.findings.filter(finding => finding.rule.id === id).length,
  }));
  return <div className="ws-two-col">
    <Panel id="report-severity" title="By severity">
      <ul className="ws-hbars">{SEVERITY_ORDER.filter(severity => severity !== 'info').map(severity => <li key={severity}>
        <span className="ws-hbar-label"><SeverityIcon severity={severity} />{SEVERITY_LABEL[severity]}</span>
        <span className="ws-hbar-track" aria-hidden="true"><span className={`ws-hbar ws-sev-${severity}`} style={{ inlineSize: `${counts[severity] ? (counts[severity] / peak) * 100 : 0}%` }} /></span>
        <span className="ws-hbar-count">{counts[severity]}</span>
      </li>)}</ul>
    </Panel>
    <Panel id="report-rules" title="By rule">
      <ul className="ws-rule-counts">{byRule.map(({ rule, count }) => <li key={rule.id}>
        <Link to={`/app/rules?${new URLSearchParams({ rule: rule.id })}`}><span className="ws-mono ws-muted">{rule.id}</span>{rule.name}</Link>
        <span className="ws-hbar-count">{count}</span>
      </li>)}</ul>
    </Panel>
  </div>;
}

function CoverageTable({ report }: { report: FixtureReport }) {
  const failed = report.outcome.kind === 'failed';
  return <>
    {failed && <p className="ws-inline-note ws-inline-risk">The run failed on an ineligible file, so no file was checked.</p>}
    <div className="ws-table-frame">
      <table className="ws-dt ws-coverage-table" aria-label="Changed files and checked scope">
        <thead><tr><th scope="col">File</th><th scope="col">Change</th><th scope="col">Coverage</th><th scope="col" className="ws-num">Findings</th></tr></thead>
        <tbody>{report.files.map(file => <tr key={file.path}>
          <th scope="row"><span className="ws-mono ws-break">{file.path}</span>
            <span className="ws-row-meta">{file.status === 'added' ? 'New file' : file.status === 'binary' ? 'Binary file' : 'Modified'}</span></th>
          <td>{file.status === 'binary' ? <span className="ws-muted">—</span> : <DiffStat additions={file.additions} deletions={file.deletions} />}</td>
          <td>{!file.eligible ? <ScanStatus state="unsupported" label="Not scannable" detail="Unsupported file type" />
            : file.checked ? <ScanStatus state="covered" detail={`${file.additions} added lines`} />
            : <ScanStatus state="unscanned" label="Not checked" detail="Run stopped" />}</td>
          <td className="ws-num">{file.checked ? file.findings : '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="ws-page-foot">The prototype scanner checks only added lines in .js, .mjs, .cjs, .ts and .md files. Context and removed lines are not evaluated.</p>
  </>;
}
