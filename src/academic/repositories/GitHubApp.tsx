import { localContributionReview } from '../client';
import {useState,type FormEvent,type ReactNode} from 'react';
import {Link,useNavigate,useSearchParams} from 'react-router-dom';
import {academicPath,humanError,request,useRemote} from '../client';
import { Book, ChevronDown, CircleDot, File, Folder, GitBranch, GitCommitHorizontal, GitPullRequest, Globe2, Lock, ScanLine, ShieldCheck, Users } from 'lucide-react';
import { GitHubIcon } from '../../components/GitHubIcon';
import { CopyButton, Syntax } from '../../app/workspace/Evidence';
import { ScanStatus, Time } from '../../app/workspace/ui';
import { Details,RequestState} from '../Frame';
import { ManagementTable } from '../ManagementTable';
import { FindingsIndex, ScanHistory } from '../evidence/Scans';
import { outcomeLabel, scanLink, scanState } from '../evidence/security-presentation';
import { useWorkspaceResource } from '../workspace-data';
import { PullBranches, pullState, type GitHubPullItem } from './ConnectedPulls';
import { PullState } from '../contributions/ChangeWorkspace';
import type { AppConnection,GitHubInstallation,GitHubRepository,Language,PullOption,Repository,Scan} from '../../../shared/types';

type Page<T>={items:T[];hasNext:boolean};
type RepositoryInfo=GitHubRepository&{parent:string|null;upstream:string|null};
type View='files'|'commits'|'pulls'|'issues'|'contributors'|'guides';
const views:Record<View,string>={files:'Files',commits:'Commits',pulls:'Pull requests',issues:'Issues',contributors:'Contributors',guides:'Contribution files'};
const viewIcons={files:Folder,commits:GitCommitHorizontal,pulls:GitPullRequest,issues:CircleDot,contributors:Users,guides:Book,findings:ShieldCheck,scans:ScanLine};
const primary=(label:string,action:()=>void,disabled=false)=><button type="button" className="cs-button" onClick={action} disabled={disabled}>{label}</button>;

function Pagination({page,next,change}: {page:number;next:boolean;change:(page:number)=>void}) {
  if(page===1&&!next)return null;
  return <nav className="cs-academic-controls cs-github-pagination" aria-label="GitHub pagination">
    {primary('Previous page',()=>change(page-1),page===1)}
    <span>Page {page}</span>
    {primary('Next page',()=>change(page+1),!next||page>=25)}
  </nav>;
}

export function GitHubAppConnection({workspaceId,connection,canImport,repositories,reload,identity}: {
  workspaceId:string;connection:AppConnection;canImport:boolean;repositories:Repository[];reload:()=>void;identity:ReactNode;
}) {
  const base=academicPath(workspaceId,'/github-app');
  const [query,setQuery]=useSearchParams();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [sync,setSync]=useState(0);
  const feedback=query.get('githubWorkspace')===workspaceId||!query.get('githubWorkspace')?query.get('githubApp'):null;
  const record=query.get('repository')??'';
  const selected=repositories.find(item=>item.id===record);
  const imports=repositories.map(item=>item.name.toLowerCase());
  async function act(action:()=>Promise<void>) {
    if(busy)return;
    setError('');setBusy(true);
    try{await action();}
    catch(error){setError(humanError(error));}
    finally{setBusy(false);}
  }
  const show=(recordId:string)=>setQuery({repository:recordId});
  const grantLabel={unconfigured:'Setup required',disconnected:'Disconnected',authorized:'Authorized',reauthorize:'Reauthorization required'}[connection.state];
  return <>
    <div className="cs-integration-lead">
    <section className="cs-core-panel cs-integration-grant" aria-labelledby="cs-github-grant">
      <div className="cs-management-section-head"><h2 id="cs-github-grant"><GitHubIcon size={18} aria-hidden="true"/> GitHub repository access</h2>
        <span className="cs-core-tag">{grantLabel}</span></div>
      {connection.state==='unconfigured'?<p>Repository authorization requires the separate CodeSentinel GitHub App. Public repository access, when configured, uses the fallback below.</p>:<>
        <p>{connection.state==='authorized'?<>Authorization saved for <strong>@{connection.login}</strong>. CodeSentinel checks access when you browse or scan.</>:
          connection.state==='reauthorize'?'GitHub authorization expired or was revoked. Reauthorize to restore repository access.':
          'Install the GitHub App on an eligible account, select the repositories to share, then authorize access in this workspace.'}</p>
        <div className="cs-management-actions">
          {connection.installUrl&&<a className="cs-button" href={connection.installUrl} target="_blank" rel="noreferrer">Install or manage GitHub App</a>}
          {primary(connection.state==='authorized'?'Reauthorize':'Authorize GitHub repositories',()=>void act(async()=>{
            const {authorizationUrl}=await request<{authorizationUrl:string}>(base+'/start',{method:'POST',data:{}});
            window.location.assign(authorizationUrl);
          }),busy)}
          {connection.state==='authorized'&&<>
            {primary('Refresh GitHub access',()=>{setSync(value=>value+1);reload();},busy)}
            {primary('Disconnect repository access',()=>void act(async()=>{
              await request(base+'/connection',{method:'DELETE'});
              setQuery({});reload();
            }),busy)}
          </>}
        </div>
      </>}
      {feedback&&<p role={feedback==='connected'?'status':'alert'}>{feedback==='connected'?'GitHub authorization saved. Select an installation below.':
        feedback==='declined'?'GitHub authorization was declined. Start again when ready.':
        feedback==='provider'?'GitHub could not complete authorization. Check the App settings and try again.':
        'The authorization session expired or changed. Return to this workspace and try again.'}</p>}
      {busy&&<p role="status">Updating GitHub authorization…</p>}
      {error&&<p role="alert">{error}</p>}
    </section>
    {identity}
    </div>
    {connection.state==='authorized'&&<GitHubCatalog key={sync} base={base} canImport={canImport} busy={busy} imports={imports}
      importRepository={(installation,repository)=>void act(async()=>{
        const result=await request<Repository>(base+'/repositories',{method:'POST',data:{installation,repository}});
        show(result.id);reload();
      })}/>}
    {connection.state==='authorized'&&<section className="cs-security-section">
      <h2>Imported GitHub repositories</h2>
      {repositories.length?<ul className="cs-core-rows cs-management-rows">{repositories.map(item=><li key={item.id} className="cs-core-row">
        <Link to={'?'+new URLSearchParams({repository:item.id})} aria-current={record===item.id?'page':undefined}>{item.name}</Link>
        <Link className="cs-button" to={'/app/repositories/'+item.id} aria-label={'Browse '+item.name}>Browse</Link>
      </li>)}</ul>:<p>No GitHub repositories imported in this workspace.</p>}
    </section>}
    {record&&!selected&&!busy&&<p className="cs-academic-note">Choose an available imported repository to browse it.</p>}
    {selected&&<ImportedRepositoryBrowser key={selected.id+':'+sync} workspaceId={workspaceId} repository={selected} embedded/>}
  </>;
}

function GitHubCatalog({base,canImport,busy,imports,importRepository}: {
  base:string;canImport:boolean;busy:boolean;imports:string[];importRepository:(installation:number,repository:number)=>void;
}) {
  const installations=useRemote<{items:GitHubInstallation[]}>(base+'/installations');
  const [chosen,setChosen]=useState(0);
  const installation=installations.value?.items.find(item=>chosen===item.id&&!item.suspended&&item.contents)?.id
    ??installations.value?.items.find(item=>!item.suspended&&item.contents)?.id??0;
  const [search,setSearch]=useState('');
  const [page,setPage]=useState(1);
  const repositories=useRemote<Page<GitHubRepository>&{truncated:boolean}>(installation
    ?base+'/catalog?'+new URLSearchParams({installation:String(installation),page:String(page),q:search}):'');
  const tooMany=repositories.value?.truncated;
  const grant=installations.value?.items.find(item=>item.id===installation);
  function find(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearch(String(new FormData(event.currentTarget).get('search')??''));setPage(1);
  }
  return <section className="cs-security-section cs-integration-catalog" aria-labelledby="cs-available-repositories">
    <h2 id="cs-available-repositories">Available repositories</h2>
    <RequestState loading={installations.loading} error={installations.error}>
      {installations.value?.items.length===0?<p>GitHub returned no accessible installations. Install the App on an eligible account and refresh.</p>:
        installations.value?.items.length&&<div className="cs-account-form cs-management-form cs-installation-picker">
          <label>GitHub installation<select value={installation} onChange={event=>{setChosen(Number(event.currentTarget.value));setPage(1);}}>
            {installation===0&&<option value={0}>No active installations</option>}
            {installations.value.items.map(item=><option disabled={item.suspended||!item.contents} key={item.id} value={item.id}>{item.account} · {item.type}{item.suspended?' · suspended':!item.contents?' · Contents access required':''}</option>)}
          </select></label>
        </div>}
      {grant&&<>
        <dl className="cs-account-ledger cs-installation-permissions">
          <div><dt>Repository contents</dt><dd>{grant.contentsWrite?'Read and write':'Read access'}</dd></div>
          <div><dt>Pull request write grant</dt><dd>{grant.pullWrite?'Granted':'Not granted'}</dd></div>
          <div><dt>Issue write grant</dt><dd>{grant.issueWrite?'Granted':'Not granted'}</dd></div>
        </dl>
        <form className="cs-account-form cs-management-form cs-management-inline" onSubmit={find}>
          <label>Search authorized repositories<input name="search" maxLength={120} type="search" placeholder="Search by repository name"/></label>
          <button type="submit" className="cs-button">Search</button>
        </form>
        {!canImport&&<p>Workspace owners and admins can import repositories.</p>}
        <RequestState loading={repositories.loading} error={repositories.error}>
          {tooMany&&<p className="cs-academic-note">Showing the first 400 accessible repositories. Narrow the installation’s repository selection to include other repositories.</p>}
          {repositories.value?.items.length?<ManagementTable label="Authorized repositories" heads={['Repository','Visibility','Workspace access']}
            rows={repositories.value.items.map(item=>({id:String(item.id),cells:[
              <><strong>{item.name}</strong>{item.description&&<small>{item.description}</small>}</>,
              <span className="cs-core-tag">{item.visibility}{item.fork?' · fork':''}</span>,
              imports.includes(item.name.toLowerCase())?'Imported':
                canImport?primary('Import '+item.name,()=>importRepository(installation,item.id),busy):'Owner or admin required',
            ]}))}/>:<p>No accessible repositories match this search.</p>}
          <Pagination page={page} next={!!repositories.value?.hasNext&&page<20} change={setPage}/>
        </RequestState>
      </>}
    </RequestState>
  </section>;
}

type Branch={name:string;sha:string;protected:boolean};
type History={sha:string;title:string;author:string;date:string|null};
type Activity=GitHubPullItem|{number:number;title:string;state:string;author:string|null};
type Content={number:number;title:string;body:string;state:string;draft:boolean;author:string|null};
type File={path:string;language:Language|null;directory:boolean};
type Directory={items:File[];path:string;revision:string;truncated:boolean};
type Guides={documents:{path:string;text:string}[];revision:string};
type Collection=(Page<History>&{revision:string})|Page<Activity>|Page<{login:string;contributions:number}>;
const href=(base:string,params:Record<string,string>)=>base+'?'+new URLSearchParams(params);

export function ImportedRepositoryBrowser({workspaceId,repository,embedded=false}: {
  workspaceId:string;repository:Repository;embedded?:boolean;
}) {
  const url=academicPath(workspaceId,'/github-app/repositories/'+repository.id);
  const navigate=useNavigate();
  const [params]=useSearchParams();
  const tab=params.get('tab')??'files';
  const view=Object.hasOwn(views,tab)?tab as View:'files';
  const evidence=tab==='findings'||tab==='scans';
  const SectionHeading=embedded?'h3':'h2';
  const meta=useRemote<RepositoryInfo>(url);
  const [branch,setBranch]=useState('');
  const [branchPage,setBranchPage]=useState(1);
  const showBranches=!evidence&&(view==='files'||view==='commits');
  const branches=useRemote<Page<Branch>>(showBranches?href(url,{view:'branches',page:String(branchPage)}):'');
  const reports=useWorkspaceResource(workspaceId,'/scans',{query:new URLSearchParams({repository:repository.id}),enabled:!evidence});
  const ref=branch||meta.value?.defaultBranch||branches.value?.items[0]?.name||'';
  const branchOptions=[...new Set([ref,...(branches.value?.items.map(item=>item.name)??[])].filter(Boolean))];
  const latest=reports.value?.[0];
  async function onScan(data:object,studio=false) {
    const report=await request<Scan>(academicPath(workspaceId,'/scans'),{
      method:'POST',key:crypto.randomUUID(),data:{...data,githubRepositoryId:repository.id},
    });
    navigate(studio?'/app/studio?'+new URLSearchParams({scan:report.id}):scanLink(report.id));
  }
  return <div className="cs-connected-repository">
    <header className="cs-repo-bar">
      <Link to={embedded?'/app/repositories/'+repository.id:'/app/repositories'} className="cs-repo-bar-name">
        <Book size={15} aria-hidden="true"/>{embedded?repository.name:'Repositories'}
      </Link>
      <nav aria-label="Repository sections" className="cs-subnav">
        {[...Object.entries(views).map(([key,label])=>[key,key==='files'?'Code':label]),['findings','Findings'],['scans','Scans']].map(([key,label])=>{
          const next=new URLSearchParams(params);next.set('tab',key!);
          if(key!=='pulls')next.delete('pull');
          const Icon=viewIcons[key as keyof typeof viewIcons];
          return <Link key={key} to={'?'+next} aria-current={(evidence?tab:view)===key?'page':undefined}>
            <Icon size={15} aria-hidden="true"/>{label}
          </Link>;
        })}
      </nav>
      <div className="cs-repo-bar-tools">
        {showBranches&&<label className="cs-repo-branch"><GitBranch size={14} aria-hidden="true"/>
          <select aria-label="Branch" value={ref} onChange={event=>setBranch(event.currentTarget.value)} disabled={!branchOptions.length}>
            {!branchOptions.length&&<option value="">Loading branches…</option>}{branchOptions.map(item=><option key={item} value={item}>{item}{branches.value?.items.find(branch=>branch.name===item)?.protected?' · protected':''}</option>)}
          </select><ChevronDown size={12} aria-hidden="true"/></label>}
        {latest?.state==='completed'&&<Link className="cs-button" to={'/app/studio?'+new URLSearchParams({scan:latest.id})}>Open in Studio</Link>}
      </div>
    </header>
    <div className={embedded?'cs-embedded-repo':'cs-core-page cs-repo-page'}>
      <div className="cs-core-heading"><div>{embedded?<h2>{repository.name}</h2>:<h1>{repository.name}</h1>}
        {meta.value?.description&&<p>{meta.value.description}</p>}</div>
        <div className="cs-repo-heading-tags"><span className="cs-core-tag"><GitHubIcon size={14} aria-hidden="true"/> GitHub App</span>
          {meta.value&&<span className="cs-core-tag">
            {meta.value.visibility==='public'?<Globe2 size={14} aria-hidden="true"/>:<Lock size={14} aria-hidden="true"/>}
            {meta.value.visibility}
          </span>}</div></div>
      <RequestState loading={meta.loading} error={meta.error}>{meta.value&&<>
        {evidence?tab==='findings'?<FindingsIndex workspaceId={workspaceId} repositoryId={repository.id} embedded />:
          <ScanHistory workspaceId={workspaceId} repositoryId={repository.id} embedded />:
          <div className="cs-repo-content">
            <div>
              {showBranches&&<RequestState loading={branches.loading} error={branches.error}>
                <Pagination page={branchPage} next={!!branches.value?.hasNext} change={setBranchPage}/>
              </RequestState>}
              <RepositoryView key={view+':'+ref+':'+(params.get('pull')??'')} {...{url,view,ref,onScan}} repoId={repository.id}
                initialPull={view==='pulls'?Number(params.get('pull')):0} sectionHeading={SectionHeading}/>
            </div>
            <aside className="cs-repo-aside" aria-label="Repository details">
              <section><SectionHeading>Latest scan</SectionHeading><RequestState loading={reports.loading} error={reports.error}>
                {latest?<Details items={[
                  {label:'Execution',value:<Link to={scanLink(latest.id)}><ScanStatus state={scanState(latest)} label={outcomeLabel(latest)} layout="inline"/></Link>},
                  {label:'Coverage',value:latest.filesChecked+' checked'},{label:'Started',value:<Time iso={latest.startedAt}/>},
                ]}/>:<p>No scans recorded.</p>}
              </RequestState></section>
              <section><SectionHeading>Repository access</SectionHeading><Details items={[
                {label:'Visibility',value:meta.value.visibility},{label:'Default branch',value:<code>{meta.value.defaultBranch}</code>},
                ...(meta.value.fork?[{label:'Fork of',value:meta.value.parent??'Unavailable'}]:[]),
                ...(meta.value.upstream&&meta.value.upstream!==meta.value.parent?[{label:'Upstream',value:meta.value.upstream}]:[]),
              ]}/></section>
            </aside>
          </div>}
      </>}</RequestState>
    </div>
  </div>;
}

function RepositoryView({url,view,ref,onScan,repoId,initialPull,sectionHeading:SectionHeading}: {
  url:string;repoId:string;view:View;ref:string;initialPull:number;sectionHeading:'h2'|'h3';onScan:(data:object,studio?:boolean)=>Promise<void>;
}) {
  const [page,setPage]=useState(1);
  const [state,setState]=useState('open');
  const [selected,setSelected]=useState<number>(Number.isInteger(initialPull)&&initialPull>0&&initialPull<=1_000_000_000?initialPull:0);
  const [directory,setDirectory]=useState('');
  const [revision,setRevision]=useState('');
  const [file,setFile]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const activity=view==='pulls'||view==='issues';
  const DetailHeading=SectionHeading==='h2'?'h3':'h4';
  const listing=useRemote<Collection|Directory|Guides>(href(url,{view,page:String(page),state,ref,path:directory,...(revision?{revision}:{})}));
  const source=useRemote<{path:string;source:string;revision:string}>(view==='files'&&file&&revision?href(url,{view:'source',path:file,revision,ref}):'');
  const detail=useRemote<Content>(activity&&selected?href(url,{view:view+'-detail',number:String(selected)}):'');
  const pull=useRemote<PullOption>(view==='pulls'&&selected?href(url,{view:'pull-preview',number:String(selected)}):'');
  async function scan(data:object,studio=false) {
    if(busy)return;
    setBusy(true);setError('');
    try{await onScan(data,studio);}
    catch(error){setError(humanError(error));}
    finally{setBusy(false);}
  }
  function directoryLink(path:string,commit:string) {
    setDirectory(path);setRevision(commit);setFile('');
  }
  const data=listing.value;
  return <div className="cs-github-browser">
    <SectionHeading>{views[view]}</SectionHeading>
    {activity&&<div className="cs-academic-controls"><label>State<select value={state} onChange={event=>{
      setState(event.currentTarget.value);setPage(1);setSelected(0);
    }}><option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option></select></label></div>}
    <RequestState loading={listing.loading} error={listing.error}>
      {view==='files'&&data&&'path' in data&&<>
        <p className="cs-repo-scope"><code>{data.path||'Repository root'}</code> · <code title={data.revision}>{data.revision.slice(0,12)}</code></p>
        {data.truncated&&<p className="cs-core-message">Showing a bounded portion of this directory.</p>}
        <div className="cs-connected-file-grid" data-open={!!file}>
          <section className="cs-source-frame" aria-label="File explorer">
            <header><GitBranch size={15} aria-hidden="true"/><strong>{ref}</strong></header>
            <div className="cs-directory-label">Name</div>
            {data.path&&primary('Parent directory',()=>directoryLink(data.path.split('/').slice(0,-1).join('/'),data.revision))}
            {data.items.map(entry=>{
              const Icon=entry.directory?Folder:File;
              return <button type="button" key={entry.path} disabled={!entry.directory&&!entry.language} aria-pressed={!entry.directory&&file===entry.path}
                onClick={()=>{if(entry.directory)directoryLink(entry.path,data.revision);else {setRevision(data.revision);setFile(entry.path);}}}>
                <Icon size={15} aria-hidden="true"/>{entry.path.split('/').at(-1)}
                {!entry.directory&&!entry.language&&<small>Unsupported</small>}
              </button>;
            })}
            {!data.items.length&&<p className="cs-core-message">No files in this directory.</p>}
          </section>
          {file&&<div>
            <RequestState loading={source.loading} error={source.error}>{source.value&&<section className="cs-source-frame" aria-label={source.value.path}>
              <header><File size={15} aria-hidden="true"/><code>{source.value.path}</code><CopyButton text={source.value.source} label="Copy visible source" iconOnly/></header>
              <div className="cs-repo-source" role="region" tabIndex={0} aria-label="Scrollable repository source">
                {source.value.source.split('\n').map((line,index)=><div key={index}><span>{index+1}</span><code><Syntax text={line}/></code></div>)}
              </div>
              <div className="cs-change-row">
                {primary('Scan '+file,()=>void scan({branch:ref,head:source.value!.revision,path:file}),busy)}
                {primary('Scan and open in Studio',()=>void scan({branch:ref,head:source.value!.revision,path:file},true),busy)}
              </div>
            </section>}</RequestState>
          </div>}
        </div>
      </>}
      {view==='guides'&&data&&'documents' in data&&<>
        <p>Default branch revision · <code>{data.revision}</code></p>
        {data.documents.length?data.documents.map(doc=><details key={doc.path}><summary>{doc.path}</summary>
          <pre className="cs-academic-code" tabIndex={0}>{doc.text}</pre></details>):<p>No contribution files found in the supported locations.</p>}
      </>}
      {data&&'hasNext' in data&&<>
        {data.items.length?<ul className="cs-source-frame cs-github-rows">{data.items.map(item=><li className="cs-change-row" key={'number' in item?item.number:'sha' in item?item.sha:item.login}>
          {'number' in item?<div className="cs-repo-activity">
            <button className="cs-button" type="button" aria-pressed={selected===item.number} onClick={()=>setSelected(item.number)}>
              {'baseRef' in item?<GitPullRequest size={15} aria-hidden="true"/>:<CircleDot size={15} aria-hidden="true"/>}
              #{item.number} · {item.title}
            </button>
            {'baseRef' in item?<PullState state={pullState(item)}/>:<span className="cs-core-tag">{item.state}</span>}
            {item.author&&<span>@{item.author}</span>}
            {'baseRef' in item&&<PullBranches head={item.headRef} base={item.baseRef}/>}
          </div>:
            'title' in item?<><strong>{item.title.split('\n')[0]}</strong><p><code>{item.sha}</code>{item.author?' · '+item.author:''}
              {item.date&&<> · <time dateTime={item.date}>{new Date(item.date).toLocaleDateString()}</time></>}</p></>:
            'login' in item?<>{item.login} · {item.contributions} contributions</>:null}
        </li>)}</ul>:<p>No {views[view].toLowerCase()} on this page.</p>}
        <Pagination page={page} next={data.hasNext} change={next=>{
          if(view==='commits'&&'revision' in data)setRevision(data.revision);
          setPage(next);
        }}/>
      </>}
    </RequestState>
    {(view==='files'||view==='commits')&&listing.error&&primary('Refresh branch '+(view==='files'?'files':'history'),()=>{
      setRevision('');setDirectory('');setFile('');setPage(1);listing.reload();
    })}
    {!!selected&&<RequestState loading={detail.loading} error={detail.error}>{detail.value&&<>
      <DetailHeading>#{detail.value.number} · {detail.value.title}</DetailHeading>
      <p>{detail.value.draft?'Draft · ':''}{detail.value.state}{detail.value.author?' · @'+detail.value.author:''}</p>
      {detail.value.body?<pre className="cs-academic-code" tabIndex={0}>{detail.value.body}</pre>:<p>No description.</p>}
    </>}</RequestState>}
    {localContributionReview()&&view==='pulls'&&!!selected&&<Link to={'/app/pull-requests/review?'+
      new URLSearchParams({repo:repoId,pull:String(selected)})}>Review and draft comments</Link>}
    {localContributionReview()&&activity&&<div className="cs-academic-controls">
      <Link to={(view==='pulls'?'/app/pull-requests/compose':'/app/issues/compose')+'?repo='+repoId}>
        {view==='pulls'?'Prepare a pull request':'Prepare an issue'}</Link>
    </div>}
    {view==='pulls'&&!!selected&&<RequestState loading={pull.loading} error={pull.error}>
      {pull.value&&<PullReview key={pull.value.number+':'+pull.value.headRevision} url={url} pull={pull.value} heading={DetailHeading} busy={busy} scan={data=>void scan(data)}/>}
    </RequestState>}
    {busy&&<p role="status">Starting the pinned Semgrep scan…</p>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}

function PullReview({url,pull,heading:Heading,busy,scan}: {url:string;pull:PullOption;heading:'h3'|'h4';busy:boolean;scan:(data:object)=>void}) {
  const [path,setPath]=useState(pull.files.find(file=>file.language)?.path??pull.files[0]?.path??'');
  const input={number:String(pull.number),base:pull.baseRevision,head:pull.headRevision,path};
  const diff=useRemote<{diff:string|null;additions:number;deletions:number}>(path?href(url,{view:'pull-diff',...input}):'');
  return <>
    <Heading>Pinned changes</Heading>
    <Details items={[{label:'Base',value:<code>{pull.baseRevision}</code>},{label:'Head',value:<code>{pull.headRevision}</code>}]}/>
    {pull.files.length?<div className="cs-academic-controls">
      <label>Changed file<select value={path} onChange={event=>setPath(event.currentTarget.value)}>
        {pull.files.map(file=><option key={file.path} value={file.path}>{file.path} · {file.language?'supported':'unsupported for scanning'}</option>)}
      </select></label>
      {primary('Scan added lines',()=>scan({...input,number:pull.number}),busy||!pull.files.some(file=>file.path===path&&file.language))}
    </div>:<p>No reviewable files in the pinned comparison.</p>}
    <RequestState loading={diff.loading} error={diff.error}>{diff.value&&(diff.value.diff?
      <pre tabIndex={0} aria-label="Pinned file diff" className="cs-academic-code">{diff.value.diff}</pre>:<p>GitHub did not provide a bounded text diff for this file.</p>)}</RequestState>
  </>;
}
