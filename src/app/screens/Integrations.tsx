import { CodeXml, GitBranch, Plug, Terminal, User } from 'lucide-react';
import { GitHubIcon } from '../../components/GitHubIcon';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { activeWorkspace, demoScope, savePreference, useDemo } from '../demo/state';
import { Confirmation } from '../workspace/foundation';
import { CopyButton } from '../workspace/Evidence';
import { DemoTable } from './Organizations';

const tabs=[['github','GitHub'],['tools','CLI, hooks and VS Code'],['ci','CI/CD']] as const;
const tools=[
  {icon:Terminal,name:'CodeSentinel CLI',description:'Review scan outcomes in your terminal. The production CLI and its token lifecycle are planned.',command:'codesentinel scan --input sample.diff'},
  {icon:GitBranch,name:'Git hooks',description:'Preview running a scoped check before a commit. No hooks are installed by this interface.',command:'codesentinel scan --staged'},
  {icon:CodeXml,name:'VS Code',description:'Preview opening a browser-local report from your editor.',command:'CodeSentinel: Open Scan Report'},
];
export function Integrations() {
  const state=useDemo();
  return <IntegrationView key={JSON.stringify([demoScope(),state.workspace])}/>;
}

function IntegrationView() {
  const state=useDemo();
  const org=activeWorkspace(state);
  const [params,setParams]=useSearchParams();
  const tab=tabs.find(([value])=>value===params.get('tab'))?.[0]??'github';
  const [notice,setNotice]=useState('');
  const key=`integration:${org.id}:`;
  const [selected,setSelected]=useState(()=>typeof state.prefs[key+'repos']==='string'?String(state.prefs[key+'repos']).split(',').filter(path=>org.repos.includes(path)):org.repos);
  const [all,setAll]=useState(()=>state.prefs[key+'mode']!=='selected');
  const [disconnect,setDisconnect]=useState(false);
  const app=String(state.prefs[key+'app']??'Not installed');
  function save(name:string,value:boolean|string,text:string) {
    savePreference(key+name,value);setNotice(text);
  }
  const installed=app==='Installed preview'||app==='Verified preview';
  return <div className="cs-core-page"><div className="cs-core-heading"><div><h1>Integrations</h1>
    <p>Connect GitHub and local tools to {org.name}. These controls preview how access and configuration work.</p></div></div>
    <nav className="cs-subnav cs-org-nav" aria-label="Integrations sections">{tabs.map(([id,label])=><Link key={id} to={`?tab=${id}`} aria-current={tab===id?'page':undefined}
      onClick={event=>{if(!event.metaKey&&!event.ctrlKey){event.preventDefault();setParams({tab:id});setNotice('');}}}>{label}</Link>)}</nav>
    {tab==='github' && <>
      <div className="cs-integration-grid">
        <section className="cs-core-panel"><h2><User size={17} aria-hidden="true"/> Sign-in identity <span className="cs-core-tag">{state.signedIn?'Demo identity':'Sample access'}</span></h2>
          <p>Provider identity identifies the account. Repository access is managed separately through the GitHub App.</p>
          <Link className="cs-button" to="/app/settings?section=connections">Manage in Settings</Link></section>
        <section className="cs-core-panel"><h2><GitHubIcon size={17} aria-hidden="true"/> Repository access · GitHub App <span className="cs-core-tag">{app}</span></h2>
          <p>{state.signedIn?'Install and verify an illustrative connection to preview repository authorization.':'The sample uses bundled repositories. The installation preview stays in this browser.'}</p>
          {installed ? <div className="cs-report-export">
            {app==='Installed preview' ? <button className="cs-button cs-button-primary" type="button" onClick={()=>save('app','Verified preview','Verified locally. No GitHub request or webhook was sent.')}>Verify connection</button>
              : <button className="cs-button" type="button" onClick={()=>save('app','Reauthorization needed','Preview marked as expired.')}>Preview expiry</button>}
            <button className="cs-button" type="button" onClick={()=>setDisconnect(true)}>Disconnect preview</button></div>
          : <button className="cs-button cs-button-primary" type="button" onClick={()=>save('app',app==='Reauthorization needed'?'Verified preview':'Installed preview','Installation preview recorded. No GitHub account was contacted.')}>
            {app==='Reauthorization needed'?'Preview reauthorization':'Install GitHub App · Demo'}</button>}
        </section>
      </div>
      {installed && <div className="cs-integration-grid cs-integration-details">
        <section className="cs-core-panel"><h2>Repository authorization</h2><div className="cs-segment" role="group" aria-label="Scope of sample repository access">
          <button type="button" aria-pressed={all} onClick={()=>setAll(true)}>All sample repositories</button><button type="button" aria-pressed={!all} onClick={()=>setAll(false)}>Selected repositories</button></div>
          {!all&&org.repos.map(path=><label className="cs-pref-toggle" key={path}>{path}<input type="checkbox" checked={selected.includes(path)} onChange={event=>{
            const checked=event.currentTarget.checked;setSelected(current=>checked?[...current,path]:current.filter(value=>value!==path));
          }}/></label>)}<p>{org.repos.length} bundled repositories are available to the preview.</p>
          <button className="cs-button" type="button" onClick={()=>{savePreference(key+'mode',all?'all':'selected');save('repos',(all?org.repos:selected).join(','),'Repository scope saved for the integration preview.');}}>Save repository scope</button></section>
        <section className="cs-core-panel"><h2>Permissions</h2><p>Read metadata, sample contents and pull request context.</p>
          <p>Optional write controls describe what a connected app might request. GitHub writes stay unavailable in this preview.</p>
          <label className="cs-pref-toggle">Scan pull requests<input type="checkbox" role="switch" checked={Boolean(state.prefs[key+'checks'])} onChange={event=>save('checks',event.currentTarget.checked,'Local check preference saved.')}/></label>
          <label className="cs-pref-toggle">Advisory GitHub check<input type="checkbox" role="switch" checked={Boolean(state.prefs[key+'advisory'])} onChange={event=>save('advisory',event.currentTarget.checked,'Advisory check preference saved.')}/></label></section>
        <section className="cs-core-panel"><h2>GitHub organization</h2><p>Preview an organization connection for {org.name}.</p><button type="button" className="cs-button" onClick={()=>save('organization',!state.prefs[key+'organization'],'Organization connection preview updated.')}>
          {state.prefs[key+'organization']?'Remove organization preview':'Connect organization preview'}</button></section>
        <section className="cs-core-panel"><h2>Recent deliveries</h2><DemoTable label="Deliveries" heads={['Event','State']} rows={[[ 'Installation preview','Local · no webhook sent' ]]}/></section>
      </div>}
    </>}
    {tab==='tools' && <div className="cs-integration-list">{tools.map(({icon:Icon,name,description,command})=><section key={name} className="cs-core-panel">
      <h2><Icon size={17} aria-hidden="true"/> {name} <span className="cs-core-tag">Preview</span></h2><p>{description}</p>
      <div className="cs-integration-code"><code>{command}</code><CopyButton text={command} label={`Copy ${name} example`} iconOnly/></div>
      {name==='CodeSentinel CLI'&&<Link to="/app/new-scan" className="cs-button">Try the browser scanner</Link>}
    </section>)}</div>}
    {tab==='ci'&&<div className="cs-integration-list">{['GitHub Actions','GitLab CI','Other CI/CD'].map(name=><section className="cs-core-panel" key={name}>
      <h2><Plug size={17} aria-hidden="true"/> {name} <span className="cs-core-tag">Planned</span></h2><p>Production pipeline integration will report execution, outcome and coverage as separate results.</p>
      <pre className="cs-integration-code"><code># Preview configuration{'\n'}scan-mode: pull-request{'\n'}report: advisory</code></pre></section>)}</div>}
    {disconnect && <Confirmation title="Disconnect GitHub App preview" description="This removes the local connection preview. Published evidence and review decisions stay available."
      confirmLabel="Disconnect preview" onCancel={()=>setDisconnect(false)} onConfirm={()=>{save('app','Not installed','Demo connection removed.');setDisconnect(false);}}/>}
    <p className="cs-core-message" role="status">{notice}</p>
  </div>;
}
