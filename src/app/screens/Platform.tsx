import { Activity, Box, Building2, ChartNoAxesCombined, Cpu, Flag, Gauge, KeyRound, Lock, ScanSearch, ScrollText, Server, ShieldCheck, Siren, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { savePreference, useDemo } from '../demo/state';
import { Confirmation } from '../workspace/foundation';
import { DemoTable } from './Organizations';

const admin = [
  ['users','Users',Users],['workspaces','Workspaces',Building2],['jobs','Scanner jobs',ScanSearch],['sandboxes','Sandboxes',Box],
  ['usage','AI usage',Gauge],['health','Service health',Activity],['abuse','Abuse reports',Flag],['incidents','Incidents',Siren],['audit','Audit log',ScrollText],
] as const;
const owner = [
  ['administrators','Administrators',ShieldCheck],['permissions','Global permissions',KeyRound],['stats','Platform statistics',ChartNoAxesCombined],['providers','AI providers',Cpu],
  ['limits','Costs and limits',Gauge],['flags','Feature flags',Flag],['infrastructure','Scanner and sandbox infrastructure',Server],
  ['security','Security configuration',Lock],['accounts','Owner-managed accounts',UserPlus],['incidents','Incidents',Siren],['audit','Global audit log',ScrollText],
] as const;

const demoAccounts=[['Casey · demo','casey-demo','Demo engineering'],['Jordan · demo','jordan-demo','Demo review'],['Taylor · demo','taylor-demo','Demo engineering']];
const toggleRows: Record<string, readonly [string,string][]> = {
  providers:[['Default model','Allow Balanced in demo'],['Fast mode','Offer in model selection'],['Thorough mode','Offer in model selection']],
  flags:[['Autofix preview','Allow preview of reviewer approval'],['Studio checkpoints','Enable local checkpoint controls']],
  security:[['Require two-factor authentication','Production policy preview'],['Enforce audit retention','Platform policy preview']],
};

export function Platform({ console:kind }: {console:'admin'|'owner'}) {
  const [query]=useSearchParams();
  const state=useDemo();
  const enabled=query.get('preview')===kind;
  const links=kind==='admin'?admin:owner;
  const section=links.find(([key])=>key===query.get('section'))??links[0];
  const name=kind==='admin'?'Admin console':'Owner console';
  const [notice,setNotice]=useState('');
  const [search,setSearch]=useState('');
  const [suspending,setSuspending]=useState<{name:string;user:string}>();
  const [removeAdmin,setRemoveAdmin]=useState(false);
  const key=(value:string)=>`platform-demo:${kind}:${value}`;
  const audit=String(state.prefs[key('audit')]??'').split('\n').filter(Boolean);
  function change(id:string,value:boolean|string,label:string) {
    savePreference(key(id),value);
    savePreference(key('audit'),[`${new Date().toISOString()} · ${label}`,...audit].slice(0,50).join('\n'));
    setNotice(label+' · local preview');
  }
  if(!enabled)return <div className="cs-core-page"><div className="cs-core-panel">
    <h1>{name}</h1><p>The real platform console requires verified permissions. A separate demonstration uses synthetic records.</p>
    <Link className="cs-button" to={`?preview=${kind}`}>Open {kind} demonstration</Link></div></div>;
  const [id,title]=section;
  return <div className="cs-core-page cs-account-page cs-platform">
    <div className="cs-core-heading"><div><small>Platform · {kind} demonstration</small><h1>{name}</h1>
      <p>Operational preview using synthetic metadata. Customer source, finding evidence and conversations are outside the platform console.</p></div>
      <div className="cs-report-export"><Link className="cs-button" to="/console/admin?preview=admin">Admin</Link><Link className="cs-button" to="/console/owner?preview=owner">Owner</Link></div></div>
    <div className="cs-account-grid"><nav aria-label="Platform sections"><div>{links.map(([key,label,Icon])=><Link key={key} to={`?preview=${kind}&section=${key}`}
      aria-current={id===key?'page':undefined}><Icon size={15} aria-hidden="true"/>{label}</Link>)}</div></nav>
    <section className="cs-account-content"><h2>{title}</h2>
      {id==='users'&&<><p>Manage account status for the demo records.</p>
        <input className="cs-core-select" aria-label="Search demo users" value={search} onChange={event=>setSearch(event.currentTarget.value)} placeholder="Search by name or username"/>
        <DemoTable label="Demo users"  heads={['Name','Username','Workspaces','Status','Actions']} rows={demoAccounts.filter(account=>account.join(' ').toLowerCase().includes(search.trim().toLowerCase())).map(([name,user,org])=>{
        const status=String(state.prefs[key(user!)]??'Active');
        return [name,<code>@{user}</code>,org,status,<button className="cs-button" type="button" onClick={()=>status==='Active'?setSuspending({user:user!,name:name!}):change(user!,'Active',`Reactivated @${user}`)}>{status==='Active'?'Suspend':'Reactivate'}</button>];
      })}/></>}
      {id==='workspaces'&&<DemoTable label="Demo workspaces" heads={['Workspace','Members','Region','State']} rows={[
        ['Demo engineering',3,'Region A','Active'],['Demo review',2,'Region B','Active'],
      ]}/>}
      {id==='jobs'&&<DemoTable label="Demo scanner jobs" heads={['Job','Queue','Execution','Action']} rows={[
        ['demo-job-01','Scanner',String(state.prefs[key('job')]??'Failed'),<button className="cs-button" type="button" onClick={()=>change('job','Queued preview','Queued sample job retry')} disabled={state.prefs[key('job')]==='Queued preview'}>{state.prefs[key('job')]==='Queued preview'?'Queued':'Retry preview'}</button>],
      ]}/>}
      {id==='sandboxes'&&<DemoTable label="Demo sandboxes" heads={['Sandbox','Runtime','State','Action']} rows={[
        ['demo-environment-a','Node 20',state.prefs[key('stopped')]?'Stopped':'Running preview',
          <button className="cs-button" type="button" onClick={()=>change('stopped',true,'Stopped demo sandbox')} disabled={Boolean(state.prefs[key('stopped')])}>Stop</button>],
      ]}/>}
      {id==='health'&&<DemoTable label="Service health preview" heads={['Service','Synthetic state']} rows={[['Scanner queue','Operational'],['Studio scheduler','Operational'],['Identity service','Maintenance preview']]}/>}
      {(id==='usage'||id==='stats')&&<DemoTable label="Synthetic platform metrics" heads={['Measure','Illustrative total']} rows={[[ 'Demo accounts',3],['Sample workspaces',2],['Scanner job records',1]]}/>}
      {(id==='incidents'||id==='abuse')&&<DemoTable label={title} heads={['Record','State','Action']} rows={[[`Sample ${id==='incidents'?'incident':'moderation review'}`,state.prefs[key(id)]?'Closed':'Open',
        <button type="button" className="cs-button" onClick={()=>change(id,true,`Closed sample ${id} record`)} disabled={Boolean(state.prefs[key(id)])}>Resolve preview</button>]]}/>}
      {id==='administrators'&&<><p>Manage the role of a predefined demo account. The preview uses no production identities.</p>
        <div className="cs-core-panel cs-report-export"><span>Casey · demo</span>
          <button type="button" className="cs-button cs-button-primary" onClick={()=>change('casey-admin',true,'Granted a demo admin role')} disabled={Boolean(state.prefs[key('casey-admin')])}>Add administrator</button></div>
        <DemoTable label="Preview administrators" heads={['Username','Role','2FA','Action']} rows={[
          ['@ops-demo','Platform admin','Preview enabled','—'],
          ...(state.prefs[key('casey-admin')]?[['@casey-demo','Platform admin','Preview enabled',
            <button type="button" className="cs-button" onClick={()=>setRemoveAdmin(true)}>Remove</button>]]:[]),
        ]}/></>}
      {id==='permissions'&&<DemoTable label="Global permissions preview" heads={['Capability','Admin','Owner']} rows={[
        ['Manage account status','Yes','Yes'],['Manage administrators','No','Yes'],['Read customer source','No','No'],['Read private conversations','No','No'],
      ]}/>}
      {id==='providers'&&<div className="cs-core-panel">
        <h2>Provider configuration</h2><p>Choose a provider label and model preset for this simulation. API credentials are handled by the future service.</p>
        <label className="cs-pref-toggle">Provider<select className="cs-core-select" value={String(state.prefs[key('provider')]??'Anthropic demo')}
          onChange={event=>change('provider',event.currentTarget.value,'Changed provider preview')}><option>Anthropic demo</option><option>Other provider · planned</option></select></label>
        <label className="cs-pref-toggle">Default preset<select className="cs-core-select" value={String(state.prefs[key('preset')]??'Balanced')}
          onChange={event=>change('preset',event.currentTarget.value,'Changed default model preset')}><option>Fast</option><option>Balanced</option><option>Thorough</option></select></label>
      </div>}
      {toggleRows[id]&&<><p>Changes are recorded locally. Runtime configuration and credentials are managed by the future platform service.</p>
        {toggleRows[id].map(([label,sub])=><label key={label} className="cs-pref-toggle"><span><strong>{label}</strong><small>{sub}</small></span>
          <input type="checkbox" role="switch" checked={Boolean(state.prefs[key(label)])} onChange={event=>change(label,event.currentTarget.checked,`Updated ${label}`)}/></label>)}</>}
      {id==='limits'&&<label className="cs-pref-toggle">Demo requests per month<select className="cs-core-select" value={String(state.prefs[key('limit')]??'500')}
        onChange={event=>change('limit',event.currentTarget.value,'Updated demo request limit')}><option>100</option><option>500</option><option>1000</option></select></label>}
      {id==='infrastructure'&&<DemoTable label="Infrastructure preview" heads={['Resource','Illustrative capacity']} rows={[[ 'Scanner workers',2],['Sandbox workers',1],['Region','Demo region A']]}/>}
      {id==='accounts'&&<><p>Preview invitation-based account setup using the bundled sample identity.</p><Link className="cs-button" to="/auth/invite">Open invited account preview</Link></>}
      {id==='audit'&&<DemoTable label="Platform demo audit" heads={['Recorded action']} rows={audit.map(text=>[text])}/>}
      {suspending && <Confirmation title={`Suspend @${suspending.user}?`} description="The synthetic record will be marked suspended in this demonstration."
        confirmLabel="Suspend demo account" onCancel={()=>setSuspending(undefined)} onConfirm={()=>{change(suspending.user,'Suspended',`Suspended @${suspending.user}`);setSuspending(undefined);}}/>}
      {removeAdmin && <Confirmation title="Remove administrator?" description="This removes the administrator role from the synthetic demonstration record."
        confirmLabel="Remove demo administrator" onCancel={()=>setRemoveAdmin(false)} onConfirm={()=>{change('casey-admin',false,'Revoked a demo admin role');setRemoveAdmin(false);}}/>}
      <p className="cs-core-message" role="status">{notice}</p>
    </section></div>
  </div>;
}
