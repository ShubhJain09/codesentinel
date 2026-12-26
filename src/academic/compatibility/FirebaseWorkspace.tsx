import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Page, RequestState } from '../Frame';
import { humanError, request, useRemote } from '../client';
import type { AcademicAccount, Member, Repository, Scan, ScanDetail, Workspace } from '../../../shared/types';

const api='/firebase/store';
const sections=['overview','repositories','scans','members','history'] as const;
type Section=typeof sections[number];
type Session={account:AcademicAccount;workspaces:Workspace[]};
type ArchivedPublication={id:string;repository:string;kind:string;state:string;createdAt:number};
type ArchivedExecution={id:string;language:string;status:string;startedAt:string;exitCode:number|null};
const titles:Record<Section,string>={overview:'Overview',repositories:'Repositories',scans:'Scans',members:'Members',history:'History'};

function WorkspaceContent({workspace,section}: {workspace:Workspace;section:Section}) {
  const base=api+'/workspaces/'+workspace.id;
  const repositories=useRemote<Repository[]>(section==='repositories'||section==='overview'?base+'/repositories':'');
  const scans=useRemote<Scan[]>(section==='scans'||section==='overview'?base+'/scans':'');
  const people=useRemote<Member[]>(section==='members'?base+'/members':'');
  const publications=useRemote<ArchivedPublication[]>(section==='history'?base+'/publication-history':'');
  const executions=useRemote<ArchivedExecution[]>(section==='history'?base+'/studio-history':'');
  const [scanId,setScanId]=useState('');
  const [invitation,setInvitation]=useState('');
  const detail=useRemote<ScanDetail>(section==='scans'&&scanId?base+'/scans/'+scanId:'');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);

  async function save(event:FormEvent<HTMLFormElement>,kind:'repository'|'scan') {
    event.preventDefault();
    const form=event.currentTarget;
    const input=new FormData(form);
    setError('');
    setBusy(true);
    try {
      if(kind==='repository') {
        await request(base+'/repositories',{method:'POST',data:{name:input.get('name')}});
        repositories.reload();
      } else {
        const scan=await request<Scan>(base+'/scans',{method:'POST',
          data:{language:input.get('language'),fileName:input.get('fileName'),source:input.get('source')}});
        setScanId(scan.id);
        scans.reload();
      }
      form.reset();
    }catch(error){setError(humanError(error));}
    finally{setBusy(false);}
  }

  async function changeMembership(event:FormEvent<HTMLFormElement>,memberId?:string){
    event.preventDefault();
    const form=event.currentTarget;
    const data=new FormData(form);
    setError('');
    setBusy(true);
    try{
      if(memberId){
        await request(base+'/members/'+memberId,{method:'PATCH',data:{role:data.get('role')}});
        people.reload();
      }else{
        const invite=await request<{token:string}>(base+'/invitations',{method:'POST',data:{email:data.get('email')}});
        setInvitation(invite.token);
        form.reset();
      }
    }catch(error){setError(humanError(error));}
    finally{setBusy(false);}
  }

  return <section className="cs-core-panel" aria-labelledby="firebase-preview-section">
    <h2 id="firebase-preview-section">{titles[section]}</h2>
    {error&&<p role="alert">{error}</p>}
    {section==='overview'&&<RequestState loading={repositories.loading||scans.loading} error={repositories.error||scans.error}>
      <p>{repositories.value?.length??0} repository records · {scans.value?.length??0} recent scans</p>
      {scans.value?.length?<ul>{scans.value.slice(0,5).map(scan=><li key={scan.id}>{scan.fileName} · {scan.state}</li>)}</ul>:<p>No scans yet.</p>}
    </RequestState>}
    {section==='repositories'&&<>
      <RequestState loading={repositories.loading} error={repositories.error}>
        {repositories.value?.length?<ul>{repositories.value.map(repo=><li key={repo.id}>{repo.name}</li>)}</ul>:<p>No repository records in this Firestore workspace.</p>}
      </RequestState>
      {workspace.role!=='member'&&<form className="cs-academic-form" onSubmit={event=>void save(event,'repository')}>
        <label>Repository name<input name="name" minLength={2} maxLength={120} required/></label>
        <div><button className="cs-button" disabled={busy}>Add repository</button></div>
      </form>}
    </>}
    {section==='scans'&&<>
      <RequestState loading={scans.loading} error={scans.error}>
        {scans.value?.length?<ul>{scans.value.map(scan=><li key={scan.id}><button type="button" className="cs-button"
          aria-pressed={scanId===scan.id} onClick={()=>setScanId(scan.id)}>{scan.fileName} · {scan.state}</button></li>)}</ul>:<p>No scans in this Firestore workspace.</p>}
      </RequestState>
      {scanId&&<RequestState loading={detail.loading} error={detail.error}>
        {detail.value&&<div><h3>{detail.value.scan.fileName}</h3>
          {detail.value.scan.failure?<p>{detail.value.scan.failure}</p>:<p>{detail.value.findings.length} configured rule matches</p>}
          {detail.value.findings.length>0&&<ul>{detail.value.findings.map(finding=><li key={finding.id}>
            {finding.ruleId} · {finding.severity} · line {finding.line}<p>{finding.message}</p><code>{finding.evidence}</code>
          </li>)}</ul>}
        </div>}
      </RequestState>}
      <form className="cs-academic-form" onSubmit={event=>void save(event,'scan')}>
        <label>Language<select name="language"><option value="javascript">JavaScript</option><option value="typescript">TypeScript</option><option value="python">Python</option></select></label>
        <label>File name<input name="fileName" maxLength={120} required/></label>
        <label>Synthetic source<textarea name="source" maxLength={32768} required/></label>
        <div><button className="cs-button" disabled={busy}>{busy?'Scanning…':'Run Semgrep'}</button></div>
      </form>
    </>}
    {section==='members'&&<RequestState loading={people.loading} error={people.error}>
      <ul>{people.value?.map(member=><li key={member.id}>{member.name} · @{member.username} · {member.role}
        {workspace.kind==='organization'&&workspace.role==='owner'&&member.role!=='owner'&&
          <form className="cs-academic-controls" onSubmit={event=>void changeMembership(event,member.id)}>
            <label>Role for @{member.username} <select name="role" defaultValue={member.role}>
              <option value="member">Member</option><option value="admin">Administrator</option><option value="owner">Organization owner</option>
            </select></label>
            <button className="cs-button" disabled={busy}>Save role</button>
          </form>}
      </li>)}</ul>
      {workspace.kind==='organization'&&workspace.role!=='member'&&
        <form className="cs-academic-form" onSubmit={event=>void changeMembership(event)}>
          <label>Email to invite<input name="email" type="email" required/></label>
          <div><button className="cs-button" disabled={busy}>Create invitation</button></div>
          {invitation&&<label>Private invitation code<input value={invitation} readOnly onFocus={event=>event.currentTarget.select()}/></label>}
        </form>}
    </RequestState>}
    {section==='history'&&<>
      <h3>Publication history</h3>
      <RequestState loading={publications.loading} error={publications.error}>
        {publications.value?.length?<ul>{publications.value.map(item=><li key={item.id}>{item.repository} · {item.kind} · {item.state}</li>)}</ul>:<p>No imported publication history.</p>}
      </RequestState>
      <h3>Studio execution history</h3>
      <RequestState loading={executions.loading} error={executions.error}>
        {executions.value?.length?<ul>{executions.value.map(item=><li key={item.id}>{item.language} · {item.status}{item.exitCode!==null?' · Exit '+item.exitCode:''}</li>)}</ul>:<p>No imported Studio executions.</p>}
      </RequestState>
    </>}
  </section>;
}

export function FirebaseWorkspace({defaultSection='repositories'}:{defaultSection?:Section}={}) {
  const native=useRemote<Session>(api+'/session');
  const [query,setQuery]=useSearchParams();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const available=native.value?.workspaces??[];
  const selected=available.find(workspace=>workspace.id===query.get('workspace'))??available[0];
  const view=query.get('view') as Section;
  const section=sections.includes(view)?view:defaultSection;
  useEffect(()=>{
    if(native.error!=='Initialize the Firestore preview for this account.')return;
    let cancelled=false;
    void request(api+'/account',{method:'POST',data:{}}).then(()=>{
      if(!cancelled)native.reload();
    }).catch(error=>{if(!cancelled)setError(humanError(error));});
    return ()=>{cancelled=true;};
  },[native.error,native.reload]);
  async function manageOrganization(event:FormEvent<HTMLFormElement>,accept=false) {
    event.preventDefault();
    const form=event.currentTarget;
    setError('');
    setBusy(true);
    try{
      const data=new FormData(form);
      const organization=await request<Workspace>(api+(accept?'/invitations/accept':'/workspaces'),
        {method:'POST',data:accept?{token:data.get('invitation')}:{name:data.get('name')}});
      setQuery({workspace:organization.id,view:'members'});
      native.reload();
      form.reset();
    }catch(error){setError(humanError(error));}
    finally{setBusy(false);}
  }
  async function connect(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    const password=new FormData(form).get('password');
    setError('');
    setBusy(true);
    try {
      await request(api+'/browser',{method:'POST',data:{password}});
      await request(api+'/account',{method:'POST',data:{}});
      native.reload();
    }catch(error){setError(humanError(error));}
    finally{form.reset();setBusy(false);}
  }
  return <Page title="Firestore workspace" summary="Work with synthetic records in the isolated Firebase preview.">
    {native.loading?<p role="status">Loading workspace…</p>:!native.value?<form className="cs-core-panel cs-academic-form" onSubmit={event=>void connect(event)}>
      <h2>Confirm your Firebase identity</h2>
      {error&&<p role="alert">{error}</p>}
      <label>Firebase password<input name="password" type="password" autoComplete="current-password" required/></label>
      <div><button type="submit" className="cs-button" disabled={busy}>{busy?'Confirming…':'Open workspace'}</button></div>
    </form>:<>
      <div className="cs-core-panel cs-academic-form">
        <label>Firestore workspace<select value={selected?.id??''} onChange={event=>setQuery({workspace:event.target.value,view:section})}>
          {available.map(workspace=><option key={workspace.id} value={workspace.id}>{workspace.name} · {workspace.role}</option>)}
        </select></label>
        <nav className="cs-academic-controls" aria-label="Firestore workspace views">
          {sections.map(value=><button key={value} className="cs-button" type="button" aria-pressed={section===value}
            onClick={()=>setQuery({workspace:selected?.id??'',view:value})}>{titles[value]}</button>)}
        </nav>
      </div>
      {section==='members'&&<form className="cs-core-panel cs-academic-form" onSubmit={event=>void manageOrganization(event)}>
        <h2>Create organization</h2>
        {error&&<p role="alert">{error}</p>}
        <label>Organization name<input name="name" minLength={2} maxLength={70} required/></label>
        <div><button type="submit" className="cs-button" disabled={busy}>Create organization</button></div>
      </form>}
      {section==='members'&&<form className="cs-core-panel cs-academic-form" onSubmit={event=>void manageOrganization(event,true)}>
        <h2>Join organization</h2>
        <label>Invitation code<input name="invitation" minLength={64} maxLength={64} required/></label>
        <div><button type="submit" className="cs-button" disabled={busy}>Accept invitation</button></div>
      </form>}
      {selected?<WorkspaceContent key={selected.id+section} workspace={selected} section={section}/>:<p>No Firestore workspace is assigned to this account.</p>}
    </>}
  </Page>;
}
