import { ArrowRight, ArrowUpRight, ChevronDown, CircleCheck, CircleDashed, CircleX, CodeXml, FileSearch, FolderGit2, GitPullRequest, Layers, ScanSearch, Shield } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Character, CharacterMotionButton } from '../character/Character';
import { activityLabels, type Activity } from '../character/activity';
import { useScanActivity } from '../character/scanActivity';
import { demoScope, useDemo } from '../demo/state';
import { SEVERITY_LABEL, SEVERITY_ORDER } from '../../data/rules';
import { countBySeverity, findingHref, repoHref, scanHref, useFixtureWorkspace, type FixtureReport } from '../workspace/fixture';
import { executionLabel, pendingReview, reportLabel, Time } from '../workspace/ui';
import './core-v21.css';

const day = 86_400_000;
const dayLabel = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
export const overviewShades = ['#ecedee', '#b4b7bb', '#7c7f85', '#4a4c50', '#383a3e'];
const lastAcknowledgedScan=new Map<string,string>();
const filters = [['all', 'All'], ['findings', 'Findings'], ['failed', 'Failed']] as const;

function Outcome({ report }: { report: FixtureReport }) {
  const Icon = report.outcome.kind === 'findings' ? FileSearch : report.outcome.kind === 'failed' ? CircleX : CircleDashed;
  return <span className="cs-overview-outcome" data-outcome={report.outcome.kind}><Icon size={14} aria-hidden="true" />{reportLabel(report)}</span>;
}

function OverviewChart({ days, reports }: { days: number[]; reports: readonly FixtureReport[] }) {
  const detected = new Map<string, { at: number; finding: FixtureReport['findings'][number] }>();
  for (const report of [...reports].reverse()) {
    for (const finding of report.findings) {
      if (!detected.has(finding.fingerprint)) detected.set(finding.fingerprint, { at: Date.parse(report.scan.startedAt), finding });
    }
  }
  const series = days.map(date => {
    const byDay = [...detected.values()].filter(row => row.at < date + day);
    const pending = byDay.filter(({ finding }) => pendingReview(finding.review.history.findLast(event => Date.parse(event.at) < date + day)?.status ?? 'open'));
    return { total: byDay.length, open: pending.length };
  });
  const latest=series.at(-1)!;
  return <ActivityChart days={days} series={series} primary="Awaiting decision"
    label={'Findings history. '+latest.open+' awaiting a decision, '+latest.total+' detected by the last day.'}/>;
}

export function ActivityChart({days,series,label,primary}:{
  days:number[];series:{open:number;total:number}[];label:string;primary:string;
}) {
  const max = Math.max(3, Math.ceil(Math.max(...series.map(step => step.total)) / 3) * 3);
  const x = (i: number) => 24 + i / (days.length - 1) * 356;
  const y = (n: number) => 142 - n / max * 118;
  const points = (key: 'open' | 'total') => series.map((step, i) => `${x(i)},${y(step[key])}`).join(' ');
  return <svg className="cs-overview-chart" viewBox="0 0 400 176" role="img" aria-label={label}>
    <defs><linearGradient id="cs-overview-area" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#bbbfc4" stopOpacity=".14" /><stop offset="1" stopColor="#bbbfc4" stopOpacity="0" /></linearGradient></defs>
    {[0, max / 3, max * 2 / 3, max].map(t => <g key={t}><line x1="24" x2="380" y1={y(t)} y2={y(t)} stroke="#262729" /><text x="13" y={y(t) + 3} textAnchor="end">{t}</text></g>)}
    <polygon fill="url(#cs-overview-area)" points={`24,142 ${points('open')} 380,142`} />
    <polyline fill="none" stroke="#85888e" strokeDasharray="4 4" points={points('total')} />
    <polyline fill="none" stroke="#d4d6d9" points={points('open')} />
    {series.map((step, i) => <circle key={i} cx={x(i)} cy={y(step.open)} r="2.2" fill="#161719" stroke="#d4d6d9"><title>{dayLabel.format(days[i]!)} · {step.open} {primary.toLowerCase()}</title></circle>)}
    {days.map((date, i) => (i % Math.ceil(days.length / 7) === 0 || i === days.length - 1) && <text key={date} x={x(i)} y="156" textAnchor="middle">{dayLabel.format(date)}</text>)}
  </svg>;
}

export function Overview() {
  const { repositories, reports } = useFixtureWorkspace();
  const navigate = useNavigate();
  const account=useDemo();
  const name=account.profile.name.split(' ')[0];
  const now=new Date();
  const hour=now.getHours();
  const greeting=hour<12?'Good morning':hour<18?'Good afternoon':'Good evening';
  const [range, setRange] = useState(7);
  const [filter, setFilter] = useState<(typeof filters)[number][0]>('all');
  const [prompt, setPrompt] = useState('');
  const [composerFocused,setComposerFocused]=useState(false);
  const [paused,setPaused]=useState(false);
  const [reaction,setReaction]=useState<Activity>('idle');
  const scope=JSON.stringify([demoScope(),account.workspace]);
  const scanActivity=useScanActivity(scope);
  const [scanReaction,setScanReaction]=useState<Activity>('idle');
  const confirmed=useRef<string>(null);
  const head=reports[0];
  const lastReportAt=Date.parse(head?.scan.startedAt??'')||0;
  const scanEvent=scanActivity && scanActivity.at>=lastReportAt?scanActivity:undefined;
  const outcome=scanEvent?.status==='running'?undefined:scanEvent?.status??(head?.scan.origin==='local'?head.outcome.kind:undefined);
  const scannedAt=scanEvent?.at??lastReportAt;
  const scanRunning=scanEvent?.status==='running';

  useEffect(()=>{
    const key=String(scannedAt);
    const age=Date.now()-scannedAt;
    if (!outcome||age<0||age>60_000||lastAcknowledgedScan.get(scope)===key) return;
    lastAcknowledgedScan.set(scope,key);
    confirmed.current=scope;
    setScanReaction(outcome==='findings'?'risk':outcome==='failed'?'interrupted':'scanComplete');
  },[scope,outcome,scannedAt]);
  useEffect(()=>{
    if (scanReaction==='idle') return;
    const timeout=window.setTimeout(()=>setScanReaction('idle'),2050);
    return ()=>window.clearTimeout(timeout);
  },[scope,scanReaction]);
  const activity:Activity=scanRunning?'scanRunning':scanReaction!=='idle'&&confirmed.current===scope?scanReaction:
    reaction!=='idle'?reaction:composerFocused?'attention':'idle';
  useEffect(()=>{
    if (reaction==='idle') return;
    const timeout=window.setTimeout(()=>setReaction('idle'),2200);
    return ()=>window.clearTimeout(timeout);
  },[reaction]);
  const scanStatus=activity==='risk'?'Findings in latest scan':activity==='interrupted'?'Scan failed':activityLabels[activity];
  const latest = repositories.flatMap(repo => repo.pulls.flatMap(pr => pr.latest?.findings ?? []));
  const awaiting = latest.filter(finding => pendingReview(finding.review.status));
  const nextFinding=awaiting[0];
  const counts = countBySeverity(awaiting);
  const levels = SEVERITY_ORDER.filter(level => level !== 'info' || counts.info);
  const reference = Math.max(Date.parse(reports[0]?.scan.startedAt ?? now.toISOString()),
    ...latest.flatMap(finding => finding.review.history.map(event => Date.parse(event.at)).filter(Number.isFinite)));
  const end = Math.floor(reference / day) * day;
  const days = Array.from({ length: range }, (_, i) => end - (range - 1 - i) * day);
  const recent = reports.filter(report => Date.parse(report.scan.startedAt) >= days[0]!);
  const rows = recent.filter(report => filter === 'all' || report.outcome.kind === filter);
  const first = repositories[0];
  const context = first?.pulls[0]?.branch;
  const metrics = [
    { icon: Shield, title: 'Awaiting review', value: awaiting.length, href: '/app/findings' },
    { icon: Layers, title: 'Repositories', value: repositories.length, href: '/app/repositories' },
    { icon: ScanSearch, title: `Scans · ${range} days`, value: recent.length, href: '/app/scans' },
    { icon: GitPullRequest, title: 'Sample PRs', value: repositories.reduce((sum, repo) => sum + repo.pulls.length, 0), href: '/app/pulls' },
  ];
  let angle = 0;
  const stops = levels.flatMap((level, i) => {
    if (!counts[level]) return [];
    const start = angle;
    angle += counts[level] / awaiting.length * 360;
    return [`${overviewShades[i]} ${start}deg ${Math.max(start, angle - 2)}deg`, `#161719 ${Math.max(start, angle - 2)}deg ${angle}deg`];
  });
  return <div className="cs-overview">
    <section className="cs-overview-greeting">
      <div className="cs-overview-greeting-top">
        <div><p className="cs-overview-date">{now.toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'})}</p><h1>{greeting}, {name}.</h1>
          <p className="cs-overview-intro">{nextFinding ? <><Link className="cs-overview-finding" to={findingHref(nextFinding.scanId,nextFinding.fingerprint)}
            onFocus={()=>setReaction('presenting')} onPointerEnter={()=>setReaction('presenting')}>{awaiting.length} findings are waiting for a decision</Link>{first?` in ${first.name}.`:'.'}</> : 'Nothing is waiting for a decision.'}
            {' '}Use the latest scan results to review findings, failed runs and checked coverage individually.</p>
        </div>
        <div className="cs-overview-actions">
          <label className="cs-range"><span className="visually-hidden">Date range</span><select value={range} onChange={event => {setRange(Number(event.currentTarget.value)); if (awaiting.length) setReaction('presenting');}}>
            {[7,14,30].map(days => <option key={days} value={days}>Last {days} days</option>)}</select><ChevronDown size={14} aria-hidden="true" /></label>
          <div><Link className="cs-button" to="/app/new-scan" onFocus={()=>setReaction('scanSetup')} onPointerEnter={()=>setReaction('scanSetup')}><ScanSearch size={15} aria-hidden="true" />New scan</Link>
            <Link className="cs-button cs-button-primary" to="/app/studio"><CodeXml size={15} aria-hidden="true" />Open Studio</Link></div>
        </div>
      </div>
      <div className="cs-overview-metrics">{metrics.map(({ icon: Icon, title, value, href }) => <Link key={title} to={href}>
        <Icon size={23} aria-hidden="true" /><span><strong>{value}</strong><small>{title}</small></span>
      </Link>)}</div>
    </section>
    <section className="cs-overview-panel cs-overview-detective">
      <Character id="cs-overview-portrait" surface="overview" className="cs-overview-portrait"
        activity={activity} paused={paused} reduced={Boolean(account.prefs['reduce-workspace-motion'])}/>
      <div><div className="cs-character-caption"><h2>Code Detective</h2>
        {!account.prefs['reduce-workspace-motion'] && <CharacterMotionButton controls="cs-overview-portrait" paused={paused} onToggle={()=>setPaused(value=>!value)}/>}
      </div><p>Investigate a finding or ask about {first?.name ?? 'a repository'}. Responses in this workspace are simulated.</p>
        <p className="cs-overview-idle">{scanStatus} · Ask mode{context && <> · <code>{context}</code></>}</p>
        <form onSubmit={event => {
          event.preventDefault();
          navigate('/app/detective', { state: { prompt: prompt.trim(), repo: first?.name, fromOverview:true } });
        }}><input value={prompt} onChange={event => setPrompt(event.currentTarget.value)} placeholder="Ask Detective…" aria-label="Ask Code Detective" onFocus={()=>setComposerFocused(true)} onBlur={()=>setComposerFocused(false)} />
          <button type="submit" aria-label="Open Detective with this question" onFocus={()=>setComposerFocused(true)} onBlur={()=>setComposerFocused(false)}><ArrowUpRight size={16} aria-hidden="true" /></button></form>
      </div>
    </section>
    <section className="cs-overview-panel cs-overview-findings" aria-labelledby="overview-findings">
      <header><h2 id="overview-findings">Findings overview</h2>
        <div className="cs-chart-legend"><span>Awaiting decision</span><span>Detected so far</span></div>
        <Link to="/app/findings">View all <ArrowRight size={14} aria-hidden="true" /></Link></header>
      <div className="cs-overview-visuals"><OverviewChart days={days} reports={reports} />
        <div className="cs-overview-distribution"><div className="cs-overview-donut" aria-hidden="true" style={{ background: stops.length ? `conic-gradient(${stops.join(',')})` : '#2c2d30' }} />
          <div><span>Awaiting decision</span><strong>{awaiting.length}</strong><ul>{levels.map((level,i) => <li key={level}>
            <i style={{ background: overviewShades[i] }} />{SEVERITY_LABEL[level]}<b>{counts[level]}</b></li>)}</ul></div>
        </div>
      </div>
      <p className="cs-chart-note">{recent.length} scans in the selected range · {latest.length - awaiting.length} decided · {account.signedIn?'Local workspace history':`Sample range ending ${fullDate.format(end)}`}</p>
    </section>
    <section className="cs-overview-panel cs-overview-repos">
      <header><h2>Your repositories</h2><Link to="/app/repositories">Browse <ArrowRight size={14} aria-hidden="true" /></Link></header>
      {repositories.map(repo => <Link className="cs-overview-repo" key={repo.name} to={repoHref(repo.name)} onFocus={()=>setReaction('selected')} onPointerEnter={()=>setReaction('selected')}>
        <span className="cs-overview-icon"><FolderGit2 size={16} aria-hidden="true" /></span>
        <span><strong>{repo.name}</strong><small>{repo.description}</small></span>
        {repo.latest ? <Outcome report={repo.latest} /> : <small>Not scanned</small>}
      </Link>)}
      {!repositories.length && <p>No repositories in this workspace. <Link to="/app/integrations">Set up repository access</Link></p>}
    </section>
    <section className="cs-overview-panel cs-overview-activity">
      <header><h2>Recent activity</h2><div className="cs-segment" role="group" aria-label="Filter recent activity">
        {filters.map(([value,label]) => <button key={value} type="button" aria-pressed={filter===value} onClick={() => setFilter(value)}>{label}</button>)}</div>
        <Link to="/app/scans">View all <ArrowRight size={14} aria-hidden="true" /></Link>
      </header>
      <div className="cs-table-scroll" tabIndex={0} role="region" aria-label="Recent scans">
        <table className="cs-data-table"><thead><tr><th>Execution</th><th>Scan</th><th>Ref</th><th>Repository</th><th>Outcome</th><th>Coverage</th><th>Time</th></tr></thead>
          <tbody>{rows.slice(0,6).map(report => <tr key={report.scan.id}>
            <td>{report.outcome.kind==='failed' ? <CircleX size={16} aria-hidden="true" /> : <CircleCheck size={16} aria-hidden="true" />}<span className="visually-hidden">{executionLabel(report)}</span></td>
            <td><Link to={scanHref(report.scan.id)}><code>{report.scan.id}</code></Link></td>
            <td>PR #{report.pr.number}</td><td>{report.pr.repo}</td><td><Outcome report={report} /></td>
            <td>{report.coverage.filesScanned}/{report.coverage.filesChanged} files</td><td><Time iso={report.scan.startedAt} /></td>
          </tr>)}</tbody></table>
        {!rows.length && <p className="cs-chart-note">No scans match this date range or filter.</p>}
      </div>
    </section>
    <section className="cs-overview-panel cs-overview-studio"><span className="cs-overview-icon"><CodeXml size={20} aria-hidden="true" /></span>
      <h2>CodeSentinel Studio</h2><p>Browse and edit sample source in a local working copy with Code Detective beside you.</p>
      <Link className="cs-button" to="/app/studio">Open Studio <ArrowRight size={14} aria-hidden="true" /></Link>
    </section>
  </div>;
}
