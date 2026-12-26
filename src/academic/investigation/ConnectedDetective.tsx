import { ArrowRight, ArrowUpRight, BookOpen, ChevronDown, ChevronUp, FileCode, FolderGit2, Search, Shield } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Character, CharacterAvatar, CharacterMotionButton } from '../../app/character/Character';
import { activityLabels, type Activity } from '../../app/character/activity';
import { Syntax } from '../../app/workspace/Evidence';
import { Ledger, SeverityBars } from '../../app/workspace/foundation';
import { academicPath, humanError, request, useAcademic } from '../client';
import { RequestState } from '../Frame';
import { lookupRule } from '../../../shared/rules';
import { findingLink, scanLink, scanReference } from '../evidence/security-presentation';
import type { DetectiveAnswer } from '../../../shared/types';
import { useWorkspaceResource } from '../workspace-data';
import '../../app/screens/tools-v21.css';
import './tool-docks.css';

const questions = {
  explain:'What did this rule detect?',
  cause:'What is the root cause and trust boundary?',
  correct:'How can I make this code safer?',
  verify:'How can I verify a correction?',
  scope:'What should I check for a false positive?',
} as const;

type Topic=keyof typeof questions;
type Exchange={id:number;question:string;external:boolean;answer?:DetectiveAnswer;error?:string};

export function ConnectedDetective({workspaceId,findingId}:{workspaceId:string;findingId:string}) {
  const {session}=useAcademic();
  const navigate=useNavigate();
  const findings=useWorkspaceResource(workspaceId,'/findings');
  const selected=useWorkspaceResource(workspaceId,'/findings/:id',{id:findingId});
  const finding=selected.value;
  const report=useWorkspaceResource(workspaceId,'/scans/:id',{id:finding?.scanId??''});
  const scan=report.value?.scan;
  const context=scan?.context;
  const rule=finding?lookupRule(finding.ruleId):undefined;
  const current=findings.value?.find(item=>item.id===findingId);
  const returnTo=finding?findingLink(finding.scanId,finding.id):'/app/findings';
  const studio=finding?'/app/studio?'+new URLSearchParams({scan:finding.scanId,finding:finding.id}):'/app/studio';
  const source=context?.repository??current?.repositoryName??'Workspace scan';
  const [query,setQuery]=useState('');
  const [topic,setTopic]=useState<Topic>('explain');
  const [provider,setProvider]=useState(false);
  const [share,setShare]=useState(false);
  const [thread,setThread]=useState<Exchange[]>([]);
  const [cue,setCue]=useState<Activity>('idle');
  const [collapsed,setCollapsed]=useState(false);
  const [paused,setPaused]=useState(false);
  const panel=useRef<HTMLDivElement>(null);
  const composer=useRef<HTMLSelectElement>(null);
  const waiting=thread.some(item=>!item.answer&&!item.error);
  const identity=session.detectiveIdentity;
  const providerLabel=identity?.provider==='groq'?'Groq':identity?.provider==='openai'?'OpenAI':'the configured AI provider';
  const allowExcerpt=context?.origin==='sample-pr';
  const cases=(findings.value??[]).filter(item=>[item.ruleId,lookupRule(item.ruleId)?.name,item.fileName,item.repositoryName]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase())).slice(0,30);

  useEffect(()=>{
    if(thread.length)panel.current?.scrollTo({top:panel.current.scrollHeight});
  },[thread]);

  useEffect(()=>{
    if(cue==='idle'||waiting)return;
    const timeout=window.setTimeout(()=>setCue('idle'),2200);
    return ()=>window.clearTimeout(timeout);
  },[cue,waiting]);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!finding||waiting)return;
    const external=provider&&session.detective==='provider';
    const id=Date.now();
    setThread(items=>[...items,{id,question:questions[topic],external}]);
    setCue('investigating');
    try{
      const answer=await request<DetectiveAnswer>(academicPath(workspaceId,'/findings/'+finding.id+'/detective'),{
        method:'POST',data:{topic,useProvider:external,shareExample:external&&allowExcerpt&&share},
      });
      setThread(items=>items.map(item=>item.id===id?{...item,answer}:item));
      setCue(answer.proposal?'approval':'explaining');
    }catch(error){
      setThread(items=>items.map(item=>item.id===id?{...item,error:humanError(error)}:item));
      setCue('interrupted');
    }
  }

  return <div className="cs-detective cs-connected-detective">
    <aside className="cs-detective-history" aria-label="Investigation findings">
      <Link className="cs-button" to="/app/findings"><Shield size={15} aria-hidden="true"/> Browse findings</Link>
      <label><Search size={14} aria-hidden="true"/><span className="visually-hidden">Find an investigation</span>
        <input type="search" value={query} onChange={event=>setQuery(event.currentTarget.value)} placeholder="Find an investigation"/></label>
      <RequestState loading={findings.loading} error={findings.error}>
        {cases.map(item=><Link key={item.id} className="cs-thread" aria-current={item.id===findingId?'page':undefined} to={'/app/detective?'+new URLSearchParams({finding:item.id})}>
          <strong>{lookupRule(item.ruleId)?.name??item.ruleId}</strong><small>{item.fileName}:{item.line}</small></Link>)}
        {!cases.length&&<span className="ws-muted">{query?'No findings match this search.':'No findings in this workspace yet.'}</span>}
      </RequestState>
      <p>Conversation stays in this view. Evidence and review decisions stay with the scan.</p>
    </aside>
    <div className="cs-chat">
      <header><h1>Code Detective</h1>{finding&&<span><FolderGit2 size={14} aria-hidden="true"/><code>{source}{scan?' · '+scanReference(scan):''}</code></span>}</header>
      <div className="cs-chat-scroll" ref={panel} aria-label="Conversation" role="log" tabIndex={0}>
        <RequestState loading={selected.loading} error={selected.error}>
          {!thread.length&&<section className="cs-chat-empty">
            <h2>{finding?rule?.name??finding.ruleId:'What should we look into?'}</h2>
            <p>{finding?finding.message:'Open a recorded finding to investigate the evidence and review a correction.'}</p>
            {finding?<div className="cs-detective-starters">
              {([{topic:'explain',label:'Explain the evidence',icon:Shield},{topic:'cause',label:'Trace the root cause',icon:BookOpen},{topic:'correct',label:'Review a correction',icon:FileCode}] as const).map(({topic,label,icon:Icon})=>
                <button key={topic} type="button" className="cs-button" onClick={()=>{setTopic(topic);composer.current?.focus();}}>
                  <Icon size={15} aria-hidden="true"/>{label}
                </button>)}
            </div>:<div className="cs-detective-starters">
              <Link className="cs-button cs-button-primary" to="/app/findings">Browse findings <ArrowRight size={14} aria-hidden="true"/></Link>
              <Link className="cs-button" to="/app/scans">Scan history</Link>
            </div>}
          </section>}
        </RequestState>
        {thread.map(item=><div className="cs-chat-exchange" key={item.id}>
          <div className="cs-user-message"><small>{session.account?.name}</small>{item.question}</div>
          {item.error?<div className="cs-chat-response-error" role="alert"><strong>{item.external?'Provider request failed':'Request failed'}</strong><p>{item.error}</p></div>:
            item.answer?<div className="cs-ai-message"><CharacterAvatar/><div>
              <p><strong>Code Detective</strong> <span>{item.answer.mode==='provider'?(item.answer.provider==='groq'?'Groq':'OpenAI')+' · '+item.answer.model:'Deterministic guidance'}</span></p>
              <h2 className="cs-analysis-label">{item.answer.mode==='provider'?(item.answer.provider==='groq'?'Groq':'OpenAI')+' response · '+item.answer.model:'Rule catalog guidance'}</h2>
              <p className="cs-detective-answer">{item.answer.answer}</p>
              {finding&&<Link className="cs-evidence-ref" to={returnTo}>{finding.fileName}:{finding.line} <ArrowUpRight size={14} aria-hidden="true"/></Link>}
              {item.answer.proposal&&<section className="cs-chat-proposal">
                <h3>Proposed correction</h3><p>Catalog-backed change. Review and approve it in Studio.</p>
                <pre tabIndex={0} role="region" aria-label="Suggested edit diff"><code>
                  <span>− <Syntax text={item.answer.proposal.before}/></span><span>+ <Syntax text={item.answer.proposal.after}/></span>
                </code></pre>
                <button className="cs-button" type="button" onClick={()=>navigate(studio,{state:{detectivePatch:item.answer?.proposal}})}>
                  Review proposed edit in Studio <ArrowRight size={14} aria-hidden="true"/>
                </button>
              </section>}
            </div></div>:<p className="cs-chat-working" role="status">{item.external?'Waiting for the external provider…':'Preparing rule guidance…'}</p>}
        </div>)}
      </div>
      {finding&&<form className="cs-chat-composer cs-connected-composer" onSubmit={submit} aria-busy={waiting}>
        <label className="cs-detective-question"><span>Finding question</span>
          <select ref={composer} value={topic} onChange={event=>setTopic(event.currentTarget.value as Topic)} disabled={waiting}
            onFocus={()=>{if(!waiting)setCue('attention');}}>
            {Object.entries(questions).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {session.detective==='provider'&&<div className="cs-detective-consent">
          <label><input type="checkbox" checked={provider} disabled={waiting} onChange={event=>{setProvider(event.currentTarget.checked);setShare(false);}}/>
            <span>Ask {providerLabel}{identity?' · '+identity.model:''}</span></label>
          <small>Shares the selected topic, public rule guidance and non-identifying scan facts.</small>
          {provider&&allowExcerpt&&<label><input type="checkbox" checked={share} disabled={waiting} onChange={event=>setShare(event.currentTarget.checked)}/>
            <span>Also share this redacted synthetic excerpt</span></label>}
          {provider&&<small>{allowExcerpt?'Excerpt sharing is optional for this curated example.':'Source from uploads and GitHub stays in this workspace.'}</small>}
        </div>}
        <div className="cs-composer-controls">
          {thread.length>0&&<button className="cs-button cs-button-quiet" type="button" disabled={waiting} onClick={()=>{setThread([]);setShare(false);setProvider(false);setCue('idle');}}>New conversation</button>}
          <button className="cs-button cs-button-primary" type="submit" disabled={waiting}>{waiting?'Checking…':'Explain finding'} <ArrowRight size={14} aria-hidden="true"/></button>
        </div>
      </form>}
      <p className="cs-chat-footer">{session.detective==='provider'?'Scanner evidence and model responses are separate.':'External AI is unavailable. Rule catalog guidance is available.'}</p>
    </div>
    <aside className="cs-detective-context" aria-label="Detective context">
      <div className="cs-context-title"><strong>Investigation context</strong>
        <button type="button" className="cs-icon-button" aria-label={collapsed?'Show character':'Collapse character'} aria-expanded={!collapsed}
          aria-controls="cs-connected-detective-stage" onClick={()=>setCollapsed(value=>!value)}>
          {collapsed?<ChevronDown size={15} aria-hidden="true"/>:<ChevronUp size={15} aria-hidden="true"/>}
        </button>
      </div>
      <div id="cs-connected-detective-stage" className="cs-connected-stage" hidden={collapsed}>
        {!collapsed&&<><Character id="cs-connected-detective-model" surface="detective" className="cs-detective-image" activity={cue} paused={paused}/>
          {finding&&<Link className="cs-detective-evidence-plate" data-active={waiting} to={returnTo}>
            <code>{finding.ruleId}</code><span>{finding.fileName.split('/').at(-1)}:{finding.line}</span><ArrowUpRight size={14} aria-hidden="true"/>
          </Link>}
          <CharacterMotionButton controls="cs-connected-detective-model" paused={paused} onToggle={()=>setPaused(value=>!value)}/>
        </>}
      </div>
      <p className="cs-context-motion">{activityLabels[cue]}</p>
      {finding?<><section className="cs-connected-context-finding">
        <h2>Scanner finding</h2>
        <p className="cs-context-severity"><SeverityBars severity={finding.severity} label/></p>
        <Ledger items={[
          {label:'Rule',value:<code>{finding.ruleId}</code>},
          {label:'File',value:<code>{finding.fileName}:{finding.line}</code>},
          ...(scan?[{label:'Revision or input hash',value:<code title={context?.headRevision??scan.sha256}>{(context?.headRevision??scan.sha256).slice(0,16)}</code>}]:[]),
        ]}/>
        <pre className="cs-context-excerpt" role="region" aria-label="Redacted source excerpt" tabIndex={0}><code><Syntax text={finding.evidence}/></code></pre>
        <Link to={returnTo}>Open source evidence <ArrowUpRight size={13} aria-hidden="true"/></Link>
        <Link to={scanLink(finding.scanId)}>Open scan report</Link>
      </section>
      <section><h2>Remediation</h2><p>{finding.guidance}</p><Link to={studio}>Open in Studio <ArrowRight size={13} aria-hidden="true"/></Link></section></>:
        <section><h2>Evidence</h2><p>Choose a finding to see its rule, source revision and redacted line.</p></section>}
    </aside>
  </div>;
}
