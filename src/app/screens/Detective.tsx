import { ArrowRight, ArrowUp, ArrowUpRight, BookOpen, ChevronDown, ChevronUp, FileCode, FolderGit2, Paperclip, Plus, Search, Shield, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Character, CharacterAvatar } from '../character/Character';
import { activityLabels, type Activity } from '../character/activity';
import { activeWorkspace, demoScope, useDemo } from '../demo/state';
import type { ProposedEdit } from '../demo/workingCopy';
import { Syntax } from '../workspace/Evidence';
import { findingHref, useFixtureWorkspace } from '../workspace/fixture';
import { Ledger } from '../workspace/foundation';
import './tools-v21.css';

const modes=['Ask','Investigate','Build','Autofix'] as const;
type Mode=(typeof modes)[number];
type Message={ id:number; prompt:string; mode:Mode; model:string; finding:string; scan:string; path:string; reply:string; proposal?:ProposedEdit; review?:'requested'|'approved'; actor?:string };
type Conversation={ id:string; title:string; messages:Message[] };
function readConversations(key:string): Conversation[] | undefined {
  try {const value=JSON.parse(localStorage.getItem(key)??'null');return Array.isArray(value)?value:undefined;} catch {return undefined;}
}

export function Detective() {
  const state=useDemo();
  return <DetectiveView key={JSON.stringify([demoScope(),state.workspace])}/>;
}

function DetectiveView() {
  const workspace=useFixtureWorkspace();
  const state=useDemo();
  const org=activeWorkspace(state);
  const [query,setQuery]=useSearchParams();
  const location=useLocation();
  const scan=query.get('scan')??'';
  const initialFinding=query.get('finding')??'';
  const fallback=workspace.findings.find(f=>f.rule.id==='CS-003')??workspace.findings[0];
  const initial=workspace.getFinding(scan,initialFinding) ?? (fallback&&workspace.getFinding(fallback.scanId,fallback.fingerprint));
  const [selected,setSelected]=useState(initial?`${initial.finding.scanId}:${initial.finding.fingerprint}`:'');
  const candidate=query.get('repo')??location.state?.repo??initial?.finding.repo;
  const [repo,setRepo]=useState(workspace.repositories.find(item=>item.name===candidate)?.name??workspace.repositories[0]?.name??'');
  const fixture=workspace.repositories.find(item=>item.name===repo);
  const [path,setPath]=useState(query.get('file')??'');
  const [mode,setMode]=useState<Mode>(initialFinding?'Investigate':modes.find(item=>item===state.prefs['detective-mode'])??'Ask');
  const [model,setModel]=useState(String(state.prefs['detective-model']??'Balanced'));
  const [prompt,setPrompt]=useState(typeof location.state?.prompt==='string'?location.state.prompt:query.get('q')??'');
  const [filter,setFilter]=useState('');
  const [attachments,setAttachments]=useState(false);
  const [busy,setBusy]=useState(false);
  const [hideCharacter,setHideCharacter]=useState(false);
  const [reaction,setReaction]=useState<Activity>(()=>location.state?.verificationOutcome==='passed'?'verified':
    location.state?.verificationOutcome==='failed'?'concern':location.state?.fromOverview?'attention':'idle');
  const [composerFocused,setComposerFocused]=useState(false);
  const [runningCue,setRunningCue]=useState<Activity>('reading');
  const [notice,setNotice]=useState('');
  const timer=useRef<number | undefined>(undefined);
  const panel=useRef<HTMLDivElement>(null);
  const key=state.signedIn?`codesentinel.demo.detective.${demoScope()}.${org.id}`:`codesentinel.demo.detective.${org.id}`;
  const [conversations,setConversations]=useState<Conversation[]>(()=>{
    const stored=readConversations(key);
    if(stored) return stored;
    if(!initial) return [];
    const f=initial.finding;
    const example='Is this finding a real risk?';
    return [{id:'demo-investigation',title:`${f.rule.name} · ${f.rule.id}`,messages:[
      {id:0,prompt:example,mode:'Investigate',model:'Balanced',finding:f.fingerprint,scan:f.scanId,path:f.path,
        reply:`${f.rule.why} ${f.rule.impact} Review the match in context before recording a decision.`},
    ]}];
  });
  const [active,setActive]=useState(query.get('cid')??(initialFinding||prompt?'new':conversations[0]?.id??'new'));

  const [branch,setBranch]=useState(query.get('branch')??'');
  const verification=typeof location.state?.verification==='string'?location.state.verification:'';
  const branches=[...new Set(fixture?.pulls.flatMap(pr=>[pr.branch,pr.base])??[])];
  const [selectedScan='', selectedFp='']=selected.split(':');
  const entry=workspace.getFinding(selectedScan,selectedFp);
  const repoBranch=branches.includes(branch)?branch:branches[0]??'main';
  const messages=conversations.find(conversation=>conversation.id===active)?.messages??[];
  const evidence=entry?.finding.repo===repo&&entry?.report.pr.branch===repoBranch?entry.finding:undefined;
  const target=evidence&&findingHref(evidence.scanId,evidence.fingerprint);
  const latest=messages.at(-1);
  const awaiting=Boolean(latest?.proposal&&latest.review!=='approved');
  const cue=busy?runningCue:reaction==='verified'||reaction==='concern'?reaction:awaiting?'approval':reaction!=='idle'?reaction:composerFocused?'attention':'idle';
  useEffect(()=>{
    if (reaction==='idle') return;
    const timeout=window.setTimeout(()=>setReaction('idle'),2350);
    return ()=>window.clearTimeout(timeout);
  },[reaction]);

  useEffect(()=>{
    if(state.prefs['retain-conversations']===false) {try {localStorage.removeItem(key);}catch{/* Storage may be unavailable. */} return;}
    try {localStorage.setItem(key,JSON.stringify(conversations));}catch{ /* Session copy remains available. */ }
  },[conversations,key,state.prefs]);
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  useEffect(()=>{panel.current?.scrollTo(0,panel.current.scrollHeight);},[messages.length,busy]);
  function openConversation(id:string) {
    window.clearTimeout(timer.current);
    setBusy(false);
    setReaction(busy?'interrupted':'idle');
    setActive(id);
    setNotice('');
    setQuery(old=>{const params=new URLSearchParams(old); if(id==='new')params.delete('cid');else params.set('cid',id);return params;},{replace:true});
  }

  function reviewProposal(id:number, review:NonNullable<Message['review']>) {
    setConversations(items=>items.map(conversation=>conversation.id!==active?conversation:{
      ...conversation,messages:conversation.messages.map(message=>message.id===id?{...message,review}:message),
    }));
  }

  function send(text: string) {
    const cleaned=text.trim().slice(0,1500);
    if(!cleaned||busy) return;
    if(!fixture){setNotice('Choose a sample repository before sending a prompt.');return;}
    const context=entry&&entry.finding.repo===repo&&entry.report.pr.branch===repoBranch?entry:undefined;
    const rule=context?.finding.rule;
    const proposal = context && (mode==='Build'||mode==='Autofix') ? {
      repo, branch:repoBranch, path:context.file.path, before:rule!.safer.before, after:rule!.safer.after,
      finding:context.finding.fingerprint, scan:context.finding.scanId,
    } : undefined;
    const reply = rule
      ? `${rule.why} ${rule.remediation}`
      : `This demo is scoped to ${repo}. Attach a scanner finding to review the matched line, rule and suggested correction. You can open Studio to browse the sample working copy.`;
    const id=active==='new'?crypto.randomUUID():active;
    const message:Message={id:Date.now(),actor:state.profile.name,prompt:cleaned,mode,model,reply,finding:context?.finding.fingerprint??'',
      scan:context?.finding.scanId??'',path:path||context?.file.path||'',...(proposal?{proposal}:{})};
    setPrompt('');
    setNotice('');
    setBusy(true);
    setReaction('idle');
    setRunningCue(proposal?'preparing':context?'investigating':path?'reading':'considering');
    timer.current=window.setTimeout(()=>{
      setConversations(old=>{
        const found=old.find(c=>c.id===id);
        return [{id,title:found?.title??cleaned.slice(0,66),messages:[...found?.messages??[],message]},...old.filter(c=>c.id!==id)].slice(0,30);
      });
      setActive(id);setBusy(false);
      if (!proposal) setReaction(context && mode==='Investigate'?'risk':'explaining');
      setQuery(old=>{const next=new URLSearchParams(old);next.set('cid',id);return next;},{replace:true});
    },680);
  }

  return <div className="cs-detective">
    <aside className="cs-detective-history" aria-label="Conversation history">
      <button type="button" className="cs-button" onClick={()=>openConversation('new')}><Plus size={15} aria-hidden="true"/>New conversation</button>
      <label><Search size={14} aria-hidden="true"/><span className="visually-hidden">Search conversations</span><input value={filter} onChange={event=>setFilter(event.currentTarget.value)} placeholder="Search conversations"/></label>
      {conversations.filter(c=>c.title.toLowerCase().includes(filter.toLowerCase())).map(c=><button className="cs-thread" key={c.id} type="button" aria-current={active===c.id?'true':undefined} onClick={()=>openConversation(c.id)}>
        <strong>{c.title}</strong><small>{c.messages.at(-1)?.mode} · {c.messages.length} exchanges</small></button>)}
      <p>Conversations stay within this browser demo.</p>
    </aside>
    <div className="cs-chat">
      <header><h1>{conversations.find(c=>c.id===active)?.title??'Code Detective'}</h1><span><FolderGit2 size={14} aria-hidden="true"/><code>{repo || 'No repository'} · {repoBranch}</code></span></header>
      <div className="cs-chat-scroll" ref={panel} aria-label="Conversation">
        {!messages.length && <section className="cs-chat-empty"><CharacterAvatar /><h2>What should we look into?</h2>
          <p>{workspace.repositories.length?'Ask about your sample repository or attach a finding. Responses are simulated.':'Connect a repository to give Detective context for your first investigation.'}</p>
          {!workspace.repositories.length && <Link className="cs-button" to="/app/integrations">Repository access</Link>}
          {workspace.repositories.length>0 && [['Investigate this finding',Shield],['Explain what the scanner checked',BookOpen],['Suggest a correction to review',FileCode]].map(([label,Icon])=>{
            const Text=label as string; const Glyph=Icon as typeof Shield;
            return <button key={Text} type="button" className="cs-button" onClick={()=>setPrompt(Text)}><Glyph size={15} aria-hidden="true"/>{Text}</button>;
          })}</section>}
        {verification&&<section className="cs-chat-proposal"><h2>Studio verification</h2><p>{verification}</p><p>Local working-copy result. The original finding keeps its own evidence and decision.</p></section>}
        {messages.map(message=><div className="cs-chat-exchange" key={message.id}>
          <div className="cs-user-message">{message.actor && <small>{message.actor}</small>}{message.prompt}{message.path&&<small>{message.path}</small>}</div>
          <div className="cs-ai-message"><CharacterAvatar /><div>
            <p><strong>Code Detective</strong> <span>{message.mode} · {message.model} · simulated response</span></p>
            <details><summary>Tool activity</summary><p>Read sample rule and selected evidence in the browser.</p></details>
            <div className="cs-analysis-label">AI analysis · simulated</div><p>{message.reply}</p>
            {message.finding && <Link className="cs-evidence-ref" to={findingHref(message.scan,message.finding)}>{message.path || 'Scanner finding'} →</Link>}
            {message.proposal && <section className="cs-chat-proposal">
              <h2>Proposed correction</h2><p>Review the sample diff before preparing a working-copy change.</p>
              <pre><code><span>− <Syntax text={message.proposal.before}/></span><span>+ <Syntax text={message.proposal.after}/></span></code></pre>
              {message.review!=='approved' ? (message.mode==='Autofix'&&message.review!=='requested'
                ? <button type="button" className="cs-button" onClick={()=>reviewProposal(message.id,'requested')}>Request review</button>
                : <button className="cs-button" type="button" onClick={()=>reviewProposal(message.id,'approved')}>
                  {message.mode==='Autofix'?'Simulate reviewer approval':'Approve proposal'}</button>)
                : <Link className="cs-button" to={`/app/studio?${new URLSearchParams({repo:message.proposal.repo,branch:message.proposal.branch,file:message.proposal.path,scan:message.scan,finding:message.finding})}`}
                    state={{proposal:message.proposal,conversation:active}}>Review in Studio <ArrowRight size={14} aria-hidden="true"/></Link>}
              {message.review==='requested'&&<p role="status">Awaiting simulated security reviewer approval.</p>}
              {message.review==='approved' && <p role="status">Preview approved. Studio will ask before changing its local buffer.</p>}
            </section>}
          </div></div>
        </div>)}
        {busy&&<p className="cs-chat-working" role="status">Reading sample context…</p>}
      </div>
      <form className="cs-chat-composer" onSubmit={event=>{event.preventDefault();send(prompt);}}>
        <textarea placeholder="Ask about the code…" aria-label="Ask Code Detective" value={prompt} onChange={event=>setPrompt(event.currentTarget.value)} maxLength={1500} onFocus={()=>setComposerFocused(true)} onBlur={()=>setComposerFocused(false)}/>
        {attachments&&<div className="cs-chat-attachments">
          <label>Finding<select value={selected} onChange={event=>{
            const value=event.currentTarget.value;setSelected(value);
            const [sid,fp]=value.split(':');const finding=workspace.getFinding(sid??'',fp??'');if(finding){setRepo(finding.finding.repo);setBranch(finding.report.pr.branch);}
          }}><option value="">No finding</option>{workspace.findings.map(f=><option key={f.scanId+f.fingerprint} value={`${f.scanId}:${f.fingerprint}`}>{f.rule.id} · {f.rule.name}</option>)}</select></label>
          <label>File<select value={path} onChange={event=>setPath(event.currentTarget.value)}><option value="">No file</option>
            {fixture?.pulls[0]?.files.filter(file=>file.status!=='binary').map(file=><option key={file.path}>{file.path}</option>)}</select></label></div>}
        <div className="cs-composer-controls">
          <button type="button" className="cs-icon-button" aria-label="Attach files or findings" aria-expanded={attachments} onClick={()=>setAttachments(!attachments)}><Paperclip size={16} aria-hidden="true"/></button>
          <div className="cs-segment" role="group" aria-label="Detective mode">{modes.map(item=><button key={item} type="button" aria-pressed={mode===item} onClick={()=>setMode(item)}>{item}</button>)}</div>
          <select aria-label="Model" value={model} onChange={event=>setModel(event.currentTarget.value)}><option>Fast</option><option>Balanced</option><option>Thorough</option></select>
          {busy ? <button type="button" className="cs-icon-button" aria-label="Stop response" onClick={()=>{window.clearTimeout(timer.current);setBusy(false);setReaction('interrupted');setNotice('Response stopped.');}}><Square size={15} aria-hidden="true"/></button>
            : <button type="submit" className="cs-icon-button" aria-label="Send prompt" disabled={!prompt.trim() || !fixture}><ArrowUp size={18} aria-hidden="true"/></button>}
        </div>
      </form>
      <p className="cs-chat-footer" role="status">{notice||`${mode} · Simulated assistance · Scanner results are recorded separately.`}</p>
    </div>
    <aside className="cs-detective-context" aria-label="Detective context">
      <button type="button" className="cs-icon-button cs-character-toggle" aria-label={hideCharacter?'Show character':'Collapse character'}
        aria-expanded={!hideCharacter} aria-controls="cs-detective-presentation" onClick={()=>setHideCharacter(value=>!value)}>
        {hideCharacter?<ChevronDown size={16} aria-hidden="true"/>:<ChevronUp size={16} aria-hidden="true"/>}
      </button>
      <div id="cs-detective-presentation" hidden={hideCharacter}>
        {!hideCharacter && <><Character surface="detective" className="cs-detective-image" activity={cue} reduced={Boolean(state.prefs['reduce-workspace-motion'])}/>
          {target&&evidence && <Link className="cs-detective-evidence-plate" data-active={busy||cue==='risk'}
            to={target} title={evidence.path} aria-label="Return to finding">
            <code>{evidence.rule.id}</code><span>{evidence.path.split('/').at(-1)}:{evidence.line}</span>
            <ArrowUpRight size={14} aria-hidden="true"/>
          </Link>}</>}
      </div>
      <h2>{activityLabels[cue]}</h2><p>{busy?'Local demonstration in progress.':awaiting?'Review the proposal before opening it in Studio.':'Simulated assistant · Scanner evidence stays separate.'}</p>
      <section><h2>Context</h2><label>Repository<select value={repo} onChange={event=>{setRepo(event.currentTarget.value);setBranch('');setSelected('');setPath('');}}>{workspace.repositories.map(item=><option key={item.name}>{item.name}</option>)}</select></label>
        <label>Branch<select value={repoBranch} onChange={event=>setBranch(event.currentTarget.value)}>{branches.map(value=><option key={value}>{value}</option>)}</select></label>
        <Ledger items={[{label:'Workspace',value:org.name},{label:'Branch',value:<code>{repoBranch}</code>},{label:'Attached',value:entry?.finding.rule.id??(path||'None')},{label:'Access',value:'Sample data'}]}/>
        {hideCharacter&&target&&<Link to={target}>Return to finding</Link>}
      </section>
      <section><h2>Checkpoints</h2><p>Review and restore working-copy checkpoints in Studio.</p>{repo && <Link to={`/app/studio?${new URLSearchParams({repo,branch:repoBranch,...(path?{file:path}:{}),...(entry?{scan:entry.finding.scanId,finding:entry.finding.fingerprint}:{})})}`}>Open in Studio</Link>}</section>
    </aside>
  </div>;
}
