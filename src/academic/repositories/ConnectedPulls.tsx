import { localContributionReview } from '../client';
import { useState } from 'react';
import { ArrowDownRight, ArrowRight, BookOpen, GitPullRequest } from 'lucide-react';
import { GitHubIcon } from '../../components/GitHubIcon';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, SearchField } from '../../app/workspace/ui';
import { academicPath, useAcademic, useRemote } from '../client';
import { RequestState } from '../Frame';
import { PullState } from '../contributions/ChangeWorkspace';
import { contributionRoutes } from '../../../shared/contributions';
import type { PullOption, Repository } from '../../../shared/types';
import { useWorkspaceResource } from '../workspace-data';

export type GitHubPullItem = {
  number: number; title: string; draft: boolean; state: string; author: string | null;
  baseRef: string; headRef: string;
};

export function pullState(item: GitHubPullItem) {
  return item.state === 'open' && item.draft ? 'draft' : item.state;
}

export function PullBranches({head,base}: {head:string;base:string}) {
  return <span className="cs-pull-branches">
    <code aria-hidden="true">{head}</code><ArrowRight size={13} aria-hidden="true"/><code aria-hidden="true">{base}</code>
    <span className="visually-hidden">Head branch {head} into base branch {base}</span>
  </span>;
}

export function ConnectedPulls({workspaceId}: {workspaceId:string}) {
  const [query,setQuery]=useSearchParams();
  const github=useWorkspaceResource(workspaceId,'/github',{watch:true});
  const app=github.value?.app;
  const repos=app?.state==='authorized' ? github.value!.appRepositories : [];
  const repo=repos.find(row=>row.id===query.get('repo'))??repos[0];
  const local=localContributionReview();
  const setup={
    unconfigured:['GitHub App setup required','Set up GitHub repository access to browse pull requests in CodeSentinel.'],
    disconnected:['Connect GitHub repositories','Authorize the GitHub App and import a repository to review its pull requests here.'],
    reauthorize:['Reconnect GitHub repositories','Refresh your GitHub App authorization to restore access to pull requests.'],
    authorized:['Import a GitHub repository','Choose an eligible repository in Integrations to start reviewing pull requests.'],
  } as const;
  return <div className="cs-core-page cs-connected-pulls">
    <header className="cs-core-heading"><div><h1>Pull requests</h1><p>Browse changes from GitHub and open a pull request for review.</p></div>
      {local&&repo&&<Link className="cs-button" to={contributionRoutes.pull+'?'+new URLSearchParams({repo:repo.id})}>
        <GitPullRequest size={16} aria-hidden="true"/> Prepare pull request
      </Link>}
    </header>
    <RequestState loading={github.loading} error={github.error}>
      {repo?<section aria-label="GitHub pull requests">
        <label className="cs-directory-select"><span><GitHubIcon size={16} aria-hidden="true"/> Repository</span>
          <select className="cs-core-select" value={repo.id} onChange={event=>setQuery({repo:event.currentTarget.value})}>
            {repos.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <PullDirectory key={repo.id} workspaceId={workspaceId} repo={repo} local={local}/>
      </section>:app&&<section className="cs-core-panel cs-pull-connect" aria-labelledby="cs-pull-connect-heading">
        <span className="cs-directory-icon"><GitHubIcon size={20} aria-hidden="true"/></span>
        <div><h2 id="cs-pull-connect-heading">{setup[app.state][0]}</h2><p>{setup[app.state][1]}</p></div>
        <Link className="cs-button cs-button-primary" to="/app/integrations">Manage GitHub access <ArrowRight size={15} aria-hidden="true"/></Link>
      </section>}
      {github.value&&github.value.repositories.length>0&&<p className="cs-pull-scope">
        For public fallback repositories, <Link to="/app/integrations">use the public GitHub adapter</Link>.
      </p>}
    </RequestState>
    <SamplePulls workspaceId={workspaceId}/>
  </div>;
}

function PullDirectory({workspaceId,repo,local}: {workspaceId:string;repo:Repository;local:boolean}) {
  const {session}=useAcademic();
  const [state,setState]=useState('open');
  const [page,setPage]=useState(1);
  const [search,setSearch]=useState('');
  const path=academicPath(workspaceId,'/github-app/repositories/'+repo.id);
  const result=useRemote<{items:GitHubPullItem[];hasNext:boolean}>(
    path+'?'+new URLSearchParams({view:'pulls',state,page:String(page)}),false,session.account?.id,
  );
  const term=search.trim().toLowerCase();
  const pulls=(result.value?.items??[]).filter(pull=>
    [String(pull.number),'#'+pull.number,pull.title,pull.author?'@'+pull.author:'',pull.headRef,pull.baseRef].some(value=>value.toLowerCase().includes(term)),
  );
  const repositoryPath='/app/repositories/'+repo.id;
  return <>
    <div className="cs-core-toolbar" role="search" aria-label="Filter GitHub pull requests">
      <SearchField label="Search this page" placeholder="Title, number, author or branch…" value={search} onChange={setSearch}/>
      <select className="cs-core-select" aria-label="Pull request state" value={state} onChange={event=>{setState(event.currentTarget.value);setPage(1);}}>
        <option value="open">Open</option><option value="closed">Closed</option><option value="all">All states</option>
      </select>
      <Link className="cs-button" to={repositoryPath}>Browse repository</Link>
    </div>
    <RequestState loading={result.loading} error={result.error}>
      {result.value&&(pulls.length?<ul className="cs-core-rows cs-pull-list" aria-label="Pull requests">
        {pulls.map(pull=>{
          const review=local?contributionRoutes.review+'?'+new URLSearchParams({repo:repo.id,pull:String(pull.number)}):
            repositoryPath+'?'+new URLSearchParams({tab:'pulls',pull:String(pull.number)});
          return <li className="cs-core-row" key={pull.number}>
            <div className="cs-pull-identity"><div className="cs-core-row-title">
              <Link to={review}>{pull.title}</Link><PullState state={pullState(pull)}/>
            </div>
            <div className="cs-core-row-meta"><span>#{pull.number}{pull.author?' · @'+pull.author:''}</span>
              <PullBranches head={pull.headRef} base={pull.baseRef}/></div>
            </div>
            <Link className="cs-button" to={review} aria-label={'Review pull request #'+pull.number}>Review <ArrowRight size={14} aria-hidden="true"/></Link>
          </li>;
        })}
      </ul>:<EmptyState compact title={term?'No pull requests on this page match your search.':'No pull requests in this view.'}
        action={term?<button type="button" className="cs-button" onClick={()=>setSearch('')}>Clear search</button>:undefined}/>)}
    </RequestState>
    {result.error&&<div className="cs-academic-controls"><button type="button" className="cs-button" onClick={result.reload}>Retry</button>
      <Link to="/app/integrations">Check GitHub access</Link></div>}
    {result.value&&(page>1||result.value.hasNext)&&<nav className="cs-github-pagination" aria-label="Pull request pages">
      <button type="button" className="cs-button" disabled={page===1} onClick={()=>setPage(page-1)}>Previous page</button>
      <span>Page {page}</span>
      <button type="button" className="cs-button" disabled={!result.value.hasNext||page>=25} onClick={()=>setPage(page+1)}>Next page</button>
    </nav>}
  </>;
}

function SamplePulls({workspaceId}: {workspaceId:string}) {
  const {session}=useAcademic();
  const [open,setOpen]=useState(false);
  const pulls=useRemote<PullOption[]>(open?academicPath(workspaceId,'/sample-pulls'):'',false,session.account?.id);
  return <details className="cs-pull-samples" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary><BookOpen size={16} aria-hidden="true"/> Curated examples</summary>
    <p>Practice scanning added lines in curated sample repositories.</p>
    {open&&<RequestState loading={pulls.loading} error={pulls.error}>
      <ul className="cs-core-rows">{pulls.value?.map(pull=><li className="cs-core-row" key={pull.id}>
        <div><strong>{pull.title}</strong><div className="cs-core-row-meta">{pull.repository} #{pull.number}</div></div>
        <ul className="cs-sample-file-links">{pull.files.map(file=><li key={file.path}>
          <Link to={'/app/new-scan?'+new URLSearchParams({pull:pull.id,path:file.path})}>{file.path} <ArrowDownRight size={12} aria-hidden="true"/></Link>
          <small>{file.language?file.additions+' added line(s)':'Unsupported file'}</small>
        </li>)}</ul>
      </li>)}</ul>
    </RequestState>}
  </details>;
}
