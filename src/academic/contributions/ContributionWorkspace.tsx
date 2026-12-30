import { lazy,Suspense,useEffect,useRef,useState,type ReactNode } from 'react';
import { Link,useNavigate,useSearchParams } from 'react-router-dom';
import { Action,Details,RequestState } from '../Frame';
import { academicPath,humanError,request,useAcademic } from '../client';
import { useWorkspaceResource } from '../workspace-data';
import { blankContribution,contributionRoutes,type Advice,type Comparison,type ContributionDraft,type ContributionInput,
  type ContributionKind,type ContributionPreview,type InlineComment,type IssueForm,type Related,type Research,type Target } from '../../../shared/contributions';
import { ContributionMarkdown } from './ContributionMarkdown';
import { findingLink,scanLink } from '../evidence/security-presentation';
import { ChangeNavigator, ChangeSummary, PatchEvidence, PullState, RevisionLabel } from './ChangeWorkspace';
import { lookupRule } from '../../../shared/rules';
import { MarkdownEditor } from './MarkdownEditor';
import { ArrowLeft, ArrowRight, BookOpen, CircleDot, FileCheck2, GitBranch, GitCompare, GitPullRequest, MessageSquare, ShieldCheck } from 'lucide-react';
import { GitHubIcon } from '../../components/GitHubIcon';
import type { Repository,Scan } from '../../../shared/types';
import './contributions.css';

const ReviewCharacter=lazy(()=>import('../../app/character/Character').then(module=>({default:module.Character})));

const titles:Record<ContributionKind,string>={pull:'Prepare a pull request',issue:'Prepare an issue',review:'Review a pull request'};
const linkProps={target:'_blank',rel:'noopener noreferrer'};
const actionLabel:Record<ContributionInput['event'],string>={COMMENT:'Comment review',APPROVE:'Approve',REQUEST_CHANGES:'Request changes',INLINE:'Single inline comment'};
const idPattern=/^live_[a-f0-9-]{36}$/;
const statusLabel:Record<ContributionPreview['state'],string>={
  prepared:'Prepared',superseded:'Superseded or expired',sending:'Submitting',published:'Published',
  rejected:'GitHub declined the request. Check access, repository rules and rate limits before preparing another attempt.',
  uncertain:'GitHub has not confirmed the outcome. Reconcile this attempt before retrying.',
};
const repositoryInput=(id:string):Target=>({id,name:''});
const noTarget:Target={id:'',name:''};
function section(body:string,text:string){return body.trimEnd()+(body.trim()?'\n\n':'')+text;}
function canDraftScan(path:string){return /\.(?:js|ts|py)$/.test(path);}

function RepoSelect({label,value,repos,onChange,locked}:{
  label:string;value:Target;repos:Repository[];onChange:(target:Target)=>void;locked?:boolean;
}) {
  const list=repos.filter(repo=>repo.integration==='app');
  const [publicMode,setPublicMode]=useState(!!value.name);
  return <>
    <label className="cs-contribution-repo-select"><span><GitHubIcon size={15} aria-hidden="true"/> {label}</span><select value={value.id||((value.name||publicMode)?'external':'')} disabled={locked} onChange={event=>{
      const selected=event.currentTarget.value;
      setPublicMode(selected==='external');onChange(selected==='external'?noTarget:repositoryInput(selected));
    }}>
      <option value="">Select an imported repository</option>
      {value.id&&!list.some(repo=>repo.id===value.id)&&<option value={value.id}>Previously selected repository</option>}
      {list.map(repo=><option key={repo.id} value={repo.id}>{repo.name}</option>)}
      <option value="external">Public repository · prepare and hand off</option>
    </select></label>
    {(!!value.name||publicMode)&&<label>{label} owner/name<input value={value.name} placeholder="owner/repository" maxLength={140}
      disabled={locked} onChange={event=>onChange({id:'',name:event.currentTarget.value})}/></label>}
  </>;
}

export function ContributionWorkspace({kind,workspace}: {kind:ContributionKind;workspace:string}) {
  const [query]=useSearchParams();
  const navigate=useNavigate();
  const base=academicPath(workspace,'/contributions');
  const list=useWorkspaceResource(workspace,`/contributions?kind=${kind}`);
  const repositories=useWorkspaceResource(workspace,'/repositories');
  const draftId=query.get('draft')??'';
  const publication=query.get('publication')??'';
  const selected=useWorkspaceResource(workspace,'/contributions/:id',{id:draftId,enabled:idPattern.test(draftId)});
  const initial=blankContribution(kind);
  if(idPattern.test(query.get('repo')??''))initial.target=repositoryInput(query.get('repo')!);
  const number=Number(query.get('pull'));
  if(kind==='review'&&Number.isInteger(number)&&number>0&&number<=1_000_000_000)initial.pull=number;
  const Icon=kind==='issue'?CircleDot:kind==='review'?GitCompare:GitPullRequest;
  return <div className="cs-core-page cs-academic cs-contribution-workspace" data-kind={kind}>
    <header className="cs-core-heading cs-contribution-title"><div>
      {kind!=='issue'&&<Link className="cs-contribution-back" to="/app/pulls"><ArrowLeft size={14} aria-hidden="true"/> Pull requests</Link>}<h1><Icon size={25} aria-hidden="true"/>{titles[kind]}</h1>
      <p>{kind==='issue'?'Describe the issue and check related work before submitting.':
        kind==='review'?'Inspect pinned changes, scan added lines and draft a review.':'Compare branches and prepare a pull request for review.'}</p></div></header>
    <div className="cs-contribution-utility">
      <nav className="cs-subnav cs-contribution-nav" aria-label="Contribution workspace">
        {(['pull','issue','review'] as const).map(key=><Link aria-current={key===kind?'page':undefined}
          key={key} to={contributionRoutes[key]}>{key==='pull'?'Pull request':key==='issue'?'Issue':'Review existing PR'}</Link>)}
        <Link to="/app/pre-push">Pre-push review</Link>
      </nav>
      <section className="cs-academic-form cs-contribution-drafts" aria-label="Local drafts">
        <label>Local drafts<select disabled={list.loading} value={draftId}
          onChange={event=>navigate(contributionRoutes[kind]+(event.currentTarget.value?'?draft='+event.currentTarget.value:''))}>
          <option value="">New draft</option>
          {draftId&&!list.value?.some(item=>item.id===draftId)&&<option value={draftId}>Current draft</option>}
          {list.value?.map(item=><option value={item.id} key={item.id}>{item.title}</option>)}
        </select></label>
        {list.error&&<p role="alert">{list.error}</p>}
        {draftId&&<Action to={contributionRoutes[kind]}>New draft</Action>}
      </section>
    </div>
    {repositories.error&&<p role="alert">{repositories.error}</p>}
    <RequestState loading={!!draftId&&selected.loading} error={selected.error}>
      {draftId&&!selected.value?<p>Choose a saved draft or create a new one.</p>:
        selected.value&&selected.value.input.kind!==kind?<p role="alert">This draft belongs to a different contribution workspace.</p>:
        <Composer key={workspace+':'+kind+':'+draftId+':'+publication+':'+query.toString()} workspace={workspace} base={base}
          initial={initial} loaded={draftId?selected.value??undefined:undefined} publication={kind==='pull'&&idPattern.test(publication)?publication:''}
          repos={repositories.value??[]} afterSave={draft=>{list.reload();if(!draftId)navigate(contributionRoutes[kind]+'?draft='+draft.id,{replace:true});}}/>}
    </RequestState>
  </div>;
}

function Composer({workspace,base,initial,loaded,publication,repos,afterSave}:{
  workspace:string;base:string;initial:ContributionInput;loaded:ContributionDraft|undefined;publication:string;repos:Repository[];
  afterSave:(draft:ContributionDraft)=>void;
}) {
  const {session}=useAcademic();
  const [input,setInput]=useState(loaded?.input??initial);
  const [saved,setSaved]=useState(loaded);
  const [busy,setBusy]=useState('');
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [guide,setGuide]=useState<Research|null>(null);
  const [comparison,setComparison]=useState<Comparison|null>(null);
  const [keyword,setKeyword]=useState('');
  const [matches,setMatches]=useState<Related[]|null>(null);
  const [advice,setAdvice]=useState<Advice|null>(null);
  const [share,setShare]=useState(false);
  const [evidence,setEvidence]=useState(false);
  const [approved,setApproved]=useState(false);
  const [preview,setPreview]=useState<ContributionPreview|null>(loaded?.history[0]??null);
  const [markdown,setMarkdown]=useState(false);
  const comparisonPanel=useRef<HTMLElement>(null);
  const dirty=!saved||JSON.stringify(saved.input)!==JSON.stringify(input);
  const blocked=saved?.history.some(item=>item.state==='uncertain'||item.state==='sending')||preview?.state==='uncertain'||preview?.state==='sending';
  const issue=input.kind==='issue',review=input.kind==='review';
  const storedHistory=saved?.history??[];
  useEffect(()=>{
    if(review&&comparison)comparisonPanel.current?.scrollIntoView({block:'start'});
  },[review,comparison]);
  const navigate=useNavigate();
  const repoChosen=!!(input.target.id||input.target.name);

  function edit(fields:Partial<ContributionInput>){
    setInput(current=>({...current,...fields}));setApproved(false);setNotice('');
    if(fields.target||fields.fork||fields.base!==undefined||fields.head!==undefined||fields.pull!==undefined)setComparison(null);
    if(fields.target){setGuide(null);setMatches(null);setAdvice(null);setShare(false);setEvidence(false);}
  }
  async function act(label:string,operation:()=>Promise<void>){
    setBusy(label);setNotice('');setError('');
    try{await operation();}catch(error){setError(humanError(error));}finally{setBusy('');}
  }
  async function persist(linkPublication=false){
    if(saved&&!dirty)return saved;
    const next=await request<ContributionDraft>(saved?base+'/'+saved.id:base,{
      method:saved?'PATCH':'POST',data:{input,...(saved?{version:saved.version}:{}),...(linkPublication?{publication}:{})},
    });
    setSaved(next);setInput(next.input);setPreview(next.history[0]??null);setApproved(false);afterSave(next);
    return next;
  }
  async function run<T>(op:string,data:object={}){
    if(!saved||dirty)throw new Error('Save the current draft before continuing.');
    return request<T>(base+'/'+saved.id+'/'+op,{method:'POST',data:{version:saved.version,...data}});
  }
  function pins(){return comparison?{baseRevision:comparison.baseRevision,headRevision:comparison.headRevision}:{};}
  async function refreshHistory(){
    if(saved)setSaved(await request<ContributionDraft>(base+'/'+saved.id));
  }
  const remoteDisabled=!!busy||dirty||!repoChosen;
  const changeLocked=!!busy||blocked;
  const targetChoices=guide?.branches??[];
  const nativeUrl=(!dirty?preview?.url:undefined)??comparison?.url??(guide?.url?
    guide.url+(issue?'/issues/new/choose':review&&input.pull?'/pull/'+input.pull:'/compare'):null);
  const draftSaved=notice==='Draft saved locally.';
  const selectedRepository=repos.find(repo=>repo.id===input.target.id);
  const repositoryName=selectedRepository?.name||input.target.name;
  const draftState=blocked?'Awaiting reconciliation':dirty?saved?'Unsaved changes':'New draft':'Saved locally';
  const targetAllowsBody=typeof input.body==='string'&&input.body.trim().length>0;
  const startScan=(file:string)=>void act('Starting Semgrep…',async()=>{
    if(!comparison||!input.target.id)return;
    const scan=await request<Scan>(academicPath(workspace,'/scans'),{method:'POST',key:crypto.randomUUID(),
      data:{githubRepositoryId:input.target.id,number:input.pull,base:comparison.baseRevision,head:comparison.headRevision,path:file}});
    navigate(scanLink(scan.id));
  });
  const comparisonSection=!issue&&<section ref={comparisonPanel} className="cs-contribution-panel cs-contribution-section cs-pinned-review">
      <h2>Revision-pinned comparison</h2>
      <button type="button" className="cs-button" disabled={remoteDisabled||!(review?input.pull:input.base&&input.head)}
        onClick={()=>void act('Verifying pinned changes…',async()=>{setComparison(await run<Comparison>('compare'));})}>Inspect pinned changes</button>
      {comparison&&<ComparisonView key={comparison.repository+comparison.headRevision} data={comparison} workspace={workspace} pull={review?input.pull:0}
        onScan={review&&input.target.id?startScan:undefined} disabled={!!busy}
        onAnchor={review&&!changeLocked&&input.comments.length<16?(path,line,side)=>edit({comments:[...input.comments,{path,line,side,
          baseRevision:comparison.baseRevision,headRevision:comparison.headRevision,body:'',selected:true}]}):undefined}/>}
  </section>;

  return <>
    {publication&&!saved&&<section className="cs-core-panel cs-academic-panel cs-contribution-panel"><h2>Start from a published review</h2>
      <p>Use the verified repository, branch, commit and validation records from the selected pre-push publication.</p>
      <button type="button" className="cs-button" disabled={!!busy} onClick={()=>void act('Loading pre-push review…',async()=>{await persist(true);})}>Create draft from pre-push review</button>
    </section>}
    {review&&comparison&&comparisonSection}
    <div className="cs-contribution-grid">
      <section className="cs-contribution-panel cs-contribution-writing" aria-label="Edit contribution draft">
        <div className="cs-contribution-heading"><h2>{review?'Review draft':'Contribution draft'}</h2>
          <span className="cs-core-tag cs-draft-state" data-dirty={dirty}><FileCheck2 size={13} aria-hidden="true"/>{draftState}</span></div>
        <form className="cs-academic-form" onSubmit={event=>{event.preventDefault();void act('Saving draft…',async()=>{await persist();setNotice('Draft saved locally.');});}}>
          <fieldset disabled={changeLocked} className="cs-contribution-fields">
            <RepoSelect label="Target repository" value={input.target} onChange={target=>edit({target})} repos={repos} locked={!!input.handoff}/>
            {review?<label>Pull request number<input type="number" min={1} max={1_000_000_000} value={input.pull||''}
              onChange={event=>edit({pull:Number(event.currentTarget.value)})}/></label>:issue?
              <label>Issue type<select value={input.issueType} onChange={event=>edit({issueType:event.currentTarget.value as ContributionInput['issueType']})}>
                <option value="bug">Bug report</option><option value="feature">Feature request</option>
                <option value="documentation">Documentation improvement</option><option value="technical">Technical issue</option>
              </select></label>:<>
                <div className="cs-contribution-pair cs-contribution-branches"><label><span><GitBranch size={14} aria-hidden="true"/> Base branch</span><input list="cs-contribution-branches" maxLength={180} value={input.base}
                  onChange={event=>edit({base:event.currentTarget.value})} placeholder="Base branch"/></label>
                  <ArrowLeft className="cs-branch-direction" size={16} aria-hidden="true"/>
                  <label><span><GitBranch size={14} aria-hidden="true"/> Head branch</span><input list={input.fork.id||input.fork.name?undefined:'cs-contribution-branches'} maxLength={180} value={input.head} disabled={!!input.handoff}
                    onChange={event=>edit({head:event.currentTarget.value})} placeholder="Head branch"/></label></div>
                <datalist id="cs-contribution-branches">{targetChoices.map(branch=><option key={branch} value={branch}/>)}</datalist>
                <details><summary>Head branch in a fork</summary><RepoSelect label="Head repository" value={input.fork}
                  repos={repos} onChange={fork=>edit({fork})} locked={!!input.handoff}/></details>
                <label>Submission<select value={input.draft?'draft':'ready'} onChange={event=>edit({draft:event.currentTarget.value==='draft'})}>
                  <option value="draft">Draft pull request</option><option value="ready">Ready for review</option></select></label>
              </>}
            {review?<label>Review action<select value={input.event} onChange={event=>edit({event:event.currentTarget.value as ContributionInput['event']})}>
              {Object.entries(actionLabel).map(([value,label])=><option key={value} value={value}>{label}</option>)}
            </select></label>:<label>Title<input maxLength={256} value={input.title} onChange={event=>edit({title:event.currentTarget.value})}/></label>}
            {issue&&<IssueSections kind={input.issueType} onInsert={text=>edit({body:section(input.body,text)})}/>}
            <MarkdownEditor label={review?'General review summary':'Markdown body'} body={input.body} preview={markdown} setPreview={setMarkdown}
              onChange={body=>edit({body})} placeholder={issue?'Describe what happened or what you’re proposing.':'Describe the changes and how you verified them.'}/>
            {saved?.evidence&&<details><summary>Verified pre-push evidence</summary><ContributionMarkdown body={saved.evidence}/>
              <button type="button" className="cs-button" onClick={()=>edit({body:section(input.body,saved.evidence)})}
                disabled={input.body.includes(saved.evidence)}>Insert verified review evidence</button></details>}
          </fieldset>
          <div className="cs-academic-controls"><button type="submit" className="cs-button cs-button-primary" disabled={!dirty||changeLocked}>Save draft</button>
            {dirty&&saved&&<button type="button" className="cs-button" disabled={changeLocked} onClick={()=>{setInput(saved.input);setApproved(false);setComparison(null);}}>Discard unsaved edits</button>}
            {draftSaved&&<span className="cs-academic-note" role="status">{notice}</span>}</div>
        </form>
      </section>

      <aside className="cs-contribution-tools" aria-label="Contribution tools">
        {repositoryName&&<section className="cs-contribution-panel cs-contribution-aside" aria-label="Repository context">
          <h2><GitHubIcon size={16} aria-hidden="true"/> Repository context</h2>
          {selectedRepository?<Link className="cs-context-link" to={'/app/repositories/'+selectedRepository.id}>
            {repositoryName} <ArrowRight size={13} aria-hidden="true"/></Link>:<strong>{repositoryName}</strong>}
          <p>{selectedRepository?'GitHub App repository':'Public repository handoff'}{guide?.visibility?' · '+guide.visibility:''}</p>
          {guide?.defaultBranch&&<p>Default branch <code>{guide.defaultBranch}</code></p>}
        </section>}
        {comparison&&<section className="cs-contribution-panel cs-contribution-aside">
          <h2><GitCompare size={16} aria-hidden="true"/> Changes at the pinned revision</h2>
          <ChangeSummary files={comparison.files.length} added={comparison.files.reduce((total,file)=>total+file.added,0)}
            removed={comparison.files.reduce((total,file)=>total+file.removed,0)} partial={comparison.partial} commits={comparison.commits.length}/>
        </section>}
        <section className="cs-contribution-panel cs-contribution-aside">
          <h2><BookOpen size={16} aria-hidden="true"/> Repository research</h2>
          <button type="button" className="cs-button" disabled={remoteDisabled} onClick={()=>void act('Loading repository guidance…',async()=>{setGuide(await run<Research>('research'));})}>Load guidelines and templates</button>
          {!repoChosen&&<p>Choose an imported repository or enter a public repository.</p>}
          {guide&&<div className="cs-contribution-research">
            <small>From revision <RevisionLabel revision={guide.revision}/></small>
            {(guide.defaultBranch||guide.visibility)&&<Details items={[
              ...(guide.defaultBranch?[{label:'Default branch',value:guide.defaultBranch}]:[]),
              ...(guide.visibility?[{label:'Visibility',value:guide.visibility}]:[]),
            ]}/>}
            {!guide.documents.length&&<p>No contribution documents were found at the supported paths.</p>}
            {guide.documents.filter(doc=>!issue?!/ISSUE_TEMPLATE/i.test(doc.path):!/PULL_REQUEST_TEMPLATE/i.test(doc.path)).map(doc=>
              <details key={doc.path}><summary>{doc.path}</summary><ContributionMarkdown body={doc.text}/>
                {/TEMPLATE.*\.md$/i.test(doc.path)&&!review&&<button type="button" className="cs-button" disabled={changeLocked}
                  onClick={()=>edit({body:section(input.body,issue?doc.text.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,'').trimStart():doc.text),...(issue?{template:doc.path}:{})})}>Insert template</button>}</details>)}
            {issue&&guide.forms.map(form=><FormFields key={form.path} form={form} disabled={changeLocked}
              onUse={body=>edit({body:section(input.body,body),template:form.path})}/>)}
            {issue&&guide.nativeIssueOnly&&<p>Finish on GitHub to comply with the repository’s issue forms or submission settings.</p>}
            {input.template&&<button type="button" className="cs-button" disabled={changeLocked} onClick={()=>edit({template:''})}>Clear template selection</button>}
          </div>}
          <form className="cs-academic-form" onSubmit={event=>{event.preventDefault();void act('Checking recent contributions…',async()=>{setMatches(await run<Related[]>('related',{keywords:keyword}));});}}>
            <label>Related issues and PRs<input value={keyword} maxLength={120} onChange={event=>setKeyword(event.currentTarget.value)}/></label>
            <button type="submit" className="cs-button" disabled={remoteDisabled||keyword.trim().length<2}>Search recent contributions</button>
          </form>
          {matches&&<><p>{matches.length?'Possible matches from the 60 most recently updated contributions.':'No related titles or bodies matched in the recent search window.'}</p>
            <ul className="cs-academic-items cs-contribution-related">{matches.map(item=><li key={item.url}><a href={item.url} {...linkProps}>#{item.number} {item.title}</a>
              <small>{item.kind} · {item.state}</small></li>)}</ul></>}
        </section>
        <section className="cs-contribution-panel cs-contribution-aside">
          <h2><ShieldCheck size={16} aria-hidden="true"/> Code Detective review</h2>
          {busy==='Requesting Detective review…'&&<Suspense fallback={null}><ReviewCharacter surface="detective" activity="investigating" className="cs-contribution-character"/></Suspense>}
          {session.detective!=='provider'?<p>The external AI provider is unavailable. Continue reviewing the saved draft and GitHub evidence.</p>:<>
            <p>Get suggestions for accuracy, missing evidence and wording. Review each suggestion before applying it.</p>
            <label className="cs-contribution-choice"><input type="checkbox" checked={share} onChange={event=>setShare(event.currentTarget.checked)}/>
              Share the redacted draft with the configured AI provider</label>
            <label className="cs-contribution-choice"><input type="checkbox" checked={evidence} disabled={!share||!issue&&!comparison}
              onChange={event=>setEvidence(event.currentTarget.checked)}/> Include bounded redacted repository excerpts and available review evidence</label>
            <button type="button" className="cs-button" disabled={remoteDisabled||!share||!targetAllowsBody} onClick={()=>void act('Requesting Detective review…',async()=>{
              setAdvice(await run<Advice>('advice',{consent:share,includeEvidence:evidence&&(issue||!!comparison),...pins()}));setShare(false);
            })}>Review draft with Detective</button>
          </>}
          {advice&&<div className="cs-contribution-research"><small>{advice.provider} · {advice.model} · AI review and inference</small>
            <ContributionMarkdown body={advice.summary}/>
            {advice.suggestions.map(item=><Suggestion key={item.original} item={item} input={input.body} disabled={changeLocked}
              onApply={value=>edit({body:input.body.replace(item.original,()=>value)})}/>)}</div>}
        </section>
      </aside>
    </div>
    {(!review||!comparison)&&comparisonSection}
    {review&&input.comments.length>0&&<section className="cs-contribution-panel cs-contribution-section">
      <h2><MessageSquare size={17} aria-hidden="true"/> Draft inline comments</h2>
      {input.comments.map((comment,index)=><div className="cs-contribution-note" key={index}>
        <label className="cs-contribution-choice"><input type="checkbox" disabled={changeLocked} checked={comment.selected}
          onChange={event=>edit({comments:input.comments.map((item,i)=>i===index?{...item,selected:event.currentTarget.checked}:item)})}/>
          Include {comment.path}:{comment.line} ({comment.side==='LEFT'?'base':'head'})</label>
        <label>Comment {index+1}<textarea aria-label={'Comment '+(index+1)} value={comment.body} maxLength={3000} disabled={changeLocked}
          onChange={event=>edit({comments:input.comments.map((item,i)=>i===index?{...item,body:event.currentTarget.value}:item)})}/></label>
        <button type="button" className="cs-button" disabled={changeLocked} onClick={()=>edit({comments:input.comments.filter((_,i)=>i!==index)})}>Remove comment</button>
      </div>)}
    </section>}
    <section className="cs-contribution-panel cs-contribution-section">
      <h2>Publication</h2><p>Review the exact GitHub payload before approving publication.</p>
      <div className="cs-academic-controls cs-publication-actions"><button type="button" className="cs-button cs-button-primary" disabled={remoteDisabled||!issue&&!comparison||blocked}
        onClick={()=>void act('Preparing exact publication preview…',async()=>{setPreview(await run<ContributionPreview>('prepare',pins()));setApproved(false);await refreshHistory();})}>Prepare publication preview <ArrowRight size={14} aria-hidden="true"/></button>
        <button type="button" className="cs-button" disabled={!input.title&&!input.body} onClick={()=>void act('Copying draft…',async()=>{
          await navigator.clipboard.writeText([input.title,input.body].filter(Boolean).join('\n\n'));setNotice('Draft copied.');
        })}>Copy title and body</button>
        <button type="button" className="cs-button" disabled={!input.title&&!input.body} onClick={()=>{
          const href=URL.createObjectURL(new Blob([[input.title&&'# '+input.title,input.body,...input.comments.filter(item=>item.selected).map(item=>
            '**'+item.path+':'+item.line+' ('+item.side+')**\n\n'+item.body)].filter(Boolean).join('\n\n')],{type:'text/markdown'}));
          const link=document.createElement('a');link.href=href;link.download='codesentinel-'+input.kind+'-draft.md';link.click();
          setTimeout(()=>URL.revokeObjectURL(href),1000);
        }}>Download Markdown</button>
        {nativeUrl&&<a href={nativeUrl} {...linkProps}>{review?'Continue review on GitHub':'Continue on GitHub'}</a>}
      </div>
      {preview&&<PublicationPreview preview={preview} stale={dirty||preview.version!==saved?.version} approved={approved} setApproved={setApproved}
        disabled={!!busy} onPublish={()=>void act('Sending the approved contribution…',async()=>{
          const result=await run<ContributionPreview>('publish',{preview:preview.id,approved});
          setPreview(result);setApproved(false);await refreshHistory();
        })} onReconcile={()=>void act('Checking GitHub for the submission…',async()=>{
          const result=await run<ContributionPreview>('reconcile',{preview:preview.id});setPreview(result);await refreshHistory();
        })}/>}
      {storedHistory.length>0&&<details><summary>Publication history</summary><ul className="cs-academic-items">
        {storedHistory.map(item=><li key={item.id}><button type="button" className="cs-button" disabled={!!busy}
          onClick={()=>{setPreview(item);setApproved(false);}}>{item.operation}</button><span>{statusLabel[item.state]}</span></li>)}
      </ul></details>}
    </section>
    {(busy||notice&&!draftSaved||error)&&<div className="cs-contribution-feedback">{busy&&<p role="status">{busy}</p>}{notice&&!draftSaved&&<p role="status">{notice}</p>}
      {error&&<p role="alert">{error}</p>}</div>}
  </>;
}

function IssueSections({kind,onInsert}: {kind:ContributionInput['issueType'];onInsert:(body:string)=>void}) {
  const [fields,setFields]=useState<Record<string,string>>({});
  const headings=kind==='bug'?['Reproduction steps','Expected behavior','Actual behavior','Environment','Supporting logs or excerpts']:
    kind==='feature'?['Problem','Proposed behavior','Alternatives','Supporting evidence']:
    kind==='documentation'?['Affected documentation','What should change','Supporting evidence']:['Technical context','Proposed next step','Supporting evidence'];
  return <details><summary>Structure the issue</summary><div className="cs-contribution-fields">
    {headings.map(label=><label key={label}>{label}<textarea value={fields[label]??''} maxLength={3000}
      onChange={event=>setFields({...fields,[label]:event.currentTarget.value})}/></label>)}
    <button className="cs-button" type="button" disabled={!headings.some(label=>fields[label]?.trim())} onClick={()=>{
      onInsert(headings.filter(label=>fields[label]?.trim()).map(label=>'## '+label+'\n\n'+fields[label]!.trim()).join('\n\n'));setFields({});
    }}>Insert sections into Markdown</button>
  </div></details>;
}

function FormFields({form,onUse,disabled}: {form:IssueForm;onUse:(text:string)=>void;disabled:boolean}) {
  const [fields,setFields]=useState<Record<number,string>>({});
  return <details><summary>{form.name} · GitHub issue form</summary>
    {form.supported?<div className="cs-contribution-fields">
      {form.fields.map((field,index)=>{
        const props={value:fields[index]??'',required:field.required,disabled,maxLength:2400,
          onChange:(event:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>setFields({...fields,[index]:event.currentTarget.value})};
        return <label key={index}>{field.label}{field.required?' (required)':''}{field.kind==='input'?<input {...props}/>:<textarea {...props}/>}</label>;
      })}
      <button type="button" className="cs-button" disabled={disabled||form.fields.some((field,index)=>field.required&&!fields[index]?.trim())||
        !Object.values(fields).some(value=>value.trim())} onClick={()=>onUse(form.fields.flatMap((field,index)=>
        fields[index]?.trim()?['## '+field.label+'\n\n'+fields[index]]:[]).join('\n\n'))}>Insert answers into local draft</button>
      <p>Complete the native issue form on GitHub before submitting.</p>
    </div>:<p>GitHub supplies fields or submission requirements that this composer cannot reproduce. Finish in the native form.</p>}
  </details>;
}

function Suggestion({item,input,disabled,onApply}: {item:Advice['suggestions'][number];input:string;disabled:boolean;onApply:(next:string)=>void}) {
  const [replacement,setReplacement]=useState(item.replacement);
  const [dismissed,dismiss]=useState(false);
  if(dismissed)return null;
  return <details><summary>{item.reason||'Suggested revision'}</summary><pre>{item.original}</pre>
    <label>Editable suggestion<textarea aria-label="Editable suggestion" value={replacement} maxLength={2000} onChange={event=>setReplacement(event.currentTarget.value)}/></label>
    <div className="cs-academic-controls"><button className="cs-button" type="button" disabled={disabled||!input.includes(item.original)||
      input.indexOf(item.original)!==input.lastIndexOf(item.original)||input.length-item.original.length+replacement.length>18000}
      onClick={()=>{onApply(replacement);dismiss(true);}}>Apply to local draft</button>
      <button type="button" className="cs-button" onClick={()=>dismiss(true)}>Reject suggestion</button></div>
  </details>;
}

function ComparisonView({data,workspace,pull,onScan,onAnchor,disabled}: {
  data:Comparison;workspace:string;pull:number;onScan:((path:string)=>void)|undefined;
  onAnchor:((path:string,line:number,side:InlineComment['side'])=>void)|undefined;disabled:boolean;
}) {
  const [path,setPath]=useState(data.files[0]?.path??'');
  const [line,setLine]=useState(1);
  const [side,setSide]=useState<InlineComment['side']>('RIGHT');
  const [tab,setTab]=useState<'files'|'commits'|'security'>('files');
  const scanHistory=useWorkspaceResource(workspace,'/scans',{enabled:pull>0});
  const findings=useWorkspaceResource(workspace,'/findings',{enabled:pull>0});
  const comparedScans=scanHistory.value?.filter(scan=>scan.state==='completed'&&scan.context?.origin==='github-pr'&&
    scan.context.repository.toLowerCase()===data.repository.toLowerCase()&&scan.context.number===pull&&
    scan.context.headRevision===data.headRevision&&scan.context.baseRevision===data.baseRevision)??[];
  const matches=(findings.value??[]).filter(finding=>comparedScans.some(scan=>scan.id===finding.scanId));
  const file=data.files.find(item=>item.path===path);
  const selectFile=(next:string)=>{setPath(next);setLine(1);setSide('RIGHT');};
  return <div className="cs-contribution-research cs-pinned-comparison">
    <div className="cs-pinned-header">
      {data.title&&<h3>{data.title}</h3>}
      <div className="cs-pinned-meta">{pull>0&&<span>#{pull}</span>}<PullState state={data.state}/>{data.author&&<span>by @{data.author}</span>}
        <a href={data.url} {...linkProps}>Inspect on GitHub</a></div>
      <div className="cs-pinned-revisions">
        <span><GitBranch size={14} aria-hidden="true"/> <small>Base</small> {data.baseRef} <RevisionLabel revision={data.baseRevision}/></span>
        <span><GitBranch size={14} aria-hidden="true"/> <small>Head</small> {data.headRepository}:{data.headRef} <RevisionLabel revision={data.headRevision}/></span>
      </div>
    </div>
    {data.partial&&<p role="status">This local comparison is bounded. Open GitHub for the complete change set.</p>}
    <div className="cs-change-tabs" role="group" aria-label="Comparison view">
      <button type="button" className="cs-button" aria-pressed={tab==='files'} onClick={()=>setTab('files')}>Files changed</button>
      <button type="button" className="cs-button" aria-pressed={tab==='commits'} onClick={()=>setTab('commits')}>Commits</button>
      {pull>0&&<button type="button" className="cs-button" aria-pressed={tab==='security'} onClick={()=>setTab('security')}>Security evidence</button>}
    </div>
    {tab==='commits'&&<ul className="cs-core-rows cs-change-commits" aria-label="Commits in this comparison">
      {data.commits.map(commit=><li className="cs-core-row" key={commit.sha}><span>{commit.title}{commit.author&&<small>@{commit.author}</small>}</span>
        <RevisionLabel revision={commit.sha}/></li>)}
    </ul>}
    {tab==='security'&&<RequestState loading={findings.loading||scanHistory.loading} error={findings.error||scanHistory.error}>
      {comparedScans.length===0?<p>No completed Semgrep scan is recorded for these pinned PR revisions.</p>:<>
        <p>{matches.length} recorded {matches.length===1?'finding':'findings'} across {comparedScans.length} completed scan reports for these revisions.</p>
        <ul className="cs-core-rows">{comparedScans.map(scan=><li className="cs-core-row" key={scan.id}>
          <Link to={scanLink(scan.id)}>{scan.fileName} · Open Semgrep report</Link></li>)}</ul>
      </>}
    </RequestState>}
    {tab==='files'&&<>
      <ChangeSummary files={data.files.length} commits={data.commits.length} partial={data.partial}
        added={data.files.reduce((sum,item)=>sum+item.added,0)} removed={data.files.reduce((sum,item)=>sum+item.removed,0)}/>
      {data.files.length>0?<div className="cs-change-layout">
      <ChangeNavigator files={data.files.map(item=>({...item,...(item.status?{state:item.status}:{})}))} path={path} onChange={selectFile}/>
      <div className="cs-change-reading">
        {file&&(file.patch?<PatchEvidence key={file.path} path={file.path} patch={file.patch} added={file.added} removed={file.removed} status={file.status}
          annotations={matches.filter(finding=>finding.fileName===file.path).map(finding=>({id:finding.id,line:finding.line,title:lookupRule(finding.ruleId)?.name??finding.ruleId}))}
          findingHref={id=>{const match=matches.find(item=>item.id===id);return match?findingLink(match.scanId,match.id):'#';}}/>:
          <p className="cs-core-message">GitHub did not supply a text patch for this file in the bounded comparison.</p>)}
        {(onScan&&file)&&<div className="cs-change-actions"><button type="button" className="cs-button" disabled={disabled||!canDraftScan(path)||!file.anchorCount||!file.added}
          onClick={()=>onScan(path)}>Scan added lines with Semgrep</button><p>Open recorded findings in Detective or Studio from the scan report.</p></div>}
        {onAnchor&&file?.anchorCount?<div className="cs-contribution-anchor">
          <label>File side<select value={side} onChange={event=>setSide(event.currentTarget.value as InlineComment['side'])}>
            <option value="RIGHT">Head (added or context)</option><option value="LEFT">Base (removed)</option></select></label>
          <label>File line<input type="number" min={1} value={line} onChange={event=>setLine(Number(event.currentTarget.value))}/></label>
          <button type="button" className="cs-button" disabled={disabled||!Number.isSafeInteger(line)||line<1} onClick={()=>onAnchor(path,line,side)}>Draft inline comment</button>
        </div>:null}
      </div>
    </div>:<p>GitHub returned no changed files for these revisions.</p>}</>}
  </div>;
}

function PublicationPreview({preview,stale,disabled,approved,setApproved,onPublish,onReconcile}:{
  preview:ContributionPreview;stale:boolean;disabled:boolean;approved:boolean;setApproved:(value:boolean)=>void;onPublish:()=>void;onReconcile:()=>void;
}) {
  const items:{label:string;value:ReactNode}[]=[{label:'Operation',value:preview.operation},{label:'Repository',value:preview.repository},
    {label:'GitHub account',value:preview.actor?'@'+preview.actor:'No authorized publisher'}];
  if(preview.numberToReview)items.push({label:'Pull request',value:'#'+preview.numberToReview});
  if(preview.baseRevision)items.push({label:'Base revision',value:<code>{preview.baseRevision}</code>});
  if(preview.headRevision)items.push({label:'Head revision',value:<code>{preview.headRevision}</code>},{label:'Head repository',value:preview.headRepository});
  return <section className="cs-contribution-preview" aria-label="Exact publication preview">
    <h3>Exact publication preview</h3><Details items={items}/>
    <pre aria-label="Exact GitHub payload">{JSON.stringify(preview.body,null,2)}</pre>
    {preview.restriction&&<p role="status">{preview.restriction}</p>}
    {stale&&<p role="status">The draft changed. Save it and prepare another preview.</p>}
    <p role="status">{preview.detail??statusLabel[preview.state]}{preview.result&&<> · <a href={preview.result.url} {...linkProps}>GitHub #{preview.result.number}</a> by @{preview.result.author}</>}</p>
    {preview.state==='prepared'&&!preview.restriction&&!stale&&<div className="cs-academic-controls">
      <label className="cs-contribution-choice"><input type="checkbox" checked={approved} disabled={disabled}
        onChange={event=>setApproved(event.currentTarget.checked)}/> I approve this exact payload and GitHub destination.</label>
      <button type="button" className="cs-button" disabled={!approved||disabled} onClick={onPublish}>Publish approved contribution</button>
    </div>}
    {preview.state==='uncertain'&&<button type="button" className="cs-button" disabled={disabled} onClick={onReconcile}>Reconcile with GitHub</button>}
  </section>;
}
