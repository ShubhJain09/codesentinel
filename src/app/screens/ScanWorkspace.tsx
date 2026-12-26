import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { findingHref, scanHref, useFixtureWorkspace, type FixtureReport } from '../workspace/fixture';
import { Ledger, SeverityBars } from '../workspace/foundation';
import { executionLabel, reportLabel, Time } from '../workspace/ui';

const areas = [['/app/scans','Scan history'],['/app/new-scan','New scan'],['/app/scans/compare','Compare'],['/app/rules','Security rules']] as const;

export function ScanNav({hideNew=false}:{hideNew?:boolean}={}) {
  const { pathname } = useLocation();
  return <nav className="cs-subnav cs-scan-nav" aria-label="Scan workspace">{areas.filter(([to])=>!hideNew||to!=='/app/new-scan').map(([to,label])=>
    <Link key={to} to={to} aria-current={(pathname === to || (to==='/app/scans' && pathname.startsWith('/app/scans/') && !pathname.endsWith('/compare'))) ? 'page':undefined}>{label}</Link>)}</nav>;
}

export function CompareScans() {
  const { reports } = useFixtureWorkspace();
  const [query,setQuery]=useSearchParams();
  const head=reports.find(r=>r.scan.id===query.get('head')) ?? reports[0];
  const base=reports.find(r=>r.scan.id===query.get('base')) ?? reports.find(r=>r.scan.id!==head?.scan.id && r.pr.repo===head?.pr.repo);
  const comparable=Boolean(base && head && base.scan.id!==head.scan.id && base.pr.repo===head.pr.repo &&
    base.pr.number===head.pr.number && base.outcome.kind!=='failed' && head.outcome.kind!=='failed' &&
    base.coverage.rulesetVersion===head.coverage.rulesetVersion);
  const options=(key:'base'|'head',value:string)=>setQuery(prev=>{
    const next=new URLSearchParams(prev);
    if(value) next.set(key,value); else next.delete(key);
    return next;
  },{replace:true});
  const before = new Set(base?.findings.map(f=>f.fingerprint));
  const after = new Set(head?.findings.map(f=>f.fingerprint));
  const groups = [
    { title:'New matches', records:head?.findings.filter(f=>!before.has(f.fingerprint)) ?? [] },
    { title:'Recurring matches', records:head?.findings.filter(f=>before.has(f.fingerprint)) ?? [] },
    { title:'Not matched in the newer run', records:base?.findings.filter(f=>!after.has(f.fingerprint)) ?? [] },
  ];
  return <div className="cs-core-page"><ScanNav /><div className="cs-core-heading"><div><h1>Compare scans</h1>
    <p>Compare rule matches from two completed runs of the same sample pull request and ruleset.</p></div></div>
    <div className="cs-core-toolbar">{([['base','Baseline scan',base],['head','Newer scan',head]] as const).map(([id,label,record]) => <label key={id} className="cs-compare-select">
      <span>{label}</span><select className="cs-core-select" value={record?.scan.id ?? ''} onChange={event=>options(id,event.currentTarget.value)}>
        <option value="">Choose a scan</option>{reports.map(r=><option key={r.scan.id} value={r.scan.id}>{r.scan.id} · {r.pr.repo} #{r.pr.number}</option>)}</select></label>)}</div>
    <div className="cs-compare-grid">{[base,head].map((r,i)=>r && <section className="cs-core-panel" key={i}>
      <h2><Link to={scanHref(r.scan.id)}>{r.scan.id}</Link></h2><Ledger items={[
        {label:'Execution',value:executionLabel(r)},{label:'Outcome',value:reportLabel(r)},
        {label:'Coverage',value:`${r.coverage.filesScanned}/${r.coverage.filesChanged} files`},{label:'Started',value:<Time iso={r.scan.startedAt} />},
      ]} /></section>)}</div>
    {comparable ? <div className="cs-compare-grid cs-compare-matches">{groups.map(({title,records})=><section className="cs-core-panel" key={title}><h2>{title} · {records.length}</h2>
      <ul>{records.map(f=><li key={f.fingerprint}><SeverityBars severity={f.severity} label /> <Link to={findingHref(f.scanId,f.fingerprint)}>{f.rule.name}</Link></li>)}</ul>
      {!records.length && <p className="ws-muted">None in this comparison.</p>}</section>)}</div>
      : <p className="cs-core-message" role="status">Select two distinct completed runs of the same pull request to compare matches. Other runs can be inspected separately above.</p>}
  </div>;
}

function download(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], {type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function ReportExports({ report }: { report: FixtureReport }) {
  const workspace = useFixtureWorkspace();
  const rows = report.findings.map(f => ({
    fingerprint: f.fingerprint, rule: f.rule.id, severity: f.severity, path: f.path, line: f.line,
    evidence: workspace.getFinding(f.scanId,f.fingerprint)?.selected.displayText ?? '', review: f.review.status,
  }));
  const csvCell = (value: string | number) => {
    const text=String(value);
    return '"'+(/^[\s]*[=+\-@]/.test(text) ? "'"+text:text).replaceAll('"','""')+'"';
  };
  const json = () => download(`${report.scan.id}.json`, JSON.stringify({
    scan: report.scan.id, origin:report.scan.origin, repo: report.pr.repo, pull: report.pr.number,
    startedAt:report.scan.startedAt, finishedAt:report.scan.finishedAt??null,
    execution: executionLabel(report), outcome: report.outcome.kind, coverage: report.coverage, findings:rows,
  },null,2),'application/json');
  const csv = () => download(`${report.scan.id}.csv`,
    ['fingerprint,rule,severity,path,line,evidence,review',...rows.map(row=>Object.values(row).map(csvCell).join(','))].join('\r\n'), 'text/csv');
  return <div className="cs-report-export"><button className="cs-button" type="button" onClick={json}>Export JSON</button>
    <button className="cs-button" type="button" onClick={csv}>Export CSV</button></div>;
}
