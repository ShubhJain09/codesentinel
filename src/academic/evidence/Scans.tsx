import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { SeverityBars } from '../../app/workspace/foundation';
import { changeRows } from '../../../shared/prepush';
import { CopyButton, Syntax } from '../../app/workspace/Evidence';
import { Breadcrumbs, EmptyState, SearchField, SelectField, SeverityCounts, Tabs, Time } from '../../app/workspace/ui';
import { ScanNav } from '../../app/screens/ScanWorkspace';
import { academicPath, humanError, request, useRemote } from '../client';
import { saveFindingReview, useWorkspaceResource } from '../workspace-data';
import { lookupRule } from '../../../shared/rules';
import { Action, Details, Page, RequestState } from '../Frame';
import type { PullOption, ReviewStatus, Scan, ScanComparison, ScanDetail } from '../../../shared/types';

import { durationLabel, executionLabel, findingLink, outcomeLabel, RecordedFindings, RecordedScans, reviewLabels, scanLink,
  scanProfileLabel, scanReference, scanState, severityLabels } from './security-presentation';
export { findingLink, outcomeLabel, scanLink, scanProfileLabel, severityLabels };
const coverageLabel=(count:number)=>count+' '+(count===1?'file checked':'files checked');
const date=(value:string)=>new Date(value).toLocaleString();

export function ScanRows({scans,open=(scan)=>scanLink(scan.id)}: {scans:Scan[];open?:(scan:Scan)=>string}) {
  return scans.length ? <ul className="cs-academic-items">{scans.map(scan=><li key={scan.id}>
    <Link to={open(scan)}>{scan.context ? scan.context.repository+(scan.context.origin==='github-branch'||scan.context.origin==='pre-push'?' · '+scan.context.headRef:' #'+scan.context.number)+' · '+scan.fileName : scan.fileName}</Link> · {outcomeLabel(scan)}
    <div className="cs-academic-note">{date(scan.startedAt)} · {scanProfileLabel[scan.profile]} · {coverageLabel(scan.filesChecked)}</div>
  </li>)}</ul> : <p className="cs-academic-note">No scans yet. Run a sample fixture or scan supported source.</p>;
}

function filterQuery(current:URLSearchParams,key:string,value:string) {
  const next=new URLSearchParams(current);
  if(value)next.set(key,value);else next.delete(key);
  return next;
}

export function ScanHistory({workspaceId,repositoryId,embedded=false}: {workspaceId:string;repositoryId?:string;embedded?:boolean}) {
  const [query,setQuery]=useSearchParams();
  const repo=repositoryId??query.get('repository')??'';
  const reports=useWorkspaceResource(workspaceId,'/scans',{query:new URLSearchParams({...(repo?{repository:repo}:{}),...(query.get('days')?{days:query.get('days')!}:{})}),watch:true});
  const repos=useWorkspaceResource(workspaceId,'/repositories',{enabled:!embedded,watch:true});
  const names=new Map(repos.value?.map(item=>[item.id,item.name]));
  const filter=query.get('outcome')??'';
  const search=query.get('q')??'';
  const pullsOnly=query.get('scope')==='pull-requests';
  const runs=reports.value??[];
  const visible=runs.filter(scan=>(!filter||scanState(scan)===filter)&&
    (!pullsOnly||scan.state==='completed'&&scan.filesChecked>0&&(scan.profile==='github-pr'||scan.profile==='sample-pr'))&&[
    scan.fileName,scan.id,scan.context?.repository,scan.context?.headRevision,scanReference(scan),scan.repositoryId?names.get(scan.repositoryId):null,
  ].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const newScan='/app/new-scan'+(repo?'?'+new URLSearchParams({repository:repo}):'');
  const update=(key:string,value:string)=>setQuery(filterQuery(query,key,value),{replace:true});
  return <div className={embedded?'cs-scans-page':'cs-core-page cs-scans-page'}>
    {!embedded&&<ScanNav hideNew/>}
    <div className="cs-core-heading"><div>{embedded?<h2>Scan history</h2>:<h1>Scans and builds</h1>}
      <p>Recorded Semgrep runs, source revisions and result coverage.{query.get('days')&&' · Last '+query.get('days')+' days'}</p></div>
      <div className="cs-report-export"><Action to="/app/scans/compare">Compare scans</Action>
        <Link to={newScan} className="cs-button cs-button-primary">New scan</Link></div></div>
    {query.get('view')==='builds'&&<p className="cs-core-message">Build and test execution are unavailable in this evaluation history. This list shows actual static analysis runs.</p>}
    <div className="cs-core-toolbar" role="search" aria-label="Filter scans">
      <SearchField label="Search scans" placeholder="Search file, repository or revision" value={search} onChange={value=>update('q',value)} />
      {!embedded&&<SelectField label="Repository" allLabel="All repositories" value={repo} onChange={value=>update('repository',value)}
        options={(repos.value??[]).map(item=>({value:item.id,label:item.name}))}/>}
      <SelectField label="Scan outcome" allLabel="Any outcome" value={filter} onChange={value=>update('outcome',value)}
        options={[{value:'findings',label:'Findings'},{value:'clean',label:'No rule matched'},{value:'failed',label:'Failed'},
          {value:'timed_out',label:'Timed out'},{value:'running',label:'Running'}]}/>
      {pullsOnly&&<button className="cs-button" type="button" onClick={()=>update('scope','')}>Pull request scans ×</button>}
    </div>
    <RequestState loading={reports.loading} error={reports.error}>
      {visible.length?<><p className="ws-toolbar-note" role="status">{visible.length} of {runs.length} recent runs</p>
        <RecordedScans scans={visible} repositories={names}/></>:
        <EmptyState title={runs.length?'No scans match these filters.':'No scans yet'} action={<Link className="cs-button" to={newScan}>Start a scan</Link>}>
          {runs.length?'Change the outcome or search filters to see more runs.':'Submit supported source or scan a repository file to start recording evidence.'}
        </EmptyState>}
    </RequestState>
  </div>;
}

export function NewAcademicScan({workspaceId}: {workspaceId:string}) {
  const [query]=useSearchParams();
  const [source,setSource]=useState<'flagged'|'safe'|'paste'|'pr'>(()=>query.has('pull')?'pr':'flagged');
  const [pullId,setPullId]=useState(query.get('pull')??'');
  const [path,setPath]=useState(query.get('path')??'');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const navigate=useNavigate();
  const repositories=useWorkspaceResource(workspaceId,'/repositories');
  const pulls=useRemote<PullOption[]>(source==='pr'?academicPath(workspaceId,'/sample-pulls'):'');
  const pull=pulls.value?.find(option=>option.id===pullId)??pulls.value?.[0];
  const selectedPath=pull?.files.find(file=>file.path===path)?.path??pull?.files[0]?.path;
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form=new FormData(event.currentTarget);
    const repositoryId=form.get('repositoryId') || undefined;
    const data=source==='pr'?{pullId:pull?.id,path:selectedPath}
      :source==='paste'?{source:form.get('source'),language:form.get('language'),repositoryId}:{fixture:source,repositoryId};
    setBusy(true);setError('');
    try {
      const scan=await request<Scan>(academicPath(workspaceId,'/scans'),{method:'POST', data, key:crypto.randomUUID()});
      navigate(scanLink(scan.id));
    } catch (error) {setError(humanError(error));setBusy(false);}
  }
  return <Page title="New scan" summary="Select one changed PR file or a whole-file input. Pinned Semgrep checks it against the local ruleset.">
    <section className="cs-core-panel">
      <form className="cs-academic-form" onSubmit={submit} aria-busy={busy}>
        <label>Scan input<select value={source} onChange={e=>setSource(e.currentTarget.value as typeof source)}>
          <option value="flagged">Python fixture · expected finding</option><option value="safe">Python fixture · expected no match</option>
          <option value="pr">Curated sample pull request</option><option value="paste">Paste Python, JavaScript or TypeScript</option>
        </select></label>
        {source==='pr'&&<RequestState loading={pulls.loading} error={pulls.error}>
          <>
            <label>Sample pull request<select value={pull?.id??''} onChange={e=>{setPullId(e.currentTarget.value);setPath('');}}>
              {pulls.value?.map(item=><option key={item.id} value={item.id}>{item.repository} #{item.number} · {item.title}</option>)}
            </select></label>
            <label>Changed file<select value={selectedPath??''} onChange={e=>setPath(e.currentTarget.value)}>
              {pull?.files.map(file=><option key={file.path} value={file.path}>{file.path} · {file.language?file.additions+' added line(s)':'unsupported'}</option>)}
            </select></label>
            {pull&&<p className="cs-academic-note">{pull.baseRef} → {pull.headRef} · Curated snapshots. Reports include only matches anchored on added lines.</p>}
          </>
        </RequestState>}
        {source==='paste'&&<><label>Language<select name="language"><option value="python">Python</option><option value="javascript">JavaScript</option><option value="typescript">TypeScript</option></select></label>
          <label>Source code<textarea name="source" spellCheck={false} required maxLength={32768} aria-describedby="cs-academic-input-limit"/></label>
          <p className="cs-academic-note" id="cs-academic-input-limit">32 KiB and 800 lines maximum. Submit only code you’re authorized to inspect. Stored source is screened for common credential patterns.</p></>}
        {source!=='pr'&&<label>Repository record<select name="repositoryId" defaultValue={query.get('repository') ?? ''} key={repositories.value?.length??-1}>
          <option value="">No repository record</option>{repositories.value?.map(repo=><option key={repo.id} value={repo.id}>{repo.name}</option>)}
        </select></label>}
        {error&&<p role="alert">{error}</p>}
        <div><button className="cs-button" type="submit" disabled={busy||(source==='pr'&&!selectedPath)}>{busy?'Starting scan…':'Run Semgrep scan'}</button></div>
      </form>
    </section>
  </Page>;
}

export function ScanReport({workspaceId,scanId}: {workspaceId:string;scanId:string}) {
  const report=useWorkspaceResource(workspaceId,'/scans/:id',{id:scanId,retain:true});
  const value=report.value;
  const [query]=useSearchParams();
  const originId=query.get('finding')??'';
  const parentId=value?.scan.parentScanId;
  const parent=useRemote<ScanDetail>(parentId?academicPath(workspaceId,'/scans/'+parentId):'');
  const original=parent.value?.findings.find(finding=>finding.id===originId);
  const sameEngineAndRules=!!parent.value&&parent.value.scan.rulesDigest===value?.scan.rulesDigest
    &&parent.value.scan.engineVersion===value?.scan.engineVersion;
  const relevant=original&&sameEngineAndRules&&value?.scan.state==='completed'
    ?value.findings.filter(finding=>finding.ruleId===original.ruleId).length:null;
  const comparable=sameEngineAndRules&&!parent.value?.scan.context;
  const reload=report.reload;
  useEffect(()=>{
    if (value?.scan.state!=='scanning'||report.error) return;
    const timer=window.setTimeout(reload,700);
    return ()=>window.clearTimeout(timer);
  },[reload,value,report.error]);
  const exportReport=(format:'json'|'csv')=>{
    if (!value) return;
    const header={scanId:value.scan.id,profile:value.scan.profile,state:value.scan.state,outcome:value.scan.outcome,
      startedAt:value.scan.startedAt,finishedAt:value.scan.finishedAt,filesChecked:value.scan.filesChecked,rulesDigest:value.scan.rulesDigest};
    // The export contains safe evidence excerpts, never the stored source or review rationale.
    const rows=value.findings.map(({id,ruleId,severity,fileName,line,evidence,status})=>({id,ruleId,severity,fileName,line,evidence,status}));
    const csvCell=(input:unknown)=>{
      const text=input===null||input===undefined?'':String(input);
      return '"'+(/^[\s]*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text)?"'"+text:text).replaceAll('"','""')+'"';
    };
    const csvKeys=['id','ruleId','severity','fileName','line','evidence','status'] as const;
    const csv=[
      [...Object.keys(header),...csvKeys].map(csvCell).join(','),
      ...(rows.length?rows.map(row=>[...Object.values(header),...csvKeys.map(key=>row[key])]):[Object.values(header)])
        .map(row=>row.map(csvCell).join(',')),
    ].join('\r\n');
    const output=format==='json'?JSON.stringify({scan:value.scan,findings:rows},null,2):csv;
    const url=URL.createObjectURL(new Blob([output],{type:format==='json'?'application/json':'text/csv; charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=value.scan.id+'.'+format;link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),500);
  };
  const [tab,setTab]=useState<'summary'|'findings'|'coverage'>('summary');
  const run=value?.scan;
  const counts={critical:0,high:0,medium:0,low:0,info:0};
  for(const finding of value?.findings??[])counts[finding.severity]++;
  const decided=(value?.findings??[]).filter(f=>f.status!=='open'&&f.status!=='in_review').length;
  return <div className="cs-core-page cs-scan-report cs-connected-scan-report">
    <ScanNav />
    <Breadcrumbs items={[{label:'Scans',to:'/app/scans'},{label:run?.fileName??'Scan report'}]}/>
    <header className="cs-scan-report-heading">
      <h1>{run?.fileName??'Scan report'}</h1>
      {run&&<><p>{run.context?.repository&&<span>{run.context.repository} · {scanReference(run)} </span>}
        <Time iso={run.startedAt}/></p><p>{scanProfileLabel[run.profile]} · <span>Semgrep {run.engineVersion}</span></p></>}
    </header>
    <RequestState loading={report.loading} error={report.error}>{value&&run&&<>
      <div className="cs-report-export">
          <button type="button" className="cs-button" onClick={()=>exportReport('json')}>Export JSON</button>
          <button type="button" className="cs-button" onClick={()=>exportReport('csv')}>Export CSV</button>
          {parentId&&<Action to={scanLink(parentId)}>Open original scan</Action>}
          {parentId&&comparable&&value.scan.state==='completed'&&<Action to={'/app/scans/compare?'+new URLSearchParams({base:parentId,head:value.scan.id})}>Compare with original</Action>}
          {value.scan.state==='completed'&&<Action to={'/app/studio?'+new URLSearchParams({scan:scanId})}>Open in Studio</Action>}

      </div>
      <div className="cs-scan-status-board" aria-label="Run summary">
        {[
          ['Execution',executionLabel(run),durationLabel(run)],
          ['Outcome',outcomeLabel(run),run.outcome==='findings'?'Configured rule matches':'Configured scan scope'],
          ['Coverage',run.filesChecked+' checked',scanProfileLabel[run.profile]],
          ['Review',decided+' of '+value.findings.length+' decided','Recorded review decisions'],
        ].map(([label,heading,detail])=><section key={label}><h2>{label}</h2><strong>{heading}</strong><p>{detail}</p></section>)}
      </div>
      <Tabs label="Report sections" idBase="connected-report" value={tab} onChange={setTab}
        tabs={[{id:'summary',label:'Summary'},{id:'findings',label:'Findings',count:value.findings.length},{id:'coverage',label:'Coverage'}]} />
      <div className="ws-tab-panel" role="tabpanel" id={'connected-report-panel-'+tab} aria-labelledby={'connected-report-tab-'+tab}>
        {tab==='summary'&&<>
          <div className="cs-scan-summary"><h2>{outcomeLabel(run)}</h2>
            {run.failure&&<p role="alert">{run.failure}</p>}
            {run.state==='scanning'&&<p role="status">Semgrep is checking this file…</p>}
            {run.outcome==='no_match'&&run.filesChecked>0&&<p>No configured rule matched the checked scope.</p>}
            <SeverityCounts counts={counts}/>
          </div>
        {parent.value?.scan.context&&parent.value.scan.context.origin!=='github-branch'&&<p className="cs-academic-note">The original change scan checks selected added lines. This working-copy scan checks the whole file.</p>}
        {original&&!sameEngineAndRules&&value.scan.state==='completed'&&<p className="cs-academic-note">This rescan used a different engine or ruleset. Check the new report before comparing the selected rule.</p>}
        {original&&relevant!==null&&<p role="status">{relevant===0?'The selected rule did not match the working copy.':
          'The selected rule still matched '+relevant+' time'+(relevant===1?'.':'s.')}</p>}

          <section className="cs-core-panel cs-academic-panel"><h2>Run details</h2>
        <Details items={[
          {label:'Execution',value:value.scan.state},{label:'Outcome',value:value.scan.outcome??'Pending or unavailable'},
          {label:'Coverage',value:coverageLabel(value.scan.filesChecked)},{label:'Scope',value:scanProfileLabel[value.scan.profile]},
          ...(value.scan.context?.origin==='github-branch' ? [
            {label:'Repository',value:value.scan.context.repository},
            {label:'Branch '+value.scan.context.headRef,value:<code>{value.scan.context.headRevision}</code>},
          ] : value.scan.context?.origin==='pre-push' ? [
            {label:'Local review',value:<Link to={'/app/pre-push?'+new URLSearchParams({review:value.scan.context.id})}>Open imported changes</Link>},
            {label:'Git base',value:<code>{value.scan.context.baseRevision??'Unpinned patch'}</code>},
            {label:'Added lines selected',value:value.scan.context.addedLines.join(', ')||'None'},
          ] : value.scan.context ? [
            {label:'Pull request',value:value.scan.context.repository+' #'+value.scan.context.number+' · '+value.scan.context.title},
            {label:'Base '+value.scan.context.baseRef,value:<code>{value.scan.context.baseRevision}</code>},
            {label:'Head '+value.scan.context.headRef,value:<code>{value.scan.context.headRevision}</code>},
            {label:'Added lines selected',value:value.scan.context.addedLines.join(', ')},
          ]:[]),
          {label:'Duration',value:value.scan.durationMs==null?'Unavailable':value.scan.durationMs+' ms'},
          {label:'Started',value:date(value.scan.startedAt)},
          {label:'Finished',value:value.scan.finishedAt?date(value.scan.finishedAt):'Pending'},
          {label:'Input hash',value:<code>{value.scan.sha256}</code>},{label:'Rules digest',value:<code>{value.scan.rulesDigest}</code>},
        ]}/>

          </section>
        </>}
        {tab!=='coverage'&&value.findings.length>0&&<ul className="cs-scan-finding-list" aria-label="Report findings">{value.findings.map(f=><li key={f.id}>
          <SeverityBars severity={f.severity}/><span><Link to={findingLink(scanId,f.id)}><strong>{f.ruleId}</strong></Link>
            <code>{f.fileName}:{f.line} · {lookupRule(f.ruleId)?.name??f.message}</code></span>
          <span className="cs-core-tag">Semgrep</span><span className="cs-review-label">{reviewLabels[f.status]}</span>
        </li>)}</ul>}
        {tab==='findings'&&value.findings.length===0&&<EmptyState title="No findings recorded for this run">
          {run.state==='completed'?'Review the checked scope under Coverage.':'This operation produced no available findings.'}
        </EmptyState>}
        {tab==='coverage'&&<section className="cs-core-panel cs-academic-panel"><h2>Checked scope</h2>
          <Details items={[{label:'Scope',value:scanProfileLabel[run.profile]},{label:'Files',value:coverageLabel(run.filesChecked)},
            {label:'File',value:<code>{run.fileName}</code>},{label:'Revision or source hash',value:<code>{run.context?.headRevision??run.sha256}</code>},
            ...(run.context&&'addedLines' in run.context?[{label:'Selected added lines',value:run.context.addedLines.join(', ')||'None'}]:[])]}/>
        </section>}
      </div>
      {run.state==='completed'&&<details className="cs-core-panel cs-academic-panel"><summary>Stored source snapshot</summary>
        <pre className="cs-academic-code" tabIndex={0} role="region" aria-label="Scrollable source snapshot">{value.source}</pre>
      </details>}
    </>}</RequestState>
  </div>;
}

export function FindingsIndex({workspaceId,repositoryId,embedded=false}:{
  workspaceId:string;repositoryId?:string;embedded?:boolean;
}) {
  const [query,setQuery]=useSearchParams();
  const location=useLocation();
  const repo=repositoryId??query.get('repository')??'';
  const list=useWorkspaceResource(workspaceId,'/findings',{query:new URLSearchParams({...(repo?{repository:repo}:{}),...(query.get('days')?{days:query.get('days')!}:{})})});
  const repos=useWorkspaceResource(workspaceId,'/repositories',{enabled:!embedded});
  const search=query.get('q')??'';
  const rule=query.get('rule')??'';
  const file=query.get('file')??'';
  const severity=query.get('severity')??'';
  const status=query.get('status')??'all';
  const update=(key:string,value:string)=>setQuery(filterQuery(query,key,value),{replace:true});
  const scoped=(list.value??[]).filter(f=>
    [f.ruleId,lookupRule(f.ruleId)?.name,f.fileName,f.repositoryName,f.message].join(' ').toLowerCase().includes(search.trim().toLowerCase())
    && (f.ruleId+' '+(lookupRule(f.ruleId)?.name??'')).toLowerCase().includes(rule.trim().toLowerCase())
    && f.fileName.toLowerCase().includes(file.trim().toLowerCase())
    && (!severity||f.severity===severity) && (!query.get('scan')||f.scanId===query.get('scan')));
  const matchesStatus=(status:string,f:{status:ReviewStatus})=>status==='all'||(status==='pending'?f.status==='open'||f.status==='in_review':status===f.status);
  const tabs=[['all','All'],['pending','Awaiting review'],...Object.entries(reviewLabels)].map(([id,label])=>({
    id:id!,label:label!,...(list.value?{count:scoped.filter(f=>matchesStatus(id!,f)).length}:{}),
  }));
  const active=tabs.some(item=>item.id===status)?status:'all';
  const visible=scoped.filter(f=>matchesStatus(active,f));
  const filters=!!(search||rule||file||severity||query.get('scan')||query.get('days')||(!embedded&&repo)||active!=='all');
  const id=embedded?'repository-findings':'findings-index';
  useEffect(()=>{
    const focus=(location.state as {focusId?:string}|null)?.focusId;
    if(list.value&&typeof focus==='string'&&focus.startsWith('finding-row-'))document.getElementById(focus)?.focus();
  },[list.value,location.state]);

  return <div className={embedded?'ws-queue-page cs-embedded-findings':'cs-core-page ws-queue-page'}>
    <div className="cs-core-heading"><div>{embedded?<h2>Findings</h2>:<h1>Findings</h1>}
      <p>Deterministic scanner results and reviewer decisions.{query.get('days')&&' · Last '+query.get('days')+' days'}</p></div></div>
    <Tabs label="Review status" idBase={id} value={active} onChange={value=>update('status',value==='all'?'':value)} tabs={tabs}/>
    <section role="tabpanel" id={id+'-panel-'+active} aria-labelledby={id+'-tab-'+active} className="ws-tab-panel">
      <div className="ws-toolbar" role="search" aria-label="Filter findings">
        <SearchField label="Search findings" placeholder="Search rules, IDs or paths…" value={search} onChange={value=>update('q',value)} className="ws-toolbar-grow"/>
        <SelectField label="Severity" allLabel="All severities" value={severity} onChange={value=>update('severity',value)}
          options={Object.entries(severityLabels).map(([value,label])=>({value,label}))}/>
        {!embedded&&<SelectField label="Repository" allLabel="All repositories" value={repo} onChange={value=>update('repository',value)}
          options={(repos.value??[]).map(item=>({value:item.id,label:item.name}))}/>}
        <details className="cs-extra-filters"><summary>Rule and file filters</summary>
          <div className="cs-core-toolbar">
            <SearchField label="Rule" placeholder="Rule name or ID" value={rule} onChange={value=>update('rule',value)}/>
            <SearchField label="File" placeholder="File path" value={file} onChange={value=>update('file',value)}/>
          </div>
        </details>
      </div>
      <div className="ws-results-bar">
        {list.value&&<span role="status">{visible.length} {visible.length===1?'finding':'findings'}{filters?' match these filters':''}</span>}
        {filters&&<button type="button" className="ws-text-button" onClick={()=>{
          const next=new URLSearchParams(query);
          for(const key of ['q','rule','file','severity','scan','status','days',...(!embedded?['repository']:[])])next.delete(key);
          setQuery(next,{replace:true,state:null});
        }}>Clear filters</button>}
      </div>
      <RequestState loading={list.loading} error={list.error}>
        {visible.length?<RecordedFindings findings={visible} back={location.pathname+location.search}/>:
          <EmptyState title={filters?'No findings match these filters.':'No findings yet'}
            action={filters?undefined:<Link className="cs-button" to="/app/new-scan">Run a scan</Link>}>
            {filters?'Try changing the filters or search terms.':'Findings appear here after a configured rule matches supported source.'}
          </EmptyState>}
      </RequestState>
    </section>
  </div>;
}

export function FindingDetail({workspaceId,scanId,findingId}: {workspaceId:string;scanId:string;findingId:string}) {
  const result=useWorkspaceResource(workspaceId,'/findings/:id',{id:findingId,retain:true});
  const history=useWorkspaceResource(workspaceId,'/findings/:id/reviews',{id:findingId});
  const f=result.value;
  const info=f?lookupRule(f.ruleId):undefined;
  const report=useWorkspaceResource(workspaceId,'/scans/:id',{id:scanId,enabled:f?.scanId===scanId});
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const valid=f?.scanId===scanId;
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!f||!valid||busy) return;
    const form=new FormData(event.currentTarget);
    setBusy(true);setError('');setMessage('');
    try {
      await saveFindingReview(workspaceId,findingId,{
        status:String(form.get('status')??''),rationale:String(form.get('rationale')??''),expectedVersion:f.reviewVersion,
      });
      result.reload();history.reload();setMessage('Decision saved.');
    } catch (error) {setError(humanError(error));}
    finally {setBusy(false);}
  }
  const location=useLocation();
  const trail=location.state as {findingReturn?:string;focusId?:string}|null;
  const back=trail?.findingReturn&&/^\/app\/(?:findings(?:\?|$)|repositories\/live_[a-f0-9-]+\?)/.test(trail.findingReturn)
    ?trail.findingReturn:'/app/findings';
  const run=report.value?.scan;
  const findings=report.value?.findings??[];
  const source=report.value?.source.split('\n')??[];
  const first=f?Math.max(0,f.line-4):0;
  const excerpt=f?(source[f.line-1]===undefined?[{number:f.line,text:f.evidence}]:
    source.slice(first,f.line+3).map((text,index)=>({number:first+index+1,text:first+index+1===f.line?f.evidence:text}))):[];
  if(!f||!valid) return <Page title="Finding">
    <RequestState loading={result.loading} error={result.error||(f?'Finding does not belong to this scan.':'')}><Action to={back}>Back to findings</Action></RequestState>
  </Page>;
  return <div className="cs-investigation cs-connected-investigation">
    <aside className="cs-case-list" aria-label="Findings in this scan">
      <div className="cs-case-list-controls"><div className="cs-case-list-heading"><h2>Findings</h2><Link to={back} state={{focusId:trail?.focusId}}>All findings</Link></div></div>
      {findings.map(row=><Link key={row.id} className="cs-case-row" to={findingLink(scanId,row.id)} state={trail}
        aria-current={row.id===f.id?'page':undefined}>
        <SeverityBars severity={row.severity}/><span><strong>{lookupRule(row.ruleId)?.name??row.ruleId}</strong>
          <small className="cs-row-path">{row.fileName}:{row.line}</small></span>
      </Link>)}
    </aside>
    <div className="cs-case">
      <div className="cs-case-scroll">
        <div className="cs-case-content">
          <Breadcrumbs items={[
            {label:'Findings',to:back},{label:'Scan report',to:scanLink(scanId)},{label:f.ruleId},
          ]}/>
          <Link className="cs-queue-return" to={back} state={{focusId:trail?.focusId}}>Back to findings</Link>
          <section className="cs-case-card">
            <div className="cs-case-severity"><span className="cs-case-severity-name"><SeverityBars severity={f.severity} label/></span><span className="cs-core-tag">{reviewLabels[f.status]}</span></div>
            <h1>{info?.name??f.ruleId}</h1><p>{f.message}</p>
            <div className="cs-case-meta"><code>{f.fileName}:{f.line}</code>
              {run?.context&&<span>{run.context.repository} · {scanReference(run)}</span>}
              {run&&<code title={run.context?.headRevision??run.sha256}>{(run.context?.headRevision??run.sha256).slice(0,12)}</code>}
              <span>Semgrep evidence · <Link to={scanLink(scanId)}>Back to scan report</Link></span>
            </div>
            <div className="cs-case-actions">
              <Action to={'/app/detective?'+new URLSearchParams({finding:f.id})}>Investigate with Detective</Action>
              <Action to={'/app/studio?'+new URLSearchParams({scan:scanId,finding:f.id})}>Open in Studio</Action>
            </div>
          </section>
          <section className="cs-connected-evidence">
            <div className="cs-section-heading"><h2>Source evidence</h2>
              <Link to={'/app/rules?'+new URLSearchParams({rule:f.ruleId})}>View rule reference</Link></div>
            <div className="cs-code-card">
              <header><code>{f.fileName}</code><div className="cs-code-tools"><span>Redacted scan snapshot</span>
                <CopyButton text={excerpt.map(line=>line.text).join('\n')} label="Copy source evidence" iconOnly/></div></header>
              <div className="cs-code-scroll" tabIndex={0} role="region" aria-label="Scrollable source evidence">
                <div className="cs-code-grid">{excerpt.map(line=><div className="cs-code-line" key={line.number} data-flagged={line.number===f.line}>
                  <span aria-hidden="true"/><span className="cs-gutter">{line.number}</span>
                  <span/><span/><code><Syntax text={line.text}/></code>
                </div>)}</div>
              </div>
            </div>
          </section>
          <div className="cs-evidence-facts">
            <section className="cs-risk-copy"><h2>Potential impact</h2><p>{info?.impact??f.message}</p>
              {info&&<p className="cs-evidence-note">{info.cwe} · {info.limits}</p>}</section>
            <section className="cs-risk-copy"><h2>Remediation guidance</h2><p>{f.guidance}</p>
              <p className="cs-evidence-note">Rule guidance is separate from model suggestions and the recorded scan result.</p></section>
          </div>
          <section className="cs-connected-evidence">
            <h2>Review history</h2>
            <RequestState loading={history.loading} error={history.error}>{history.value?.length?<ol className="cs-activity">
              {history.value.map(event=><li key={event.version}>{reviewLabels[event.status]} · @{event.actor}
                <p><Time iso={event.createdAt}/></p><blockquote>{event.rationale}</blockquote></li>)}
            </ol>:<p className="ws-muted">No decisions recorded.</p>}</RequestState>
          </section>
        </div>
      </div>
      <form className="cs-decision" onSubmit={save} key={f.reviewVersion} aria-label="Review decision">
        <div className="cs-decision-controls">
          <span>Review decision</span>
          <label><span className="visually-hidden">Decision</span>
            <select className="cs-core-select" name="status" defaultValue={f.status}>{Object.entries(reviewLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
          </label>
          <textarea className="cs-input" name="rationale" aria-label="Rationale" placeholder="Rationale" maxLength={1000} rows={1} aria-describedby="cs-risk-note"/>
          <button type="submit" className="cs-button" disabled={busy}>Save decision</button>
        </div>
        <p className="cs-decision-hint" id="cs-risk-note">Accepting risk requires at least eight characters.</p>
        {error&&<p className="cs-decision-hint" role="alert">{error}</p>}
        {message&&<p className="cs-decision-hint" role="status">{message}</p>}
      </form>
    </div>
  </div>;
}

export function ConnectedCompare({workspaceId}: {workspaceId:string}) {
  const [query,setQuery]=useSearchParams();
  const baseline=query.get('base')??'',current=query.get('head')??'';
  const runs=useWorkspaceResource(workspaceId,'/scans');
  const result=useRemote<ScanComparison>(baseline&&current&&baseline!==current?academicPath(workspaceId,'/scans/'+encodeURIComponent(baseline)+'/compare/'+encodeURIComponent(current)):'');
  const [showDiff,setShowDiff]=useState(false);
  const compared=result.value;
  const before=useWorkspaceResource(workspaceId,'/scans/:id',{id:compared?.baseline??'',enabled:showDiff});
  const after=useWorkspaceResource(workspaceId,'/scans/:id',{id:compared?.current??'',enabled:showDiff});
  const diff=showDiff&&before.value&&after.value&&[before.value.source,after.value.source].every(source=>source.split('\n').length<=800)
    ?changeRows(before.value.source,after.value.source):undefined;
  const groups=compared&&([
    ['Introduced',compared.introduced,compared.current],
    ['Resolved from checked scope',compared.resolved,compared.baseline],
    ['Unchanged',compared.unchanged,compared.current],
  ] as const);
  return <div className="cs-core-page cs-connected-compare">
    <ScanNav/>
    <div className="cs-core-heading"><div><h1>Compare scans</h1>
      <p>Compare two compatible completed scans with the same scope and ruleset.</p></div></div>
    <RequestState loading={runs.loading} error={runs.error}>
      <div className="cs-core-toolbar">
        {(['base','head'] as const).map(key=><label className="cs-compare-select" key={key}>
          <span>{key==='base'?'Baseline scan':'Current scan'}</span>
          <select className="cs-core-select" value={query.get(key)??''}
            onChange={event=>{setShowDiff(false);setQuery(filterQuery(query,key,event.currentTarget.value));}}>
            <option value="">Choose a completed scan</option>{runs.value?.filter(scan=>scan.state==='completed').map(scan=><option key={scan.id} value={scan.id}>
              {scan.fileName} · {scanProfileLabel[scan.profile]} · {date(scan.startedAt)}
            </option>)}
          </select></label>)}
      </div>
    </RequestState>
    <div className="cs-compare-grid">{[baseline,current].flatMap((id,index)=>{
      const run=runs.value?.find(item=>item.id===id);
      return run?[<section key={index} className="cs-core-panel"><h2>{index?'Current':'Baseline'} · <Link to={scanLink(id)}>{run.fileName}</Link></h2>
        <Details items={[{label:'Outcome',value:outcomeLabel(run)},{label:'Revision or source hash',value:<code>{(run.context?.headRevision??run.sha256).slice(0,12)}</code>},
          {label:'Duration',value:durationLabel(run)},{label:'Started',value:<Time iso={run.startedAt}/>}]} />
      </section>]:[];
    })}</div>
    <RequestState loading={result.loading} error={result.error}>
      {groups?<><div className="cs-compare-grid cs-compare-matches">{groups.map(([label,findings,id])=><section key={label} className="cs-core-panel">
        <h2>{label} · {findings.length}</h2>
        {findings.length?<ul>{findings.map(f=><li key={f.id}><SeverityBars severity={f.severity} label/>{' '}
          <Link to={findingLink(id,f.id)}>{lookupRule(f.ruleId)?.name??f.ruleId}</Link><small>{f.fileName}:{f.line}</small></li>)}</ul>:<p className="ws-muted">None in this comparison.</p>}
      </section>)}</div>
      <details className="cs-core-panel cs-compare-source" open={showDiff} onToggle={event=>setShowDiff(event.currentTarget.open)}>
        <summary>Compare stored source</summary>
        <RequestState loading={before.loading||after.loading} error={before.error||after.error}>
          {diff?<div className="cs-suggest-code" role="region" tabIndex={0} aria-label="Redacted source diff">
            {diff.every(row=>row.type==='context')?<p className="cs-core-message">The stored source snapshots are identical.</p>:
              diff.map((row,index)=><div key={index} data-kind={row.type==='addition'?'add':row.type==='deletion'?'del':'context'}>
                <span aria-hidden="true">{row.type==='addition'?'+':row.type==='deletion'?'-':' '}</span>
                <code><Syntax text={(row.right??row.left)?.text??''}/></code>
              </div>)}
          </div>:showDiff&&before.value&&after.value?<p>The source difference exceeds the display limit.</p>:null}
        </RequestState>
      </details></>:<p className="cs-core-message" role="status">Choose two distinct completed scans to view the comparison.</p>}
    </RequestState>
  </div>;
}
