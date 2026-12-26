import { ArrowRight, ArrowUpRight, ChevronDown, CircleCheck, CircleDashed, CircleX, CodeXml, FileSearch, FolderGit2, GitPullRequest, Layers, ScanSearch, Shield } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Character, CharacterMotionButton } from '../../app/character/Character';
import { type Activity, activityLabels } from '../../app/character/activity';
import { ActivityChart, overviewShades } from '../../app/screens/Overview';
import { Time } from '../../app/workspace/ui';
import { useAcademic } from '../client';
import { findingLink, outcomeLabel, scanLink, scanProfileLabel, scanReference, severityLabels } from './security-presentation';
import { useWorkspaceResource } from '../workspace-data';
import type { Scan, Severity } from '../../../shared/types';

const levels: Severity[] = ['critical','high','medium','low','info'];
const filters = [['all','All'],['findings','Findings'],['failed','Failed']] as const;
const acknowledged = new Map<string,string>();

export function scanOutcomeKind(scan:Scan) {
  if(scan.state==='failed'||scan.state==='timed_out') return 'failed';
  if(scan.state==='scanning') return 'running';
  return scan.outcome==='findings'?'findings':'no_match';
}

function Outcome({scan}:{scan:Scan}) {
  const kind=scanOutcomeKind(scan);
  const Icon=kind==='findings'?FileSearch:kind==='failed'?CircleX:CircleDashed;
  return <span className="cs-overview-outcome" data-outcome={kind}><Icon size={14} aria-hidden="true" />
    {scan.state==='completed'&&!scan.filesChecked?'No files checked':outcomeLabel(scan)}</span>;
}

export function ConnectedOverview({workspaceId}:{workspaceId:string}) {
  const {session}=useAcademic();
  const workspace=session.workspaces.find(item=>item.id===workspaceId);
  const [params,setParams]=useSearchParams();
  const range=['7','14','30'].includes(params.get('days')??'')?params.get('days')!:'7';
  const requestedRepository=params.get('repository')??'';
  const repositories=useWorkspaceResource(workspaceId,'/repositories',{watch:true});
  const repository=repositories.value?.find(item=>item.id===requestedRepository)?.id??'';
  const scopeReady=!requestedRepository||repositories.value!==undefined||!!repositories.error;
  useEffect(()=>{
    if(!requestedRepository||repository||!repositories.value)return;
    setParams(current=>{
      if(current.get('repository')!==requestedRepository)return current;
      const next=new URLSearchParams(current);
      next.delete('repository');
      return next;
    },{replace:true});
  },[requestedRepository,repository,repositories.value,setParams]);
  const query=new URLSearchParams({days:range});
  if(repository) query.set('repository',repository);
  const overview=useWorkspaceResource(workspaceId,'/overview/dashboard',{query,watch:true,retain:true,enabled:scopeReady});
  const summary=overview.value;
  const [filter,setFilter]=useState<(typeof filters)[number][0]>('all');
  const [paused,setPaused]=useState(false);
  const [reaction,setReaction]=useState<Activity>('idle');
  const [ack,setAck]=useState<{id:string;activity:Activity}>();
  const last=summary?.activity.all[0];
  const scanning=summary?.activity.all.some(run=>run.state==='scanning');
  const reload=overview.reload;
  useEffect(()=>{
    if(!scanning)return;
    const timer=window.setTimeout(reload,1200);
    return ()=>window.clearTimeout(timer);
  },[scanning,summary,reload]);
  useEffect(()=>{
    if(!last||last.state==='scanning'||!last.finishedAt||Date.now()-Date.parse(last.finishedAt)>60_000||
      acknowledged.get(workspaceId)===last.id)return;
    acknowledged.set(workspaceId,last.id);
    const kind=scanOutcomeKind(last);
    setAck({id:last.id,activity:kind==='findings'?'risk':kind==='failed'?'interrupted':'scanComplete'});
  },[workspaceId,last]);
  useEffect(()=>{
    if(!ack&&reaction==='idle') return;
    const timer=window.setTimeout(()=>{setAck(undefined);setReaction('idle');},2100);
    return ()=>window.clearTimeout(timer);
  },[ack,reaction]);
  const activity:Activity=scanning?'scanRunning':reaction!=='idle'?reaction:ack?.id===last?.id?ack?.activity??'idle':'idle';
  const now=new Date();
  const hour=now.getHours();
  const greeting=hour<12?'Good morning':hour<18?'Good afternoon':'Good evening';
  const next=summary?.nextFinding;
  const nextUrl=next?findingLink(next.scanId,next.id):'/app/findings';
  const repoById=new Map(repositories.value?.map(repo=>[repo.id,repo.name]));
  const newScan='/app/new-scan'+(repository?'?'+new URLSearchParams({repository}):'');
  const decide='/app/findings?'+new URLSearchParams({status:'pending',days:range,...(repository?{repository}:{})});
  const scans='/app/scans?'+new URLSearchParams({days:range,...(repository?{repository}:{})});
  const rows=summary?.activity[filter]??[];
  let angle=0;
  const stops=levels.flatMap((level,i)=>{
    const count=summary?.pendingSeverity[level];
    if(!count||!summary?.awaiting)return [];
    const start=angle;
    angle+=count/summary.awaiting*360;
    const end=summary.awaiting===count?angle:Math.max(start,angle-2);
    return [overviewShades[i]+' '+start+'deg '+end+'deg',...(end===angle?[]:['#161719 '+end+'deg '+angle+'deg'])];
  });
  function choose(key:string,value:string) {
    const next=new URLSearchParams(params);
    if(value)next.set(key,value);else next.delete(key);
    setParams(next,{replace:true});
    setReaction('presenting');
  }
  const metrics=[
    {icon:Shield,title:'Awaiting review',value:summary?.awaiting,href:decide},
    {icon:Layers,title:'Repositories',value:summary?.repositoryCount,href:'/app/repositories'},
    {icon:ScanSearch,title:'Scans · '+range+' days',value:summary?.scans,href:scans},
    {icon:GitPullRequest,title:'PRs scanned',value:summary?.scannedPulls,href:scans+'&scope=pull-requests'},
  ];
  return <div className="cs-overview cs-connected-overview">
    <section className="cs-overview-greeting">
      <div className="cs-overview-greeting-top">
        <div><p className="cs-overview-date">{now.toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'})}</p>
          <h1 aria-label={'Overview · '+session.account?.name}>{greeting}, {session.account?.name.trim().split(/\s+/)[0]}.</h1>
          <p className="cs-overview-intro">
            {summary ? summary.awaiting ? <><Link className="cs-overview-finding" to={nextUrl}
              onFocus={()=>setReaction('presenting')} onPointerEnter={()=>setReaction('presenting')}>
              {summary.awaiting===1?'1 finding is waiting for a decision':summary.awaiting+' findings are waiting for a decision'}</Link>. Review evidence from {workspace?.name}.</>
              : summary.scans ? 'Nothing is waiting for a decision in this view. Open an individual report to review results and coverage.'
              : 'No scans yet. Start a scan to see findings and activity in this view.'
              :overview.error?'Workspace metrics are unavailable.':'Loading workspace activity…'}
          </p>
          {session.onboarding?.pending&&<p className="cs-chart-note"><Link className="cs-overview-finding" to="/app/complete-profile">Complete your profile</Link></p>}
          {overview.error&&<p className="cs-chart-note" role="alert">Could not load this overview. <button className="cs-button" type="button" onClick={()=>overview.reload()}>Retry</button></p>}
        </div>
        <div className="cs-overview-actions"><div>
          <label className="cs-range"><span className="visually-hidden">Repository filter</span>
            <select value={repository} onChange={event=>choose('repository',event.currentTarget.value)} disabled={repositories.loading}>
              <option value="">All repositories</option>
              {repository&&!repoById.has(repository)&&<option value={repository}>Selected repository</option>}
              {repositories.value?.map(repo=><option key={repo.id} value={repo.id}>{repo.name}</option>)}
            </select><ChevronDown size={14} aria-hidden="true" /></label>
          <label className="cs-range"><span className="visually-hidden">Date range</span><select value={range} onChange={event=>choose('days',event.currentTarget.value)}>
            {[7,14,30].map(days=><option key={days} value={days}>Last {days} days</option>)}</select><ChevronDown size={14} aria-hidden="true" /></label>
        </div><div>
          <Link className="cs-button" to={newScan} onFocus={()=>setReaction('scanSetup')} onPointerEnter={()=>setReaction('scanSetup')}><ScanSearch size={15} aria-hidden="true"/>New scan</Link>
          <Link className="cs-button cs-button-primary" to="/app/studio"><CodeXml size={15} aria-hidden="true"/>Open Studio</Link>
        </div></div>
      </div>
      <div className="cs-overview-metrics">{metrics.map(({icon:Icon,title,value,href})=><Link key={title} to={href}>
        <Icon size={23} aria-hidden="true"/><span><strong>{value??'—'}</strong><small>{title}</small></span>
      </Link>)}</div>
    </section>
    <section className="cs-overview-panel cs-overview-detective">
      <Character id="cs-overview-portrait" surface="overview" className="cs-overview-portrait" activity={activity} paused={paused}/>
      <div><div className="cs-character-caption"><h2>Code Detective</h2>
        <CharacterMotionButton controls="cs-overview-portrait" paused={paused} onToggle={()=>setPaused(value=>!value)}/>
      </div><p>{session.detective==='provider'?'Investigate a finding with rule guidance or optional AI assistance.':'Investigate scanner evidence with rule guidance.'}</p>
        <p className="cs-overview-idle">{activity==='risk'?'Findings in latest scan':activity==='interrupted'?'Scan failed':activityLabels[activity]}</p>
        <Link className="cs-button" to={next?'/app/detective?'+new URLSearchParams({finding:next.id}):'/app/findings'}
          onFocus={()=>setReaction('attention')} onPointerEnter={()=>setReaction('attention')}>
          {next?'Investigate finding':'Browse findings'} <ArrowUpRight size={15} aria-hidden="true"/>
        </Link>
      </div>
    </section>
    <section className="cs-overview-panel cs-overview-findings" aria-labelledby="overview-findings">
      <header><h2 id="overview-findings">Scan activity</h2><div className="cs-chart-legend"><span>Completed</span><span>Started</span></div>
        <Link to={decide}>Review findings <ArrowRight size={14} aria-hidden="true"/></Link></header>
      <div className="cs-overview-visuals">
        {summary&&<ActivityChart days={summary.days.map(day=>Date.parse(day.date))} primary="Completed"
          series={summary.days.map(day=>({open:day.completed,total:day.started}))}
          label={'Daily scan activity by start date, UTC. '+summary.scans+' started and '+summary.days.reduce((count,day)=>count+day.completed,0)+' completed in this view.'}/>}
        {!summary&&<p className="cs-chart-note">{overview.error?'Scan activity unavailable.':'Loading scan history…'}</p>}
        <div className="cs-overview-distribution"><div className="cs-overview-donut" aria-hidden="true"
          style={{background:stops.length?'conic-gradient('+stops.join(',')+')':'#2c2d30'}}/>
          <div><span>Awaiting decision</span><strong>{summary?.awaiting??'—'}</strong>
            {summary&&<ul>{levels.map((level,i)=><li key={level}><i style={{background:overviewShades[i]}}/>
              {severityLabels[level]}<b>{summary.pendingSeverity[level]}</b></li>)}</ul>}
          </div>
        </div>
      </div>
      {summary&&<p className="cs-chart-note"><span>{summary.scans} {summary.scans===1?'scan':'scans'}</span> · <span>{summary.findings} {summary.findings===1?'finding':'findings'}</span>{' · '}
        <span>{summary.unique} {summary.unique===1?'unique issue signature':'unique issue signatures'}</span>{' · '}
        <span>{summary.findings-summary.awaiting} decided</span> · Starts grouped by UTC date</p>}
    </section>
    <section className="cs-overview-panel cs-overview-repos"><header><h2>Your repositories</h2><Link to="/app/repositories">Browse <ArrowRight size={14} aria-hidden="true"/></Link></header>
      {summary?.repositories.map(repo=><Link key={repo.id} className="cs-overview-repo" to={'/app/repositories/'+repo.id}
        onFocus={()=>setReaction('selected')} onPointerEnter={()=>setReaction('selected')}>
        <span className="cs-overview-icon"><FolderGit2 size={16} aria-hidden="true"/></span>
        <span><strong title={repo.name}>{repo.name}</strong><small>{repo.kind==='github'?'GitHub repository':repo.kind==='fixture'?'Sample repository':'Workspace repository'}</small></span>
        {repo.latest?<Outcome scan={repo.latest}/>:<small>Not scanned</small>}
      </Link>)}
      {summary?.repositories.length===0&&<p className="cs-chart-note">No repositories in this view. <Link className="cs-overview-finding" to="/app/integrations">Import a repository</Link></p>}
      {!summary&&<p className="cs-chart-note">{overview.error?'Repositories unavailable.':'Loading repositories…'}</p>}
    </section>
    <section className="cs-overview-panel cs-overview-activity">
      <header><h2>Recent activity</h2><div className="cs-segment" role="group" aria-label="Filter recent activity">
        {filters.map(([value,label])=><button key={value} type="button" aria-pressed={filter===value} onClick={()=>setFilter(value)}>{label}</button>)}</div>
        <Link to={scans}>View all <ArrowRight size={14} aria-hidden="true"/></Link>
      </header>
      {rows.length>0&&<div className="cs-table-scroll" role="region" aria-label="Recent scans" tabIndex={0}>
        <table className="cs-data-table"><thead><tr><th>Execution</th><th>Scan</th><th>Ref</th><th>Repository</th><th>Outcome</th><th>Coverage</th><th>Time</th></tr></thead>
          <tbody>{rows.map(scan=>{
            const kind=scanOutcomeKind(scan);
            const Icon=kind==='failed'?CircleX:kind==='running'?CircleDashed:CircleCheck;
            return <tr key={scan.id}><td><Icon size={16} aria-hidden="true"/>
              <span className="visually-hidden">{kind==='failed'?(scan.state==='timed_out'?'Timed out':'Failed'):kind==='running'?'Running':'Completed'}</span></td>
              <td><Link to={scanLink(scan.id)} title={scanProfileLabel[scan.profile]}><code>{scan.fileName}</code></Link></td>
              <td>{scanReference(scan)}</td><td>{scan.context?.repository??(scan.repositoryId?repoById.get(scan.repositoryId):undefined)??'—'}</td>
              <td><Outcome scan={scan}/></td><td>{scan.filesChecked} checked</td><td><Time iso={scan.startedAt}/></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      {!rows.length&&<p className="cs-chart-note">{summary?'No scans match this view.':overview.error?'Recent activity unavailable.':'Loading recent scans…'}</p>}
    </section>
    <section className="cs-overview-panel cs-overview-studio"><span className="cs-overview-icon"><CodeXml size={20} aria-hidden="true"/></span>
      <h2>CodeSentinel Studio</h2><p>Open a finding’s source, edit a working copy and rescan your changes.</p>
      <Link className="cs-button" to={next?'/app/studio?'+new URLSearchParams({scan:next.scanId,finding:next.id}):'/app/studio'}>
        Open Studio <ArrowRight size={14} aria-hidden="true"/>
      </Link>
    </section>
  </div>;
}
