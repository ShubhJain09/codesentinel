import { CircleDot, FileCode, ScanSearch } from 'lucide-react';
import { useEffect, Fragment, useRef, useState, type RefObject } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { activityLabels, type Activity } from '../../app/character/activity';
import { Syntax } from '../../app/workspace/Evidence';
import { academicPath, humanError, request, useRemote } from '../client';
import { useWorkspaceResource } from '../workspace-data';
import { RequestState } from '../Frame';
import { findingLink, outcomeLabel, scanLink } from '../evidence/security-presentation';
import { StudioAssistant, StudioDock } from './StudioDock';
import { StudioExecution } from './StudioExecution';
import { applyProposal, boundProposal, sameProposal } from '../../../shared/proposals';
import type {ReviewEdit} from '../../../shared/prepush';
import type { Finding, Scan, ScanDetail, StudioProposal, WorkingCopy } from '../../../shared/types';

function linesChanged(before:string, after:string) {
  const previous=before.split('\n');
  const next=after.split('\n');
  if (previous.length>800||next.length>800) return 'The diff is limited to 800 lines per version.';
  const width=next.length+1;
  const table=new Uint16Array((previous.length+1)*width);
  for(let i=previous.length-1;i>=0;i--){
    for(let j=next.length-1;j>=0;j--){
      table[i*width+j]=previous[i]===next[j] ? table[(i+1)*width+j+1]!+1
        : Math.max(table[(i+1)*width+j]!,table[i*width+j+1]!);
    }
  }
  const rows:string[]=[];
  let i=0,j=0;
  while(i<previous.length||j<next.length){
    if(i<previous.length&&j<next.length&&previous[i]===next[j]){rows.push('  '+previous[i]);i++;j++;}
    else if(j<next.length&&(i===previous.length||table[i*width+j+1]!>table[(i+1)*width+j]!)){rows.push('+ '+next[j]);j++;}
    else {rows.push('- '+previous[i]);i++;}
  }
  return rows.join('\n');
}

function StudioDiff({before,after,label}:{before:string;after:string;label:string}) {
  const diff=before===after?'No changes':linesChanged(before,after);
  return <pre className="cs-academic-code cs-studio-diff-lines" tabIndex={0} role="region" aria-label={label}>
    {diff.split('\n').map((line,i)=><Fragment key={i}><span data-kind={line.startsWith('+ ')?'add':line.startsWith('- ')?'del':'context'}>
      <Syntax text={line}/></span>{'\n'}</Fragment>)}
  </pre>;
}

function initialProposal(input:string, finding:Finding|undefined) {
  if (!finding || !['CS-003','codesentinel.javascript.dom-html'].includes(finding.ruleId)) return '';
  const lines=input.split('\n');
  const index=finding.line-1;
  if (!lines[index]?.includes('.innerHTML')) return '';
  lines[index]=lines[index]!.replace('.innerHTML','.textContent');
  return lines.join('\n');
}

function Editor({element,value,onChange,label,activeLine}: {
  element:RefObject<HTMLTextAreaElement|null>;value:string;onChange:(value:string)=>void;label:string;activeLine?:number|undefined;
}) {
  const display=useRef<HTMLPreElement>(null);
  return <div className="cs-editor">
    <pre aria-hidden="true" ref={display}>{value.split('\n').map((line,i)=><Fragment key={i}>
      <span className="cs-editor-line" data-match={activeLine===i+1}><span>{i+1}</span><code><Syntax text={line}/></code></span>{'\n'}
    </Fragment>)}</pre>
    <textarea ref={element} aria-label={label} value={value} spellCheck={false} maxLength={32768} onChange={event=>onChange(event.currentTarget.value)}
      onScroll={event=>{if(display.current){display.current.scrollTop=event.currentTarget.scrollTop;display.current.scrollLeft=event.currentTarget.scrollLeft;}}}/>
  </div>;
}

function WorkingEditor({workspaceId,detail,copy,findingId,reports}: {
  workspaceId:string;detail:ScanDetail;copy:WorkingCopy|null;findingId:string;reports:ReturnType<typeof useWorkspaceResource<'/scans'>>;
}) {
  const incomingState=useLocation().state as {detectivePatch?:StudioProposal;reviewEdit?:ReviewEdit}|null;
  const incoming=incomingState?.detectivePatch;
  const incomingReview=incomingState?.reviewEdit;
  const base=detail.source;
  const scan=detail.scan;
  const finding=detail.findings.find(item=>item.id===findingId);
  const [checkpoint,setCheckpoint]=useState(copy);
  const initial=copy?.source??base;
  const preview=finding&&incoming?boundProposal(base,finding,scan):undefined;
  const validated=preview&&sameProposal(incoming,preview)&&applyProposal(initial,preview)!==undefined?preview:undefined;
  const [bound,setBound]=useState(validated);
  const [reviewEdit,setReviewEdit]=useState(()=>{
    return incomingReview&&scan.context?.origin==='pre-push'&&scan.context.id===incomingReview.reviewId
      &&scan.id===incomingReview.scanId&&incomingReview.version===(copy?.version??0)?incomingReview:undefined;
  });
  const [draft,setDraft]=useState(initial);
  const [proposal,setProposal]=useState(()=>incoming?'':initialProposal(initial,finding));
  const [showProposal,setShowProposal]=useState(!!validated||!!reviewEdit);
  const [showDiff,setShowDiff]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState((incoming&&!validated||incomingReview&&!reviewEdit)?'The incoming edit no longer matches this checkpoint. Review the current source before proposing changes.':'');
  const [busy,setBusy]=useState(false);
  const [restore,setRestore]=useState('');
  const versionsPath=academicPath(workspaceId,'/scans/'+scan.id+'/copy/versions');
  const versions=useRemote<{version:number;updatedAt:string}[]>(versionsPath);
  async function restoreDraft() {
    if (!restore||busy) return;
    setBusy(true);setError('');setMessage('');
    try {
      const saved=await request<{source:string}>(versionsPath+'/'+restore);
      setDraft(saved.source);setMessage('Revision '+restore+' loaded into the editor. Save to make it the current checkpoint.');
    } catch(error) {setError(humanError(error));}
    finally {setBusy(false);}
  }
  const navigate=useNavigate();
  const proposedSource=reviewEdit?.source??(bound?applyProposal(draft,bound):proposal);
  async function approve() {
    if(!bound&&!reviewEdit) { setDraft(proposal);setShowProposal(false);setShowDiff(true);return; }
    if(busy||!proposedSource) return;
    if(draft!==(checkpoint?.source??base)) {
      setError('Save your current draft as a checkpoint before approving the edit.');
      return;
    }
    setBusy(true);setError('');setMessage('');
    try {
      const approval=reviewEdit?{
        path:'/prepush/'+reviewEdit.reviewId+'/apply-edit',
        data:{proposalId:reviewEdit.id,approved:true,expectedVersion:checkpoint?.version??0},
      }:{
        path:'/findings/'+bound!.findingId+'/proposal',
        data:{proposal:bound,expectedVersion:checkpoint?.version??0},
      };
      const saved=await request<WorkingCopy>(academicPath(workspaceId,approval.path),{method:'POST',data:approval.data});
      setCheckpoint(saved);setDraft(saved.source);versions.reload();setBound(undefined);setReviewEdit(undefined);setProposal('');
      setShowProposal(false);setShowDiff(true);setMessage('Approved edit saved as a checkpoint. Rescan to verify.');
    } catch(error) {setError(humanError(error));}
    finally {setBusy(false);}
  }
  async function prepare() {
    if(draft===(checkpoint?.source??base))return checkpoint?.version??0;
    const saved=await request<WorkingCopy>(academicPath(workspaceId,'/scans/'+scan.id+'/copy'),{
      method:'POST',data:{source:draft,expectedVersion:checkpoint?.version??0},
    });
    setCheckpoint(saved);setDraft(current=>current===draft?saved.source:current);versions.reload();setMessage('Checkpoint saved.');
    return saved.version;
  }
  async function save(nextScan:boolean) {
    if (busy) return;
    setBusy(true);setError('');setMessage('');
    try {
      const saved=await request<WorkingCopy>(academicPath(workspaceId,'/scans/'+scan.id+'/copy'),{
        method:'POST',data:{source:draft,expectedVersion:checkpoint?.version??0},
      });
      setCheckpoint(saved);setDraft(current=>current===draft?saved.source:current);versions.reload();setMessage('Checkpoint saved.');
      if (nextScan) {
        const report=await request<Scan>(academicPath(workspaceId,'/scans'),{method:'POST',data:{copyId:saved.id},key:crypto.randomUUID()});
        navigate(scanLink(report.id)+(finding?'?'+new URLSearchParams({finding:finding.id}):''));
      }
    } catch (error) {setError(humanError(error));}
    finally {setBusy(false);}
  }
  function exportSource() {
    const url=URL.createObjectURL(new Blob([draft],{type:'text/plain;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;link.download=scan.fileName.split('/').pop()?.replace(/[^a-zA-Z0-9_.-]/g,'_')||'working-copy.txt';
    link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const [runtimeCue,setRuntimeCue]=useState<Activity>('idle');
  const [runner,setRunner]=useState('Checking local runner…');
  const editor=useRef<HTMLTextAreaElement>(null);
  const context=scan.context;
  const dirty=draft!==(checkpoint?.source??base);
  const cue:Activity=runtimeCue!=='idle'?runtimeCue:busy?'preparing':showProposal?'approval':'idle';
  useEffect(()=>{
    if(runtimeCue!=='verified'&&runtimeCue!=='interrupted')return;
    const timer=window.setTimeout(()=>setRuntimeCue('idle'),2200);
    return ()=>window.clearTimeout(timer);
  },[runtimeCue]);

  function focusFinding() {
    if(!editor.current||!finding)return;
    const offset=draft.split('\n').slice(0,finding.line-1).join('\n').length+(finding.line>1?1:0);
    editor.current.focus({preventScroll:true});
    editor.current.setSelectionRange(offset,offset);
    editor.current.scrollTop=Math.max(0,(finding.line-4)*21);
    editor.current.dispatchEvent(new Event('scroll'));
  }
  const findingHref=finding?findingLink(scan.id,finding.id):null;
  const activeLine=finding&&draft.split('\n')[finding.line-1]===base.split('\n')[finding.line-1]?finding.line:undefined;
  return <StudioDock revealAssistant={showProposal}
    tools={<>
      <Link className="cs-button" to={scanLink(scan.id)}>Original scan</Link>
      {context?.origin==='pre-push'&&<Link className="cs-button" to={'/app/pre-push?'+new URLSearchParams({review:context.id})}>Back to pre-push review</Link>}
      <span className="cs-studio-state">{runner}</span>
      <button className="cs-button" type="button" disabled={busy} title="Save checkpoint (⌘S or Ctrl+S)" onClick={()=>void save(false)}>
        <CircleDot size={14} aria-hidden="true"/> Save checkpoint
      </button>
      <button className="cs-button cs-button-primary" type="button" disabled={busy} onClick={()=>void save(true)}>
        <ScanSearch size={14} aria-hidden="true"/> Rescan working copy
      </button>
    </>}
    files={<StudioFiles reports={reports} current={scan}/>}
    editor={<>
      <section className="cs-connected-editor" aria-label="Working copy editor" onKeyDown={event=>{
        if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){
          event.preventDefault();if(!busy)void save(false);
        }
      }}>
        <div className="cs-studio-tabs" aria-label="Active source file" role="group"><span className="cs-studio-tab" data-current="true">
          <FileCode size={14} aria-hidden="true"/>{scan.fileName}{dirty&&<span title="Unsaved changes" aria-hidden="true">●</span>}</span>
          <button className="cs-button" type="button" aria-expanded={showDiff} onClick={()=>setShowDiff(value=>!value)}>Show diff</button>
        </div>
        <div className="cs-studio-crumb"><span title={context?.headRevision??scan.sha256}>
          {context?.repository??'Stored scan'} · <code>{context?.headRef??scan.language}</code>
        </span><span>{checkpoint?'Saved revision '+checkpoint.version:'Original scan snapshot'}</span></div>
        <div className="cs-connected-editor-actions">
          <button className="cs-button" type="button" aria-expanded={showProposal} onClick={()=>{
            setShowProposal(value=>!value);if(!bound&&!proposal)setProposal(draft);
          }}>Proposed change</button>
          <button className="cs-button" type="button" onClick={exportSource}>Export edited source</button>
          {finding&&<button className="cs-button" type="button" onClick={focusFinding}>Go to line {finding.line}</button>}
        </div>
        <Editor element={editor} value={draft} onChange={setDraft} label={'Edit '+scan.fileName} activeLine={activeLine}/>
        {message&&<p className="cs-studio-editor-notice" role="status">{message}</p>}
        {error&&<p className="cs-studio-editor-notice" role="alert">{error}</p>}
      </section>
      {showDiff&&<section className="cs-connected-diff">
        <div className="cs-connected-diff-head"><h2>Diff against stored source</h2>
          <button className="cs-button" type="button" onClick={()=>setShowDiff(false)}>Close diff</button></div>
        <StudioDiff before={base} after={draft} label="Scrollable change diff"/>
        <details><summary>Original stored source</summary><pre className="cs-academic-code" tabIndex={0} role="region" aria-label="Scrollable original source">{base}</pre></details>
      </section>}
    </>}
    output={<StudioExecution workspaceId={workspaceId} scan={scan} draft={draft} version={checkpoint?.version??0}
      dirty={dirty} busy={busy} diff={linesChanged} prepare={prepare} onActivity={setRuntimeCue} onRunner={setRunner}
      rescan={()=>void save(true)} saveApproval={saved=>{
        setCheckpoint(saved);setDraft(current=>current===draft?saved.source:current);versions.reload();setShowDiff(true);
        setMessage('Approved debug edit saved. Run the new revision or rescan it to verify.');
      }}/>}
    assistant={<StudioAssistant activity={cue} description={activityLabels[cue]}>
      {showProposal&&<section className="cs-studio-proposal">
        <h2>Proposed change</h2>
        <details open><summary>Preview proposed diff</summary>
          {proposedSource===undefined
            ?<p role="region" aria-label="Proposed diff">The original line changed. Reject this proposal and review the current text.</p>
            :<StudioDiff before={draft} after={proposedSource} label="Proposed diff"/>}
        </details>
        <div className="cs-studio-actions">
          <button className="cs-button" type="button" disabled={busy||!proposedSource?.trim()} onClick={()=>void approve()}>Accept into working copy</button>
          <button className="cs-button" type="button" disabled={busy} onClick={()=>{
            setBound(undefined);setReviewEdit(undefined);setProposal('');setShowProposal(false);
          }}>Reject proposal</button>
        </div>
        {bound||reviewEdit?<details><summary>View proposed source</summary>
          <pre className="cs-academic-code" tabIndex={0} role="region" aria-label="Read-only proposed source">{proposedSource??''}</pre>
        </details>:(
        <label className="cs-studio-proposal-input">Proposed source<textarea value={proposedSource??''}
          onChange={event=>setProposal(event.currentTarget.value)} maxLength={32768}/></label>)}
      </section>}
      {finding&&<section className="cs-studio-work-context">
        <h2>Scanner finding</h2><code>{finding.ruleId} · line {finding.line}</code><p>{finding.guidance}</p>
        <div className="cs-studio-actions"><Link className="cs-button" to={findingHref!}>Return to finding</Link>
          <Link className="cs-button" to={'/app/detective?'+new URLSearchParams({finding:finding.id})}>Open related finding guidance</Link></div>
      </section>}
      <section className="cs-studio-checkpoints">
        <h2>Checkpoints</h2>
        <RequestState loading={versions.loading} error={versions.error}>
          {versions.value?.length?<><label>Checkpoint to restore<select value={restore} onChange={event=>setRestore(event.currentTarget.value)}>
            <option value="">Choose revision</option>{versions.value.map(version=><option key={version.version} value={version.version}>
              Revision {version.version} · {new Date(version.updatedAt).toLocaleString()}
            </option>)}
          </select></label><button className="cs-button" type="button" disabled={busy||!restore} onClick={()=>void restoreDraft()}>Load into editor</button></>:
            <p>Save a checkpoint to record your first editable revision.</p>}
        </RequestState>
      </section>
    </StudioAssistant>}
    status={<><code>{scan.language}</code><span>{dirty?'Unsaved changes':checkpoint?'Revision '+checkpoint.version:'Scan snapshot'}</span>
      <span>{context?.headRevision?'Revision '+context.headRevision.slice(0,12):'Input '+scan.sha256.slice(0,12)}</span>
      <span>Semgrep {scan.engineVersion} · {outcomeLabel(scan)}</span></>}
  />;
}

function StudioFiles({reports,current}:{reports:ReturnType<typeof useWorkspaceResource<'/scans'>>;current?:Scan}) {
  const [query,setQuery]=useState('');
  const files=(reports.value??[]).filter(scan=>scan.state==='completed'&&scan.id!==current?.id)
    .filter(scan=>[scan.fileName,scan.context?.repository].join(' ').toLowerCase().includes(query.trim().toLowerCase())).slice(0,35);
  return <>
    <h2>Working-copy files</h2>
    {current&&<span className="cs-studio-file" aria-current="true" title={current.fileName}><FileCode size={15} aria-hidden="true"/><span>{current.fileName}</span></span>}
    <input aria-label="Find a scanned file" type="search" placeholder="Find a scanned file…" value={query} onChange={event=>setQuery(event.currentTarget.value)}/>
    <RequestState loading={reports.loading} error={reports.error}>
      {files.map(scan=><Link key={scan.id} className="cs-studio-file" title={scan.fileName}
        to={'/app/studio?'+new URLSearchParams({scan:scan.id})}><FileCode size={15} aria-hidden="true"/><span>{scan.fileName}<small>{scan.profile==='working-copy'?'Rescan':'Scan'} · {new Date(scan.startedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</small></span></Link>)}
      {!files.length&&<p className="ws-muted">{current?'No other completed scans match.':'No completed scans yet.'}</p>}
    </RequestState>
  </>;
}

export function ConnectedStudio({workspaceId,scanId,findingId}:{workspaceId:string;scanId:string;findingId:string}) {
  const reports=useWorkspaceResource(workspaceId,'/scans',{watch:true,retain:true});
  const base=scanId?academicPath(workspaceId,'/scans/'+scanId):'';
  const detail=useWorkspaceResource(workspaceId,'/scans/:id',{id:scanId,retain:true});
  const copy=useRemote<WorkingCopy|null>(detail.value?.scan.state==='completed'?base+'/copy':'');
  const scanning=detail.value?.scan.state==='scanning';
  useEffect(()=>{
    if(!scanning||detail.error)return;
    const timer=setTimeout(detail.reload,900);
    return ()=>clearTimeout(timer);
  },[scanning,detail.value,detail.reload,detail.error]);
  if(detail.value?.scan.state==='completed'&&copy.value!==undefined)
    return <WorkingEditor key={scanId} workspaceId={workspaceId} detail={detail.value} copy={copy.value} findingId={findingId} reports={reports}/>;
  return <StudioDock
    tools={<span className="cs-studio-state">{scanning?'Waiting for Semgrep':scanId?'Opening scan':'No working copy open'}</span>}
    files={<StudioFiles reports={reports}/>}
    editor={<section className="cs-connected-studio-empty">
      <FileCode size={32} aria-hidden="true"/>
      <h2>{scanning?'Scanning the imported snapshot…':scanId&&detail.loading?'Opening the scan…':'Open a working copy'}</h2>
      {(detail.error||copy.error)&&<p role="alert">{detail.error||copy.error}</p>}
      {detail.value&&detail.value.scan.state!=='completed'&&!scanning&&
        <p>This run {outcomeLabel(detail.value.scan).toLowerCase()}. Open a completed scan to edit its source.</p>}
      {!scanning&&<p>Choose a completed scan, or bring in source through a repository or pre-push review.</p>}
      <div className="cs-studio-actions"><Link className="cs-button cs-button-primary" to="/app/scans">Browse scans</Link>
        <Link className="cs-button" to="/app/repositories">Browse repositories</Link>
        <Link className="cs-button" to="/app/pre-push">Pre-push review</Link></div>
    </section>}
    assistant={<StudioAssistant activity={scanning?'attention':'idle'} description="Workspace context">
      <p>Open a scanner finding to bring its evidence and proposed edits into Studio.</p><Link className="cs-button" to="/app/findings">Browse findings</Link>
    </StudioAssistant>}
    status={<span>Studio · {scanning?'Preparing source':'No editor file selected'}</span>}
  />;
}
