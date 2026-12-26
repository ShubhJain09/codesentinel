import { useEffect,useState,type FormEvent } from 'react';
import { type Activity } from '../../app/character/activity';
import { Link } from 'react-router-dom';
import { academicPath,humanError,request } from '../client';
import { useWorkspaceResource } from '../workspace-data';
import type { Execution,ExecutionAction,StudioDebug } from '../../../shared/execution';
import type { Scan,WorkingCopy } from '../../../shared/types';

const names={run:'Run',check:'Check',test:'Tests'};
const status=(run:Execution)=>run.status.replaceAll('_',' ')+(run.exitCode===null?'':' · exit '+run.exitCode)
  +(run.durationMs===null?'':' · '+run.durationMs+' ms');

export function StudioExecution({workspaceId,scan,draft,version,dirty,busy,prepare,saveApproval,rescan,diff,onActivity,onRunner}:{
  workspaceId:string;scan:Scan;draft:string;version:number;dirty:boolean;busy:boolean;
  onActivity:(activity:Activity)=>void;onRunner:(message:string)=>void;
  prepare:()=>Promise<number>;saveApproval:(copy:WorkingCopy)=>void;rescan:()=>void;diff:(before:string,after:string)=>string;
}) {
  const feed=useWorkspaceResource(workspaceId,'/scans/:id/executions',{id:scan.id,retain:true});
  const path=academicPath(workspaceId,'/scans/'+scan.id+'/executions');
  const [selected,setSelected]=useState('');
  const [hidden,setHidden]=useState(false);
  const [command,setCommand]=useState('');
  const [info,setInfo]=useState('');
  const [error,setError]=useState('');
  const [pending,setPending]=useState(false);
  const [share,setShare]=useState(false);
  const [debug,setDebug]=useState<{runId:string;reply:StudioDebug;requestedEdit:boolean}>();
  const [compare,setCompare]=useState(false);
  const history=feed.value?.runs??[];
  const run=history.find(item=>item.id===selected)??history[0];
  const active=history.find(item=>item.status==='running');
  const supported=['python','javascript','typescript'].includes(scan.language);
  const previous=run?history.slice(history.indexOf(run)+1).find(item=>item.action===run.action&&item.status!=='running'):undefined;
  const isCurrent=!!run&&!dirty&&run.version===version;
  const disabled=!supported||!feed.value?.ready||feed.value.busy||!!active||busy||pending;
  useEffect(()=>{
    if(!active&&!feed.value?.busy&&feed.value?.ready)return;
    const timer=setTimeout(feed.reload,active?550:1800);
    return ()=>clearTimeout(timer);
  },[active,feed.value,feed.reload]);
  async function perform(work:()=>Promise<void>) {
    if(pending)return;
    setPending(true);setError('');
    try {await work();}
    catch(error){setError(humanError(error));}
    finally {setPending(false);feed.reload();}
  }
  function launch(action:ExecutionAction) {
    if(disabled)return;
    void perform(async()=>{
      const expectedVersion=await prepare();
      const run=await request<Execution>(path,{method:'POST',data:{action,expectedVersion}});
      setSelected(run.id);setDebug(undefined);setShare(false);setHidden(false);setInfo('');setCompare(false);
    });
  }
  function cancel() {
    if(!active)return;
    void perform(async()=>{
      await request(path+'/'+active.id+'/cancel',{method:'POST',data:{}});
    });
  }
  function fileInfo(){
    setInfo(scan.fileName+' · '+scan.language+' · '+new TextEncoder().encode(draft).length+' bytes · '
      +(dirty?'unsaved changes':version?'saved revision '+version:'original scan snapshot'));
    setHidden(false);
  }
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const value=command.trim().toLowerCase();
    setCommand('');setError('');
    if(value==='clear'){setHidden(true);setInfo('');}
    else if(value==='file')fileInfo();
    else if(value==='scan'&&!busy&&!pending)rescan();
    else if(value==='stop'&&active&&!pending)cancel();
    else if(value==='run'&&!disabled)launch('run');
    else if(value==='check'&&!disabled)launch('check');
    else if(value==='test'&&!disabled&&scan.language!=='typescript')launch('test');
    else setError('Choose an available command: run, check, test, scan, file, clear or stop.');
  }
  function ask(propose:boolean){
    if(!run||!share||!isCurrent)return;
    void perform(async()=>{
      const reply=await request<StudioDebug>(path+'/'+run.id+'/debug',{method:'POST',data:{share,propose}});
      setDebug({runId:run.id,reply,requestedEdit:propose});
    });
  }
  function decide(action:'approve'|'reject'){
    if(!debug?.reply.proposal||!run||debug.runId!==run.id)return;
    void perform(async()=>{
      const copy=await request<WorkingCopy>(path+'/'+run.id+'/'+action,{method:'POST',data:{
        proposalId:debug.reply.proposal!.id,expectedVersion:version,
      }});
      if(action==='approve')saveApproval(copy);
      const {answer,provider,model}=debug.reply;
      setDebug({...debug,reply:{answer,provider,model}});
    });
  }
  const reply=debug?.runId===run?.id?debug?.reply:undefined;
  const runnerLabel=active?'Environment running · '+names[active.action]:feed.value?.busy?'Environment busy':
    feed.value?.ready?'Local isolated runner ready':feed.loading?'Checking local runner…':'Local execution unavailable. Editing and Semgrep are available.';
  const cue:Activity=active?(active.action==='test'?'testing':'verifying'):
    pending?'attention':reply?.proposal&&isCurrent?'approval':run?.status==='completed'&&isCurrent?'verified':
    run&&isCurrent&&(run.status==='failed'||run.status==='timed_out'||run.status==='cancelled')?'interrupted':'idle';
  useEffect(()=>{onRunner(runnerLabel);},[onRunner,runnerLabel]);
  useEffect(()=>{onActivity(cue);},[cue,onActivity]);
  return <section className="cs-connected-terminal" aria-label="Studio terminal">
    <p role="status">{runnerLabel}</p>
    {feed.error&&<p role="alert">{feed.error}</p>}
    <div className="cs-academic-controls">
      <button className="cs-button" onClick={()=>launch('run')} disabled={disabled}>Run current file</button>
      <button className="cs-button" onClick={()=>launch('check')} disabled={disabled}>{scan.language==='typescript'?'Compile check':'Syntax check'}</button>
      <button className="cs-button" onClick={()=>launch('test')} disabled={disabled||scan.language==='typescript'}>Run tests</button>
      <button className="cs-button" onClick={cancel} disabled={!active||pending}>Stop execution</button>
      <button className="cs-button" onClick={fileInfo}>File information</button>
      <button className="cs-button" onClick={()=>{setHidden(true);setInfo('');}}>Clear terminal</button>
    </div>
    {!supported&&<p>This file is supported for static analysis only.</p>}
    {info&&<p role="status">{info}</p>}{error&&<p role="alert">{error}</p>}
    {history.length>0&&<div className="cs-academic-controls">
      <label>Execution history<select value={run?.id??''} onChange={event=>{setSelected(event.currentTarget.value);setHidden(false);setDebug(undefined);setShare(false);setCompare(false);}}>
        {history.map(item=><option key={item.id} value={item.id}>{names[item.action]} · revision {item.version} · {item.status.replaceAll('_',' ')} · {new Date(item.startedAt).toLocaleString()}</option>)}
      </select></label>
      {previous&&<button className="cs-button" onClick={()=>setCompare(value=>!value)} aria-expanded={compare}>Compare with previous execution</button>}
    </div>}
    {run&&!hidden&&<div aria-label="Execution result">
      <p role="status">{run.language} · revision {run.version} · {status(run)}</p>
      {!isCurrent&&<p className="ws-muted">Saved result from an earlier editor snapshot.</p>}
      {run.rescan&&<p><Link to={'/app/scans/'+run.rescan.id}>Open Semgrep rescan</Link> · {run.rescan.state==='completed'
        ?(run.rescan.findingsCount?run.rescan.findingsCount+' recorded findings':'No rule matched in this scan')
        :run.rescan.state.replaceAll('_',' ')}</p>}
      {run.truncated&&<p>Execution stopped after reaching the output limit.</p>}
      <div className="cs-terminal-streams"><div><h3>Standard output</h3><pre className="cs-academic-code cs-academic-terminal-output" aria-label="Standard output" role="region" tabIndex={0}>{run.stdout||'No standard output.'}</pre></div>
      <div><h3>Standard error</h3><pre className="cs-academic-code cs-academic-terminal-output" aria-label="Standard error" role="region" tabIndex={0}>{run.stderr||'No standard error.'}</pre></div></div>
    </div>}
    {run&&previous&&compare&&<section aria-label="Execution comparison">
      <h3>Execution comparison</h3><p>Revision {previous.version} ({status(previous)}) → revision {run.version} ({status(run)})</p>
      <pre className="cs-academic-code cs-academic-terminal-output" role="region" aria-label="Output diff" tabIndex={0}>{diff(previous.stdout+'\n'+previous.stderr,run.stdout+'\n'+run.stderr)}</pre>
      <p>Use Semgrep to compare security findings separately. A successful execution is a runtime result.</p>
    </section>}
    <details className="cs-terminal-command">
      <summary>Command input</summary>
    <form className="cs-academic-controls" onSubmit={submit}>
      <label>Studio command<input value={command} onChange={event=>setCommand(event.currentTarget.value)} maxLength={16} placeholder="run / check / test"/></label>
      <button className="cs-button">Submit command</button>
    </form>
    </details>
    {run&&(run.status==='failed'||run.status==='timed_out')&&<section aria-label="Debug execution with Detective">
      <h3>Debug with Code Detective</h3>
      {feed.value?.canDebug?<><label><input type="checkbox" checked={share} onChange={event=>setShare(event.currentTarget.checked)}/>
        {' '}Share this authorized synthetic working copy and redacted diagnostic excerpt with the configured provider.</label>
        {!isCurrent&&<p>Run the current revision before sharing or approving an edit.</p>}
        <div className="cs-academic-controls">
          <button className="cs-button" disabled={!share||!isCurrent||pending} onClick={()=>ask(false)}>Explain execution error</button>
          <button className="cs-button" disabled={!share||!isCurrent||pending} onClick={()=>ask(true)}>Propose a correction</button>
        </div>
      </>:<p>External debugging requires a configured provider and a curated synthetic PR working copy.</p>}
      {pending&&<p role="status">Working on the requested action…</p>}
      {reply&&<><h4>{reply.provider} · {reply.model}</h4><p className="cs-academic-answer">{reply.answer}</p>
        {debug?.requestedEdit&&!reply.proposal&&<p>No editable proposal is available for this run.</p>}
        {reply.proposal&&<><h4>Preview proposed correction</h4>
          <pre className="cs-academic-code cs-academic-terminal-output" role="region" aria-label="Debug proposal diff" tabIndex={0}>{diff(draft,reply.proposal.source)}</pre>
          <div className="cs-academic-controls"><button className="cs-button" disabled={!isCurrent||pending||busy} onClick={()=>decide('approve')}>Approve and save debug edit</button>
            <button className="cs-button" disabled={pending} onClick={()=>decide('reject')}>Reject debug edit</button></div></>}
      </>}
    </section>}
  </section>;
}
