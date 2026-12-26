import {useEffect,useState,type FormEvent} from 'react';
import {Link,useNavigate,useSearchParams} from 'react-router-dom';
import {academicPath,humanError,request,useAcademic} from '../client';
import { useWorkspaceResource } from '../workspace-data';
import {Action,Details,RequestState} from '../Frame';
import {changeKind,changeLimits,changeRows,unifiedChange,type ChangeFile,type CommitPreview,type PrePushReview,
  type ReviewEdit,type ReviewFile,type ReviewValidation} from '../../../shared/prepush';
import {scanLink,scanProfileLabel} from '../evidence/security-presentation';
import { ChangeNavigator, PatchEvidence, RevisionLabel } from './ChangeWorkspace';
import { ArrowDownRight, ArrowRight, FileUp, GitCompare, History, Terminal, Upload } from 'lucide-react';
import { CopyButton } from '../../app/workspace/Evidence';
import './contributions.css';
import type {Scan} from '../../../shared/types';

const exportCommand='node scripts/export-prepush.mjs --repo /path/to/repo --base HEAD --mode worktree > review.json';
const reviewLink=(id:string)=>'/app/pre-push?'+new URLSearchParams({review:id});
const studioLink=(scan:string)=>'/app/studio?'+new URLSearchParams({scan});
const providerName=(id:string)=>id==='groq'?'Groq':id==='openai'?'OpenAI':'the configured AI provider';
const supported=(file:ChangeFile)=>!!file.after?.trim()&&/\.(?:js|ts|py)$/.test(file.path);

function download(name:string,body:string){
  const href=URL.createObjectURL(new Blob([body],{type:'text/plain;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=href;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
}

export function PrePushWorkspace({workspaceId}: {workspaceId:string}) {
  const [query]=useSearchParams();
  const navigate=useNavigate();
  const base=academicPath(workspaceId,'/prepush');
  const history=useWorkspaceResource(workspaceId,'/prepush',{retain:true});
  const reviewId=query.get('review')??'';
  const valid=/^live_[a-f0-9-]+$/.test(reviewId);
  const detail=useWorkspaceResource(workspaceId,'/prepush/:id',{id:reviewId,enabled:valid,retain:true});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [fileName,setFileName]=useState('');
  const pending=detail.value?.files.some(file=>file.validation?.state==='scanning')??false;
  useEffect(()=>{
    if(!pending)return;
    const poll=setInterval(detail.reload,1000);
    return ()=>clearInterval(poll);
  },[pending,detail.reload]);
  async function importFile(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget,data=new FormData(form),file=data.get('changes');
    if(busy||!(file instanceof File)||!file.size)return;
    setBusy(true);setError('');
    try{
      const patch=/\.(?:patch|diff)$/i.test(file.name);
      if(file.size>(patch?changeLimits.bytes:200*1024))throw new Error('The selected file exceeds the review limit.');
      const text=await file.text();
      let input:object;
      if(patch) input={patch:text,baseReview:data.get('baseReview')||undefined};
      else {
        try{input={bundle:JSON.parse(text) as unknown};}
        catch{throw new Error('Choose a CodeSentinel Git export or a unified .patch or .diff file.');}
      }
      const result=await request<PrePushReview>(base,{method:'POST',data:input});
      form.reset();setFileName('');history.reload();navigate(reviewLink(result.id));
    }catch(failure){setError(humanError(failure));}
    finally{setBusy(false);}
  }

  return <div className="cs-core-page cs-academic cs-contribution-workspace cs-prepush-workspace">
    <header className="cs-core-heading cs-contribution-title"><div><h1><GitCompare size={25} aria-hidden="true"/>Pre-push review</h1>
      <p>Review local changes, run security checks and prepare a commit.</p></div>
      <Action to="/app/integrations">GitHub repository access</Action></header>
    {detail.value&&<ReviewPanel key={detail.value.id} review={detail.value} workspace={workspaceId} reload={detail.reload}/>}
    {(detail.loading||detail.error)&&<RequestState loading={detail.loading} error={detail.error}>{null}</RequestState>}
    <details className="cs-contribution-section cs-prepush-import" open={!valid||undefined}>
      <summary><Upload size={16} aria-hidden="true"/> Import changes or reopen a review</summary>
      <div className="cs-prepush-import-grid">
        <section aria-labelledby="cs-prepush-intake" className="cs-prepush-intake">
          <header><span className="cs-directory-icon"><FileUp size={19} aria-hidden="true"/></span>
            <div><h2 id="cs-prepush-intake">Bring in local changes</h2>
              <p>Choose a CodeSentinel export or a unified Git patch. Importing leaves your checkout untouched.</p></div>
          </header>
          <form className="cs-academic-form" onSubmit={event=>void importFile(event)} aria-busy={busy}>
            <label className="cs-prepush-picker"><strong>Git export or patch</strong>
              <input name="changes" type="file" accept=".json,.patch,.diff" required disabled={busy}
                onChange={event=>setFileName(event.currentTarget.files?.[0]?.name??'')} aria-describedby="cs-prepush-filetypes"/>
              <small id="cs-prepush-filetypes">CodeSentinel .json export, unified .patch, or .diff</small>
            </label>
            {!!history.value?.length&&<label>Base snapshots for a contextual patch <select name="baseReview" defaultValue="">
              <option value="">No saved base</option>{history.value.map(item=><option key={item.id} value={item.id}>
                {item.repository??'Local changes'} · {item.base?.slice(0,12)??item.mode} · {new Date(item.createdAt).toLocaleString()}</option>)}
            </select></label>}
            <div><button type="submit" className="cs-button cs-button-primary" disabled={busy||!fileName}>
              {busy?'Importing…':'Import for review'} <ArrowRight size={14} aria-hidden="true"/>
            </button></div>
          </form>
          {error&&<p role="alert">{error}</p>}
          <details className="cs-prepush-command" open={!valid||undefined}><summary><Terminal size={16} aria-hidden="true"/> Local Git export command</summary>
            <div className="cs-prepush-command-body">
              <pre className="cs-academic-code" tabIndex={0}><code>{exportCommand}</code></pre>
              <CopyButton text={exportCommand} label="Copy command"/>
            </div>
            <p className="cs-academic-note">Run from the CodeSentinel checkout and replace <code>/path/to/repo</code>.
              Use <code>--mode staged</code> for the index, <code>--file</code> to limit tracked paths, and <code>--include</code> for each untracked file you want to review.</p>
          </details>
        </section>
        <section className="cs-prepush-saved" aria-labelledby="cs-prepush-saved">
          <h2 id="cs-prepush-saved"><History size={17} aria-hidden="true"/> Saved reviews</h2>
          <RequestState loading={history.loading} error={history.error}>
            {history.value?.length?<ul className="cs-core-rows">{history.value.map(item=><li key={item.id}>
              <Link aria-current={item.id===reviewId?'page':undefined} to={reviewLink(item.id)}>
                <span><strong>{item.repository??'Local changes'}</strong><small>{item.branch??item.mode} · {item.files} {item.files===1?'file':'files'} · {new Date(item.createdAt).toLocaleDateString()}</small></span>
                <ArrowDownRight size={14} aria-hidden="true"/>
              </Link>
            </li>)}</ul>:<p>Imported reviews appear here so you can pick up where you left off.</p>}
          </RequestState>
        </section>
      </div>
    </details>
  </div>;
}

function ReviewPanel({review,workspace,reload}: {review:PrePushReview;workspace:string;reload:()=>void}) {
  const [path,setPath]=useState(review.files[0]?.path??'');
  const file=review.files.find(item=>item.path===path)??review.files[0];
  const base=academicPath(workspace,'/prepush/'+review.id);
  if(!file)return null;
  const counts=review.files.filter(item=>item.reviewed).length;
  return <>
    <div className="cs-prepush-header">
      <div><h2>{review.input.repository??'Imported changes'}</h2>
        <p>{review.input.branch??'Detached or unavailable'} · {review.input.mode==='staged'?'Staged index':review.input.mode==='worktree'?'Working tree':'Git patch'}</p></div>
      <button type="button" className="cs-button" disabled={!counts} onClick={()=>download('codesentinel-reviewed.patch',review.files.filter(item=>item.reviewed).map(unifiedChange).join(''))}>Export reviewed patch</button>
    </div>
    <div className="cs-pinned-revisions">
      <span><small>Base</small> {review.input.base?<RevisionLabel revision={review.input.base}/>:'Unpinned patch'}</span>
      <span><small>Local HEAD</small> {review.input.head?<RevisionLabel revision={review.input.head}/>:'Unavailable'}</span>
      <span role="status">{counts} of {review.files.length} files reviewed at their current snapshot</span>
    </div>
    {(review.input.staged.length>0||review.input.unstaged.length>0)&&<details className="cs-prepush-inventory">
      <summary>Staged and unstaged inventory</summary>
      <p>Staged: {review.input.staged.join(', ')||'None in this selection'}</p>
      <p>Unstaged: {review.input.unstaged.join(', ')||'None in this selection'}</p>
    </details>}
    <div className="cs-change-layout cs-prepush-layout">
      <ChangeNavigator files={review.files.map(item=>({path:item.path,state:changeKind(item),reviewed:item.reviewed}))} path={file.path} onChange={setPath}/>
      <FileReview key={file.path+':'+(file.hash??'deleted')} {...{base,file,reload}}/>
    </div>
    <CommitComposer key={review.id} {...{base,review,workspace,reload}}/>
  </>;
}

function DiffView({file}: {file:ChangeFile}) {
  const rows=changeRows(file.before,file.after);
  const removed=rows.filter(row=>row.type==='deletion').length,added=rows.filter(row=>row.type==='addition').length;
  return added||removed
    ?<PatchEvidence path={file.path} patch={unifiedChange(file)} added={added} removed={removed} status={changeKind(file)}/>
    :<p className="cs-core-message">No text changed in this {changeKind(file)} file.</p>;
}

function Validation({result}: {result:ReviewValidation|null}) {
  if(!result)return <p className="cs-academic-note">No scan or execution results for this file.</p>;
  return <>
    <p><Link to={scanLink(result.scanId)}>Semgrep report</Link> · {result.state==='completed'?
      result.outcome==='no_match'?'No configured rule matched':result.findingsCount+(result.findingsCount===1?' finding':' findings'):result.state.replaceAll('_',' ')}
      {result.exact?' · current snapshot':' · earlier snapshot; rescan the current checkpoint'}</p>
    <p className="cs-academic-note">{scanProfileLabel[result.profile as Scan['profile']]}. Coverage is limited to configured rules.</p>
    {result.runs.length?<ul className="cs-academic-items">{result.runs.map((run,index)=><li key={index}>
      {run.action} · {run.status}{run.exitCode===null?'':' · exit '+run.exitCode}
      {run.durationMs===null?'':' · '+run.durationMs+' ms'}
    </li>)}</ul>:<p className="cs-academic-note">No Studio run recorded for this snapshot.</p>}
  </>;
}

function FileReview({base,file,reload}: {base:string;file:ReviewFile;reload:()=>void}) {
  const navigate=useNavigate();
  const {session}=useAcademic();
  const provider=providerName(session.detectiveIdentity?.provider??'');
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [analysis,setAnalysis]=useState<{provider:string;model:string;answer:string;proposal?:ReviewEdit}>();
  async function act(kind:string,work:()=>Promise<void>){
    if(busy)return;
    setBusy(kind);setError('');
    try{await work();}catch(failure){setError(humanError(failure));}
    finally{setBusy('');}
  }
  const send=<T,>(action:string,data:object)=>request<T>(base+'/'+action,{method:'POST',data:{path:file.path,...data}});
  function scan(go=false){
    void act(go?'studio':'scan',async()=>{
      if(file.checkpoint&&file.scanId){navigate(studioLink(file.scanId));return;}
      const result=await send<Scan>('scan',{});
      reload();
      if(go)navigate(studioLink(result.id));
    });
  }
  return <section className="cs-prepush-file cs-change-reading" aria-label={file.path}>
    {file.oldPath&&<p>Renamed from <code>{file.oldPath}</code></p>}
    {file.hash&&<p className="cs-academic-note">Content SHA-256 <code>{file.hash}</code>{file.sourceChanged?' · Studio checkpoint '+file.checkpoint:''}</p>}
    <DiffView file={file}/>
    <div className="cs-change-actions">
      {supported(file)&&!file.checkpoint&&<button type="button" className="cs-button" disabled={!!busy||file.validation?.state==='scanning'}
        onClick={()=>scan()}>{busy==='scan'?'Starting scan…':'Scan added lines'}</button>}
      {supported(file)&&(file.scanId?<Action to={studioLink(file.scanId)}>Open in Studio</Action>:
        <button type="button" className="cs-button" disabled={!!busy} onClick={()=>scan(true)}>Open in Studio</button>)}
      <button type="button" className="cs-button" disabled={!!busy||file.reviewed} onClick={()=>void act('mark',async()=>{
        await send('mark',{hash:file.hash});reload();
      })}>{file.reviewed?'Snapshot reviewed':'Mark snapshot reviewed'}</button>
    </div>
    <section className="cs-contribution-aside"><h3>Validation</h3>
    {!supported(file)&&<p>{file.after===null?'Deleted files have no new source to scan.':'No Semgrep coverage for this file type or empty source.'}</p>}
    <Validation result={file.validation}/></section>
    {supported(file)&&<details className="cs-contribution-aside">
      <summary>Review with Code Detective</summary>
      {session.detective!=='provider'?<p>External AI review is unavailable. Semgrep and Studio remain available.</p>:<form className="cs-academic-form" onSubmit={event=>{
        event.preventDefault();const form=new FormData(event.currentTarget);
        void act('analysis',async()=>setAnalysis(await send('analysis',{focus:form.get('focus'),consent:form.has('consent'),propose:form.has('propose')})));
      }}>
        <label>Review focus<select name="focus"><option value="security">Security and missing validation</option>
          <option value="correctness">Correctness, edge cases and error handling</option>
          <option value="regression">Regression risks and missing tests</option>
          <option value="maintainability">Scope and maintainability</option></select></label>
        <label><span><input type="checkbox" name="consent" required/> Share this file and its diff with {provider}.</span></label>
        <label><span><input type="checkbox" name="propose" disabled={!file.scanId||file.validation?.state!=='completed'}/> Request an editable Studio proposal</span></label>
        <div><button type="submit" className="cs-button" disabled={!!busy}>{busy==='analysis'?'Requesting review…':'Request AI review'}</button></div>
      </form>}
      {analysis&&<div><h3>AI suggestions · {providerName(analysis.provider)} {analysis.model}</h3>
        <p className="cs-academic-answer">{analysis.answer}</p>
        {analysis.proposal&&<Link className="cs-button" to={studioLink(analysis.proposal.scanId)}
          state={{reviewEdit:analysis.proposal}}>Review proposed edit in Studio</Link>}
      </div>}
    </details>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}

function CommitComposer({base,review,workspace,reload}: {base:string;review:PrePushReview;workspace:string;reload:()=>void}) {
  const {session}=useAcademic();
  const repos=useWorkspaceResource(workspace,'/repositories',{enabled:!!review.input.repository});
  const target=repos.value?.find(item=>item.integration==='app'&&item.name.toLowerCase()===review.input.repository?.toLowerCase());
  const [selected,setSelected]=useState<string[]>([]);
  const [title,setTitle]=useState('');
  const [description,setDescription]=useState('');
  const [branch,setBranch]=useState(review.input.branch??'');
  const [baseBranch,setBaseBranch]=useState('');
  const [createBranch,setCreateBranch]=useState(false);
  const [preview,setPreview]=useState<CommitPreview>();
  const [approved,setApproved]=useState(false);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const recent=review.publications;
  const stale=preview?.files.some(file=>review.files.find(item=>item.path===file.path)?.after!==file.after)??false;
  function edit(){
    if(preview?.state==='prepared'){
      void request(base+'/invalidate',{method:'POST',data:{plan:preview.id}}).then(reload).catch(failure=>setError(humanError(failure)));
    }
    setPreview(undefined);setApproved(false);
  }
  async function act(kind:string,work:()=>Promise<void>){
    if(busy)return;
    setBusy(kind);setError('');
    try{await work();}catch(failure){setError(humanError(failure));}
    finally{setBusy('');}
  }
  const send=<T,>(action:string,data:object)=>request<T>(base+'/'+action,{method:'POST',data});
  function prepare(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!target)return;
    void act('prepare',async()=>{
      const value=await send<CommitPreview>('prepare',{repositoryId:target.id,paths:selected,title,description,branch,baseBranch,createBranch});
      setPreview(value);setApproved(false);reload();
    });
  }
  function publish(){
    if(!preview||!approved||stale)return;
    void act('publish',async()=>{
      const value=await send<CommitPreview>('publish',{plan:preview.id,digest:preview.digest,approved:true});
      setPreview(value);setApproved(false);reload();
    });
  }
  return <section className="cs-contribution-section cs-prepush-commit">
    <h2>Prepare a commit</h2>
    <RequestState loading={repos.loading} error={repos.error}>
      <p>{target?'Target repository · '+target.name:review.input.repository?'Import '+review.input.repository+' through the GitHub App to verify the publication target.':
        'This review has no GitHub repository and base revision. Use a matching Git export to prepare a publication.'}</p>
    </RequestState>
    <form className="cs-academic-form" onSubmit={prepare}>
      <fieldset disabled={!!busy}>
        <legend>Files to commit</legend>
        {review.files.map(file=><label key={file.path} className="cs-prepush-choice">
          <input type="checkbox" checked={selected.includes(file.path)} onChange={event=>{
            edit();setSelected(event.currentTarget.checked?[...selected,file.path]:selected.filter(path=>path!==file.path));
          }}/> {file.path}{file.sourceChanged?' · Studio checkpoint '+file.checkpoint:''}
        </label>)}
      </fieldset>
      <label>Commit title<input value={title} required maxLength={100} disabled={!!busy} onChange={event=>{edit();setTitle(event.currentTarget.value);}}/></label>
      <label>Commit description<textarea value={description} maxLength={1500} disabled={!!busy} onChange={event=>{edit();setDescription(event.currentTarget.value);}}/></label>
      {session.detective==='provider'&&<details><summary>Suggest a commit title with AI</summary>
        <p>Click to send the selected change counts and file language categories to {providerName(session.detectiveIdentity?.provider??'')}.</p>
        <button type="button" className="cs-button" disabled={!selected.length||!!busy} onClick={()=>void act('suggest',async()=>{
          const value=await send<{title:string}>('suggest',{paths:selected,consent:true});
          edit();setTitle(value.title);
        })}>Share summary and suggest title</button>
      </details>}
      <label>Target branch<input value={branch} required maxLength={180} disabled={!!busy} onChange={event=>{edit();setBranch(event.currentTarget.value);}}/></label>
      <label><span><input type="checkbox" checked={createBranch} disabled={!!busy} onChange={event=>{edit();setCreateBranch(event.currentTarget.checked);}}/> Create a new branch</span></label>
      {createBranch&&<label>Existing base branch<input value={baseBranch} required maxLength={180} disabled={!!busy}
        onChange={event=>{edit();setBaseBranch(event.currentTarget.value);}}/></label>}
      <div><button type="submit" className="cs-button" disabled={!!busy||!target||!selected.length}>
        {busy==='prepare'?'Verifying remote base…':'Prepare publication preview'}</button></div>
    </form>
    {preview&&<section className="cs-prepush-preview" aria-label="Publication preview">
      <h3>Publication preview</h3>
      <Details items={[{label:'Repository',value:preview.repository},{label:'Target',value:preview.branch},
        {label:'Operation',value:preview.createBranch?'Create branch from '+preview.baseBranch:'Commit to existing branch'},
        {label:'Expected base',value:<code>{preview.expectedHead}</code>},{label:'Commit message',value:preview.title}]}/>
      {preview.description&&<p className="cs-academic-answer">{preview.description}</p>}
      {preview.files.map(file=><details key={file.path}>
        <summary>{file.path} · {changeKind(file)}</summary><DiffView file={file}/><Validation result={preview.validation[file.path]??null}/>
      </details>)}
      {stale&&<p role="alert">A selected working copy changed. Prepare a new preview.</p>}
      {!preview.canPublish&&<p>Publishing is disabled for this repository. The verified preview can still be reviewed and exported.</p>}
      {preview.state==='prepared'&&preview.canPublish&&<div className="cs-academic-controls">
        <label><span><input type="checkbox" checked={approved} onChange={event=>setApproved(event.currentTarget.checked)} disabled={!!busy||stale}/>
          {' '}I approve these exact files, commit message and target branch.</span></label>
        <button type="button" className="cs-button" disabled={!approved||!!busy||stale} onClick={publish}>Publish approved commit</button>
      </div>}
      {preview.result&&<p role="status">{preview.result.message}{preview.result.url&&
        <> <a href={preview.result.url} target="_blank" rel="noreferrer">Open commit {preview.result.commit?.slice(0,12)}</a></>}</p>}
      {preview.state==='published'&&<Link to={'/app/pull-requests/compose?publication='+preview.id}>Prepare a pull request from this commit</Link>}
      {preview.result?.branchCreated&&preview.state!=='published'&&<p>The target branch was created. Inspect it in GitHub before preparing another attempt.</p>}
    </section>}
    {error&&<p role="alert">{error}</p>}
    {!!recent.length&&<details><summary>Publication history</summary><ul className="cs-academic-items">{recent.map(item=><li key={item.id}>
      {item.title} · <code>{item.branch}</code> · {item.state}
      {item.result?.message&&<p>{item.result.message}</p>}
      {item.result?.url&&<a href={item.result.url} target="_blank" rel="noreferrer">Open commit {item.result.commit?.slice(0,12)}</a>}
      {item.state==='published'&&<Link to={'/app/pull-requests/compose?publication='+item.id}>Prepare a pull request</Link>}
    </li>)}</ul></details>}
  </section>;
}
