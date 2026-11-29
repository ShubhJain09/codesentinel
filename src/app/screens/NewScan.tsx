import { ClipboardList, GitBranch, GitPullRequest, ScanSearch } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { PullRequest } from '../../data/fixtures';
import { RULES, RULESET_VERSION } from '../../data/rules';
import { isScannable, scanPullRequest, type ScanResult } from '../../lib/scanner';
import { scanHref, useFixtureWorkspace } from '../workspace/fixture';
import { Ledger, SeverityBars } from '../workspace/foundation';
import { ScanNav } from './ScanWorkspace';
import { scanWorkingCopy, snapshotFiles } from '../demo/workingCopy';
import { demoScope, useDemo } from '../demo/state';
import { prOf, resultFor } from '../../lib/store';
import { startScanActivity } from '../character/scanActivity';

const modes=[['branch','Branch',GitBranch],['pull','Pull request',GitPullRequest],['paste','Paste code',ClipboardList]] as const;
type Mode=(typeof modes)[number][0];

export function NewScan() {
  const workspace=useFixtureWorkspace();
  const workspaceId=useDemo().workspace;
  const [query]=useSearchParams();
  const navigate=useNavigate();
  const first=workspace.repositories.find(item=>item.name===query.get('repo'))??workspace.repositories[0];
  const [repo,setRepo]=useState(first?.name??'');
  const [number,setNumber]=useState(Number(query.get('pr'))||first?.pulls[0]?.number||0);
  const [mode,setMode]=useState<Mode>(query.has('pr')?'pull':'branch');
  const [file,setFile]=useState('sample.js');
  const [text,setText]=useState('');
  const [result,setResult]=useState<ScanResult>();
  const [status,setStatus]=useState('idle');
  const repository=workspace.repositories.find(value=>value.name===repo);
  const pr=repository?.pulls.find(value=>value.number===number)??repository?.pulls[0];
  const [branch,setBranch]=useState(pr?.branch??'');
  const branchOptions=[...new Set(repository?.pulls.flatMap(item=>[item.branch,item.base])??[])];
  const ref=branchOptions.includes(branch)?branch:pr?.branch??'';
  const blocked=pr?.files.filter(file=>!isScannable(file))??[];
  const canScan=mode==='paste'?Boolean(text.trim()&&file.trim()):Boolean(pr);
  function submit(event:FormEvent) {
    event.preventDefault();
    if(status==='running'||!canScan)return;
    setResult(undefined);setStatus('running');
    const finishActivity=startScanActivity(JSON.stringify([demoScope(),workspaceId]));
    const showResult=(scan:ScanResult)=>{setResult(scan);finishActivity(scan.outcome.kind);};
    const fail=()=>{setStatus('error');finishActivity('failed');};
    requestAnimationFrame(()=>{
      if(mode==='pull'&&pr) {
        const scan=workspace.startScan(repo,pr.number);
        if(scan){finishActivity(resultFor(prOf(scan)).outcome.kind);navigate(scanHref(scan.id));return;}
        fail();return;
      }
      if(mode==='branch'&&pr){
        const snapshot=workspace.getPull(repo,pr.number);
        if(snapshot) showResult(scanWorkingCopy(snapshot.pr,snapshotFiles(snapshot,ref)));
        else {fail();return;}
      } else {
        const path=file.trim().split('/').at(-1)??'sample.js';
        const lines=text.split('\n').map((value,index)=>({kind:'add' as const,oldNo:null,newNo:index+1,text:value}));
        const input:PullRequest={repo:'local-preview',number:0,title:'Pasted input',author:'Local preview',branch:'local',base:'',
          summary:'In-memory preview',files:[{path,status:'added',additions:lines.length,deletions:0,hunks:[{header:'Local input',lines}]}]};
        showResult(scanPullRequest(input));
      }
      setStatus('idle');
    });
  }
  return <div className="cs-core-page cs-scans-page"><ScanNav/><div className="cs-core-heading"><div><h1>New scan</h1>
    <p>Run the deterministic scanner on the selected input. Code Detective and GitHub are separate from the scan.</p></div></div>
    <div className="cs-new-grid"><form className="cs-account-form" onSubmit={submit}>
      <fieldset className="cs-new-modes"><legend>Input</legend>{modes.map(([key,label,Icon])=><label key={key} data-current={mode===key}>
        <input type="radio" name="scan-input" checked={mode===key} onChange={()=>{setMode(key);setResult(undefined);}}/>
        <Icon size={17} aria-hidden="true"/><strong>{label}</strong><small>{key==='pull'?'Check added lines':key==='branch'?'Check recorded sample text':'Check text in memory'}</small></label>)}</fieldset>
      {mode!=='paste' ? <div className="cs-new-selects"><label>Repository<select value={repo} onChange={event=>{
        const value=event.currentTarget.value;setRepo(value);setNumber(0);setResult(undefined);
      }}>{workspace.repositories.map(item=><option key={item.name}>{item.name}</option>)}</select></label>
      {mode==='branch' ? <label>Branch<select value={ref} onChange={event=>setBranch(event.currentTarget.value)}>{branchOptions.map(value=><option key={value}>{value}</option>)}</select></label>
        : <label>Pull request<select value={pr?.number??''} onChange={event=>setNumber(Number(event.currentTarget.value))}>{repository?.pulls.map(item=><option key={item.number} value={item.number}>#{item.number} {item.title}</option>)}</select></label>}</div>
      : <><label>File name<input maxLength={80} value={file} onChange={event=>setFile(event.currentTarget.value)} required/></label>
        <label>Source<textarea rows={12} maxLength={30000} value={text} onChange={event=>setText(event.currentTarget.value)} spellCheck={false} placeholder="Paste sample JavaScript, TypeScript or Markdown" required/></label>
        <div><button className="cs-button" type="button" onClick={()=>setText('export const ready = true;')}>Insert sample</button></div></>}
      {mode==='pull'&&blocked.length>0&&<p className="ws-inline-note ws-inline-warn">{blocked.length} {blocked.length===1?'file is':'files are'} not scannable. The run will fail and report why.</p>}
      <p className="ws-muted">{mode==='pull'?'Only added lines are evaluated. The resulting report is stored in this browser.':'This preview scans supported input as a local snapshot. The result stays on this page.'}</p>
      <div className="cs-report-export"><button type="submit" className="cs-button cs-button-primary" disabled={!canScan||status==='running'}><ScanSearch size={15} aria-hidden="true"/>{status==='running'?'Scanning…':'Run scan'}</button><Link className="cs-button" to="/app/scans">Cancel</Link></div>
      <p role="status">{status==='running'?'Scanner is checking the selected input.':''}</p>
      {status==='error'&&<p role="alert">The selected pull request is unavailable.</p>}
      {result&&<section className="cs-core-panel"><h2>Local preview result</h2><Ledger items={[
        {label:'Execution',value:result.outcome.kind==='failed'?'Failed before rules ran':'Completed'},
        {label:'Outcome',value:result.outcome.kind==='failed'?result.outcome.reason:result.outcome.kind==='clean'?'No rule matched':`${result.outcome.findings.length} matches`},
        {label:'Coverage',value:`${result.filesScanned} files · ${result.linesScanned} lines`},{label:'Review',value:'Preview only'},
      ]}/>{result.outcome.kind==='findings'&&<ul>{result.outcome.findings.map((finding,i)=><li key={finding.fingerprint+i}>
        <Link to={`/app/rules?rule=${finding.ruleId}`}>{finding.ruleId}</Link> · {finding.filePath}:{finding.line}</li>)}</ul>}
      {result.outcome.kind==='clean'&&<p>This outcome applies only to the checked text.</p>}</section>}
    </form><aside className="cs-repo-aside"><section><h2>What gets checked</h2><Ledger items={[
      {label:'Input',value:mode==='pull'?'Pull request added lines':mode==='branch'?'Recorded branch text':'Pasted file'},
      {label:'Engine',value:'Highlight browser scanner'},{label:'Ruleset',value:RULESET_VERSION},{label:'Output',value:mode==='pull'?'Local report':'In-memory result'},{label:'AI used',value:'No'},
    ]}/></section><section><h2>Rules in this run</h2><ul>{RULES.map(rule=><li key={rule.id}><Link to={`/app/rules?rule=${rule.id}`}><SeverityBars severity={rule.severity}/> {rule.name}</Link></li>)}</ul></section></aside></div>
  </div>;
}
