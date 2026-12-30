import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { UserRound } from 'lucide-react';
import { GitHubIcon } from '../../components/GitHubIcon';
import { academicPath, humanError, request, useAcademic, useRemote } from '../client';
import { Action, Details, RequestState } from '../Frame';
import { scanLink } from '../evidence/Scans';
import {GitHubAppConnection} from './GitHubApp';
import type { AccountSecurity, GitHubSummary, PullOption, Repository, Scan } from '../../../shared/types';
import { useWorkspaceResource } from '../workspace-data';

export function GitHubIntegration({workspaceId}: {workspaceId:string}) {
  const {session}=useAcademic();
  const login=useRemote<AccountSecurity>('/account/security',false,session.account?.id);
  const base=academicPath(workspaceId,'/github');
  const state=useWorkspaceResource(workspaceId,'/github',{retain:true});
  const [record,setRecord]=useState('');
  const [verified,setVerified]=useState<GitHubSummary>();
  const [preview,setPreview]=useState<PullOption>();
  const [path,setPath]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const navigate=useNavigate();

  async function perform(action:()=>Promise<void>) {
    if(busy)return;
    setError('');setBusy(true);
    try { await action(); }
    catch(error) { setError(humanError(error)); }
    finally {setBusy(false);}
  }
  function connect(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name=new FormData(event.currentTarget).get('name');
    setPreview(undefined);setVerified(undefined);
    void perform(async()=>{
      const result=await request<{repository:Repository;verified:GitHubSummary}>(base+'/repositories',{method:'POST',data:{name}});
      setRecord(result.repository.id);setVerified(result.verified);state.reload();
    });
  }
  function selectRepository(item:Repository) {
    setPreview(undefined);setVerified(undefined);
    void perform(async()=>{
      setVerified(await request<GitHubSummary>(base+'/repositories/'+item.id));setRecord(item.id);
    });
  }
  function selectPull(number:number) {
    setPreview(undefined);setPath('');
    void perform(async()=>{
      const selected=await request<PullOption>(base+'/repositories/'+record+'/pulls/'+number);
      setPreview(selected);setPath(selected.files.find(file=>file.language)?.path??'');
    });
  }
  function scan() {
    if(!preview||!path)return;
    void perform(async()=>{
      const scan=await request<Scan>(academicPath(workspaceId,'/scans'),{method:'POST',key:crypto.randomUUID(),data:{
        githubRepositoryId:record,number:preview.number,base:preview.baseRevision,head:preview.headRevision,path,
      }});
      navigate(scanLink(scan.id));
    });
  }
  const signIn=<section className="cs-integration-identity" aria-labelledby="cs-github-sign-in">
    <div className="cs-management-section-head"><h2 id="cs-github-sign-in"><UserRound size={17} aria-hidden="true"/> GitHub sign-in</h2>
      {login.value&&<span className="cs-core-tag">{login.value.providers.includes('github')?'Linked':login.value.github?'Not linked':'Setup required'}</span>}</div>
    <p>Sign-in identifies your personal CodeSentinel account. Repository access uses the GitHub App.</p>
    {login.error&&<p role="alert">{login.error}</p>}
    <Link className="cs-management-link" to="/app/settings#sign-in-accounts">Manage connected accounts</Link>
  </section>;
  return <div className="cs-core-page cs-account-page cs-management cs-connected-integrations">
    <header className="cs-account-head">
      <span className="cs-account-avatar" aria-hidden="true"><GitHubIcon size={20}/></span>
      <div><h1>Integrations</h1><p>GitHub connections for {session.workspaces.find(item=>item.id===workspaceId)?.name}.</p></div>
      <Link className="cs-button" to="/app/repositories">Open repositories</Link>
    </header>
    <RequestState loading={state.loading} error={state.error}>{state.value&&<GitHubAppConnection workspaceId={workspaceId} connection={state.value.app}
      canImport={state.value.canImport} repositories={state.value.appRepositories} reload={state.reload} identity={signIn}/>}
    {state.value?.state==='setup-required'?
      <section className="cs-security-section"><h2>Public repository fallback</h2>
        <p>Configure a repository allowlist and enable public reads or provide a scoped read-only credential on the server. Curated pull requests remain available.</p></section>:
      state.value&&<>
        <section className="cs-security-section"><h2>{verified?'Connected · '+verified.name:'Public repository fallback'}</h2>
          {!!state.value.allowed.length&&<form className="cs-account-form cs-management-form cs-management-inline" onSubmit={connect}>
            <label>Approved repository<select name="name">{state.value.allowed.map(name=><option key={name}>{name}</option>)}</select></label>
            <div><button type="submit" className="cs-button" disabled={busy}>Verify and connect</button></div>
          </form>}
          {!!state.value.repositories.length&&<ul className="cs-academic-items">{state.value.repositories.map(item=><li key={item.id}>
            <button type="button" className="cs-button" disabled={busy} onClick={()=>selectRepository(item)}>Verify access · {item.name}</button>
          </li>)}</ul>}
          {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Checking the read-only GitHub connection…</p>}
        </section>
        {verified&&<section className="cs-security-section"><h2>Open pull requests</h2>
          <p>Default branch · {verified.defaultBranch}</p>
          {!!verified.branches.length&&<details><summary>Verified branches</summary>
            <ul className="cs-academic-items">{verified.branches.map(branch=><li key={branch.name}>{branch.name} · <code>{branch.sha}</code></li>)}</ul>
          </details>}
          <form className="cs-account-form cs-management-form cs-management-inline" onSubmit={event=>{
            event.preventDefault();selectPull(Number(new FormData(event.currentTarget).get('number')));
          }}>
            <label>Pull request number<input name="number" type="number" required min={1} max={1000000000}/></label>
            <button type="submit" className="cs-button" disabled={busy}>Look up pull request</button>
          </form>
          {verified.pulls.length?<ul className="cs-academic-items">{verified.pulls.map(pull=><li key={pull.number}>
            <button type="button" disabled={busy} className="cs-button" onClick={()=>selectPull(pull.number)}>
              #{pull.number} · {pull.title}</button> · {pull.baseRef} → {pull.headRef}
          </li>)}</ul>:<p>No open pull requests in the verified repository.</p>}
        </section>}
        {preview&&<section className="cs-security-section"><h2>Pinned changed files · #{preview.number}</h2>
          <Details items={[{label:'Base revision',value:<code>{preview.baseRevision}</code>},{label:'Head revision',value:<code>{preview.headRevision}</code>}]}/>
          <div className="cs-account-form cs-management-form cs-management-inline"><label>GitHub changed file<select value={path} onChange={event=>setPath(event.currentTarget.value)}>
            <option value="">Choose a supported changed file</option>
            {preview.files.map(file=><option disabled={!file.language} key={file.path} value={file.path}>{file.path} · {file.language?file.additions+' added lines':'unsupported'}</option>)}
          </select></label><button type="button" className="cs-button" disabled={!path||busy} onClick={scan}>Scan pinned file</button></div>
        </section>}
      </>}
    </RequestState>
    <div className="cs-management-actions"><Action to="/app/pre-push">Pre-push review</Action><Action to="/app/pulls">Curated sample pull requests</Action></div>
  </div>;
}
