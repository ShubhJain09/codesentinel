import { Box, Building2, CircleCheck, Link2, Plus, Users } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { REPOSITORIES } from '../../data/fixtures';
import { activeWorkspace, createOrganization, demoScope, reviseOrganization, savePreference, selectWorkspace, useDemo, type DemoOrg, type DemoRole } from '../demo/state';
import { environmentLabels, stopWorkspaceEnvironment, workspaceEnvironments } from '../demo/environment';
import { Confirmation } from '../workspace/foundation';
import { repoHref, scanHref, useFixtureWorkspace } from '../workspace/fixture';
import { pendingReview, reportLabel, Time } from '../workspace/ui';

const roles: DemoRole[]=['Member','Security reviewer','Admin','Owner'];
const sections=[['','Overview'],['members','People'],['teams','Teams'],['access','Repository access'],['policies','Policies'],['environments','Environments'],['usage','Usage'],['audit','Audit log'],['settings','Settings']] as const;
const orgHref=(section:string)=>section?`/app/org/${section}`:'/app/org';
const slug=(value:string)=>value.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const policyRows=[
  ['auto-scan','Pull requests are scanned automatically'],['critical-review','Critical findings need a security reviewer decision'],
  ['autofix-review','Autofix needs security reviewer approval'],['source-context','Detective may use selected source context'],
  ['require-2fa','Require two-factor authentication for members'],
] as const;

export function DemoTable({ label, heads, rows, keys }: {label:string;heads:readonly string[];rows:readonly (readonly ReactNode[])[];keys?:readonly string[]}) {
  return <div className="cs-source-frame cs-demo-table" role="region" tabIndex={0} aria-label={label}>
    <table><thead><tr>{heads.map((head,index)=><th key={index} scope="col">{head}</th>)}</tr></thead>
    <tbody>{rows.map((row,index)=><tr key={keys?.[index]??index}>{row.map((cell,col)=><td key={col}>{cell}</td>)}</tr>)}</tbody></table>
    {!rows.length&&<p className="cs-core-message">No records in this view.</p>}
  </div>;
}

export function Organizations() {
  const state=useDemo();
  const navigate=useNavigate();
  const [name,setName]=useState('');
  const [code,setCode]=useState('');
  const [status,setStatus]=useState('');
  const enter=(id:string)=>{selectWorkspace(id);navigate('/app/org');};
  return <div className="cs-core-page cs-account-page">
    <div className="cs-core-heading"><div><h1>Organizations</h1><p>Organizations have their own repositories, people, policies and environments. Switch into a browser-local demo workspace to explore its records.</p></div></div>
    <div className="cs-org-grid cs-org-directory">
      <ul className="cs-core-rows" aria-label="Available organizations">{state.orgs.map(org=><li key={org.id} className="cs-core-row">
        <span className="cs-account-avatar" aria-hidden="true">{org.name[0]}</span><div><div className="cs-core-row-title">{org.name}
          {state.workspace===org.id&&<span className="cs-core-tag">Current</span>}</div><p>{org.members.length} members · {org.repos.length} sample repositories</p></div>
        <button type="button" className="cs-button" onClick={()=>enter(org.id)}>{state.workspace===org.id?'Open':'Switch'}</button>
      </li>)}</ul>
      <aside className="cs-org-aside">
        <form className="cs-core-panel cs-account-form" onSubmit={event=>{
          event.preventDefault();const id=slug(name);
          if(!id||!createOrganization(name.trim(),id)){setStatus('Choose an unused organization name.');return;} navigate('/app/org');
        }}><h2>Create an organization</h2><p>You become the owner of this local organization. Add repositories and people afterwards.</p>
          <label>Name<input value={name} onChange={event=>setName(event.currentTarget.value)} required maxLength={50}/></label>
          <small>codesentinel.dev/{slug(name)||'your-organization'}</small><div><button className="cs-button cs-button-primary" type="submit">Create organization</button></div></form>
        <form className="cs-core-panel cs-account-form" onSubmit={event=>{
          event.preventDefault();
          if(code.trim().toUpperCase()==='NORTH-2Q9D') {
            if(!state.orgs.some(org=>org.id==='northstar'))createOrganization('Northstar Docs','northstar',[], 'Member');
            enter('northstar');
          } else setStatus('That invitation is unavailable. Use NORTH-2Q9D for the sample.');
        }}><h2>Join with an invitation</h2><p>Preview joining with the sample code NORTH-2Q9D.</p>
          <label>Invitation code<input value={code} onChange={event=>setCode(event.currentTarget.value)} placeholder="XXXX-XXXX" maxLength={12} required/></label><div><button type="submit" className="cs-button">Join</button></div></form>
        {status&&<p role="alert">{status}</p>}
      </aside>
    </div>
  </div>;
}

export function Organization({ initialSection }: {initialSection?:string}) {
  const {section}=useParams();
  const state=useDemo();
  const org=activeWorkspace(state);
  const active=sections.find(([value])=>value===(section??initialSection??''))?.[0]??'';
  return <div className="cs-core-page cs-account-page cs-org-page">
    <header className="cs-account-head"><span className="cs-account-avatar" aria-hidden="true">{org.name[0]}</span>
      <div><h1>{org.name}</h1><p><code>/{org.id}</code> · {org.members.length} members · {org.teams.length} teams · {org.repos.length} repositories</p></div>
      <Link className="cs-button" to="/app/orgs">All organizations</Link></header>
    <nav className="cs-subnav cs-org-nav" aria-label="Organization sections">{sections.map(([key,label])=><Link key={key} to={orgHref(key)} aria-current={active===key?'page':undefined}>{label}</Link>)}</nav>
    <OrganizationSection key={org.id+'-'+active} org={org} section={active}/>
  </div>;
}

function OrganizationSection({org,section}:{org:DemoOrg;section:string}) {
  const {repositories,reports,findings}=useFixtureWorkspace();
  const {prefs,signedIn}=useDemo();
  const [search,setSearch]=useState('');
  const [text,setText]=useState('');
  const [team,setTeam]=useState('');
  const [role,setRole]=useState<DemoRole>('Member');
  const [roleFilter,setRoleFilter]=useState('');
  const [notice,setNotice]=useState('');
  const [description,setDescription]=useState(org.description);
  const [person,setPerson]=useState<{id:string;label:string;action:'remove'|'revoke'}>();
  const peopleRef=useRef<HTMLDivElement>(null);
  const environments=String(prefs[org.id+':environments']??(org.id==='sample'?'Standard|Acme template':'Standard')).split('|').filter(Boolean);
  const entry=(label:string)=>org.id+':'+label;
  const save=(label:string,value:boolean|string,description:string)=>{
    savePreference(entry(label),value);reviseOrganization(org.id,description,data=>data);setNotice('Saved in this browser.');
  };
  if(section==='') return <div className="cs-org-grid">
    <div><section><h2>Security posture by repository</h2><p>Latest scan per repository. Outcomes, coverage and review are reported separately.</p>
      <DemoTable label="Security posture" heads={['Repository','Outcome','Coverage','Awaiting decision']} rows={repositories.map(repo=>[
        <Link to={repoHref(repo.name)}>{repo.name}</Link>,repo.latest?reportLabel(repo.latest):'Not scanned',
        repo.latest?`${repo.latest.coverage.filesScanned} of ${repo.latest.coverage.filesChanged} files`:'—',
        repo.pulls.flatMap(pr=>pr.latest?.findings??[]).filter(f=>pendingReview(f.review.status)).length,
      ])}/></section>
      <section><h2>Recent organization activity</h2><ul className="cs-core-rows">{reports.slice(0,5).map(report=><li className="cs-change-row" key={report.scan.id}>
        <Link to={scanHref(report.scan.id)}>{report.scan.id}</Link><span>{reportLabel(report)} · {report.pr.repo} #{report.pr.number}</span><small><Time iso={report.scan.startedAt}/></small></li>)}</ul>
        <Link to={orgHref('audit')}>Audit log →</Link></section></div>
    <aside className="cs-org-aside"><section><h2>About</h2><p>{org.description}</p></section><section><h2>Policies in effect</h2>
      <ul className="cs-org-policies">{policyRows.filter(([id])=>prefs[entry(id)]!==false).map(([id,label])=><li key={id}><CircleCheck size={14} aria-hidden="true"/>{label}</li>)}</ul>
      <Link to={orgHref('policies')}>Review policies →</Link></section><section><h2>GitHub organization</h2><p>Repository access is a separate preview.</p><Link to="/app/integrations">Manage connection →</Link></section></aside>
  </div>;
  if(section==='members') {
    const rows=org.members.filter(m=>m.name.toLowerCase().includes(search.trim().toLowerCase())&&(!roleFilter||m.role===roleFilter));
    return <div className="cs-org-section" ref={peopleRef} tabIndex={-1}>
      <h2>People</h2><p>Manage role and team assignments for this local organization preview.</p>
      <div className="cs-core-toolbar"><input className="cs-core-select" aria-label="Search members" placeholder="Search members" value={search} onChange={e=>setSearch(e.currentTarget.value)}/>
        <select className="cs-core-select" value={roleFilter} aria-label="Filter role" onChange={e=>setRoleFilter(e.currentTarget.value)}><option value="">All roles</option>{roles.map(r=><option key={r}>{r}</option>)}</select></div>
      <DemoTable label="Members" heads={['Member','Role','Team','Action']} keys={rows.map(member=>member.id)} rows={rows.map(member=>[
        member.name,<select aria-label={`Role for ${member.name}`} className="cs-core-select" value={member.role} onChange={event=>{
          const value=event.currentTarget.value as DemoRole;
          if(member.role==='Owner'&&value!=='Owner'&&org.members.filter(m=>m.role==='Owner').length===1){setNotice('Keep at least one organization owner.');return;}
          reviseOrganization(org.id,`Changed role for ${member.name}`,data=>({...data,members:data.members.map(m=>m.id===member.id?{...m,role:value}:m)}));setNotice('Role updated in the preview.');
        }}>{roles.map(r=><option key={r}>{r}</option>)}</select>,
        org.teams.length>0?<select aria-label={`Team for ${member.name}`} className="cs-core-select" value={member.team} onChange={event=>{
          const value=event.currentTarget.value;
          reviseOrganization(org.id,`Updated team for ${member.name}`,data=>({...data,members:data.members.map(item=>item.id===member.id?{...item,team:value}:item)}));
          setNotice('Team updated in the preview.');
        }}><option value="">No team</option>{org.teams.map(value=><option key={value}>{value}</option>)}</select>:member.team||'—',
        <button type="button" className="cs-button" disabled={member.id==='local'||(member.role==='Owner'&&org.members.filter(m=>m.role==='Owner').length===1)}
          onClick={()=>setPerson({id:member.id,label:member.name,action:'remove'})}>Remove</button>,
      ])}/>
      <form className="cs-core-panel cs-account-form" onSubmit={event=>{
        event.preventDefault();if(!text.trim())return;
        const label=text.trim();setText('');
        reviseOrganization(org.id,'Created a local invitation',data=>({...data,invites:[...data.invites,{id:crypto.randomUUID(),label,role,team,status:'pending'}]}));
        setNotice('Invitation recorded for this demo. No email was sent.');
      }}><h2>Invite a member</h2><label>Sample display name<input placeholder="Demo reviewer" required maxLength={45} value={text} onChange={event=>setText(event.currentTarget.value)}/></label>
        <label>Role<select value={role} onChange={e=>setRole(e.currentTarget.value as DemoRole)}>{roles.map(r=><option key={r}>{r}</option>)}</select></label>
        <label>Team<select value={team} onChange={e=>setTeam(e.currentTarget.value)}><option value="">No team</option>{org.teams.map(t=><option key={t}>{t}</option>)}</select></label>
        <div><button className="cs-button cs-button-primary" type="submit">Create demo invitation</button></div></form>
      <h2>Pending invitations</h2><DemoTable label="Pending invitations" heads={['Name','Role','Team','Status','Actions']} rows={org.invites.map(invite=>[
        invite.label,invite.role,invite.team||'—',invite.status,invite.status==='pending'?<div className="cs-report-export">
          <button className="cs-button" type="button" onClick={()=>reviseOrganization(org.id,'Accepted a local invitation',data=>({...data,
            members:[...data.members,{id:invite.id,name:invite.label,role:invite.role,team:invite.team}],invites:data.invites.filter(i=>i.id!==invite.id),
          }))}>Simulate acceptance</button>
          <button type="button" className="cs-button" onClick={()=>{reviseOrganization(org.id,'Previewed resending an invitation',data=>data);setNotice('Resend preview recorded. No message was sent.');}}>Resend preview</button>
          <button type="button" className="cs-button" onClick={()=>setPerson({id:invite.id,label:invite.label,action:'revoke'})}>Revoke</button></div>:'—',
      ])}/><p role="status">{notice}</p>
      {person && <Confirmation title={person.action==='remove'?'Remove member?':'Revoke invitation?'}
        description={`${person.label} will be affected in this local workspace preview.`}
        confirmLabel={person.action==='remove'?'Remove member':'Revoke invitation'} returnFocus={peopleRef} onCancel={()=>setPerson(undefined)} onConfirm={()=>{
          if(person.action==='remove') reviseOrganization(org.id,`Removed ${person.label}`,data=>({...data,members:data.members.filter(member=>member.id!==person.id)}));
          else reviseOrganization(org.id,`Revoked invitation for ${person.label}`,data=>({...data,invites:data.invites.map(invite=>invite.id===person.id?{...invite,status:'revoked'}:invite)}));
          setNotice(person.action==='remove'?'Local member removed.':'Local invitation revoked.');
          setPerson(undefined);
        }}/>}
      <h2>Roles</h2><p>Owner manages the organization, Admin manages people, Security reviewer records review decisions, and Member uses the workspace. These labels describe the preview.</p>
    </div>;
  }
  if(section==='teams') return <div className="cs-org-section"><h2>Teams</h2><DemoTable label="Teams" heads={['Team','Members']} rows={org.teams.map(t=>[t,org.members.filter(m=>m.team===t).map(m=>m.name).join(', ')||'None'])}/>
    <form className="cs-account-form cs-core-panel" onSubmit={event=>{
      event.preventDefault();const name=text.trim();
      if(!name||org.teams.includes(name)){setNotice('Choose an unused team name.');return;}
      reviseOrganization(org.id,`Created team ${name}`,data=>({...data,teams:[...data.teams,name]}));setText('');setNotice('Team created.');
    }}><label>Team name<input required value={text} maxLength={36} onChange={event=>setText(event.currentTarget.value)}/></label>
      <div><button type="submit" className="cs-button"><Plus size={14} aria-hidden="true"/>Create team</button></div></form><p role="status">{notice}</p></div>;
  if(section==='access' && signedIn) return <div className="cs-org-section"><h2>Repository access</h2>
    <p>Once repositories are connected, their teams and permissions appear here.</p><Link className="cs-button" to="/app/integrations">Manage GitHub access</Link></div>;
  if(section==='access') return <div className="cs-org-section"><h2>Repository access</h2><p>Choose bundled repositories in this workspace. The preview changes which records appear throughout the application.</p>
    <DemoTable label="Repository scope" heads={['Repository','In this workspace','Team grant preview']} rows={REPOSITORIES.map(repo=>[
      repo.name,<label><input type="checkbox" checked={org.repos.includes(repo.name)} onChange={event=>{
        const checked=event.currentTarget.checked;
        reviseOrganization(org.id,`${checked?'Added':'Removed'} sample repository ${repo.name}`,data=>({...data,repos:checked?[...data.repos,repo.name]:data.repos.filter(value=>value!==repo.name)}));
      }}/> {org.repos.includes(repo.name)?'Included':'Excluded'}</label>,'Local sample',
    ])}/><p>Team membership and repository grants are independent production concepts. Current controls modify only sample visibility.</p></div>;
  if(section==='policies') return <div className="cs-org-section"><h2>Security and AI policies</h2><p>Changes are recorded in the demo audit log.</p>
    {policyRows.map(([id,label])=><label className="cs-pref-toggle" key={id}>{label}
      <input type="checkbox" role="switch" checked={prefs[entry(id)]!==false} onChange={event=>save(id,event.currentTarget.checked,`Updated policy: ${label}`)}/></label>)}
    <p>GitHub writes require a person. Production policy enforcement belongs to the workspace service.</p><p role="status">{notice}</p></div>;
  if(section==='environments') return <div className="cs-org-section"><h2>Development environments</h2><p>Set the sample runtime template for this organization.</p>
    <form className="cs-core-panel cs-account-form" onSubmit={event=>{event.preventDefault();save('template',text||'Node 20', 'Updated default environment template');}}>
      <h2><Box size={15} aria-hidden="true"/> Environment template</h2><label>Default runtime<select value={text||String(prefs[entry('template')]??'Node 20')} onChange={event=>setText(event.currentTarget.value)}><option>Node 20</option><option>TypeScript</option><option>Python 3.12</option></select></label>
      <div><button type="submit" className="cs-button cs-button-primary">Save template</button></div></form>
    <h2>Environment templates</h2><DemoTable label="Environment templates" heads={['Template','Action']} rows={environments.map(template=>[
      template, <div className="cs-core-toolbar"><Link className="cs-button" to={`/app/studio?${new URLSearchParams({template})}`}>Open in Studio</Link><button type="button" className="cs-button" disabled={template==='Standard'} onClick={()=>save('environments',
        environments.filter(item=>item!==template).join('|'),`Removed template ${template}`)}>Remove template</button></div>,
    ])}/>
    <form className="cs-account-form cs-core-panel" onSubmit={event=>{
      event.preventDefault();const template=team.trim().replaceAll('|','');
      if(!template||environments.includes(template)){setNotice('Choose an unused template name.');return;}
      save('environments',[...environments,template].join('|'),`Created template ${template}`);setTeam('');
    }}><label>Template name<input value={team} onChange={event=>setTeam(event.currentTarget.value)} maxLength={40} required /></label>
      <div><button type="submit" className="cs-button">Create template</button></div></form>
    <h2>Studio sessions</h2><DemoTable label="Demo Studio sessions" heads={['Repository and branch','Environment','Action']}
      rows={workspaceEnvironments(demoScope(),org.id).map(session=>[
        <span><strong>{session.repo}</strong> · <code>{session.branch}</code></span>,
        <span>{session.runtime} · {environmentLabels[session.phase]}</span>,
        <button type="button" className="cs-button" disabled={['stopped','failed','cancelled'].includes(session.phase)} onClick={()=>{
          stopWorkspaceEnvironment(session.id);reviseOrganization(org.id,'Stopped a local Studio environment',data=>data);setNotice('Local Studio environment stopped.');
        }}>Stop session</button>,
      ])}/><Link className="cs-button" to="/app/studio">Open Studio</Link><p role="status">{notice}</p></div>;
  if(section==='usage') return <div className="cs-org-section"><h2>Usage</h2><DemoTable label="Organization usage" heads={['Measure','Recorded locally']} rows={[[ 'Scans',reports.length],['Findings',findings.length],['Members',org.members.length],['Teams',org.teams.length]]}/></div>;
  if(section==='audit') return <div className="cs-org-section"><h2>Audit log</h2><p>Browser-local organization activity. Events contain metadata and user actions.</p>
    <input className="cs-core-select" aria-label="Search audit history" value={search} onChange={e=>setSearch(e.currentTarget.value)} placeholder="Search activity"/>
    <DemoTable label="Organization audit history" heads={['When','Action']} rows={org.audit.filter(event=>event.text.toLowerCase().includes(search.toLowerCase())).map(event=>[<Time iso={event.at}/>,event.text])}/></div>;
  return <div className="cs-org-section"><h2>Organization settings</h2><form className="cs-core-panel cs-account-form" onSubmit={event=>{
    event.preventDefault();reviseOrganization(org.id,'Updated organization branding',data=>({...data,description}));setNotice('Organization profile saved.');
  }}><h2>Profile and branding</h2><label>Description<textarea maxLength={220} value={description} onChange={e=>setDescription(e.currentTarget.value)}/></label>
    <div><button type="submit" className="cs-button cs-button-primary">Save organization</button></div></form>
    <div className="cs-core-panel"><h2><Link2 size={15} aria-hidden="true"/> GitHub organization</h2><Link to="/app/integrations">Manage connection preview →</Link></div>
    <div className="cs-core-panel"><h2><Users size={15} aria-hidden="true"/> Ownership</h2><p>Manage role assignments under People. At least one owner must remain.</p><Link to={orgHref('members')}>Manage people →</Link></div>
    <div className="cs-core-panel"><h2><Building2 size={15} aria-hidden="true"/> Organization lifecycle</h2><p>Production organization deletion requires secure reauthentication.</p><Link to="/auth/reauth">Preview reauthentication</Link></div>
    <p role="status">{notice}</p></div>;
}
