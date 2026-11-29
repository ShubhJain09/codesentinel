import { ArrowUpRight, Check, Circle, CircleDot, ChevronDown, ChevronRight, ChevronUp, CodeXml, File, Files, Folder, FlaskConical, GitBranch, GitPullRequest, LoaderCircle, Maximize2, PanelBottom, Play, ScanSearch, Search, Sparkles, X } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Character } from '../character/Character';
import { activityLabels, studioActivity, type Activity } from '../character/activity';
import { demoScope, useDemo } from '../demo/state';
import { environmentLabels, environmentMetadata, runtimes, stages, useEnvironment, type Runtime } from '../demo/environment';
import { getRule } from '../../data/rules';
import { scanWorkingCopy, snapshotFiles, type ProposedEdit } from '../demo/workingCopy';
import { Syntax } from '../workspace/Evidence';
import { findingHref, useFixtureWorkspace, type FixturePull } from '../workspace/fixture';
import type { ScanResult } from '../../lib/scanner';
import './tools-v21.css';

type Pane = 'Explorer'|'Search'|'Source control';
type Output = 'Terminal'|'Problems'|'Tests'|'Output';
type CheckpointRecord={name:string; files:Record<string,string>};
type CheckOutcome='passed'|'failed';
const workingSessions = new Map<string, { edited:Record<string,string>; selected:string; tabs:string[]; checkpoints:CheckpointRecord[]; tests:string; checkOutcome?:CheckOutcome; report?:ScanResult }>();
const runtimeByCopy = new Map<string, Runtime>();
function readCopy(key:string):Record<string,string> {
  try {
    const parsed:unknown=JSON.parse(localStorage.getItem(key)??'{}');
    if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)) return Object.fromEntries(Object.entries(parsed).filter(([,v])=>typeof v==='string'));
  }catch{ /* Keep a fresh in-memory copy. */ }
  return {};
}

export function Studio() {
  const workspace=useFixtureWorkspace();
  const account=useDemo();
  const location=useLocation();
  const [query,setQuery]=useSearchParams();
  const scan=query.get('scan')??'';
  const fp=query.get('finding')??'';
  const entry=workspace.getFinding(scan,fp);
  const requestedRepo=query.get('repo')??entry?.finding.repo;
  const repo=requestedRepo ? workspace.repositories.find(r=>r.name===requestedRepo) : workspace.repositories[0];
  const branches=[...new Set(repo?.pulls.flatMap(p=>[p.branch,p.base])??[])];
  const requestedBranch=query.get('branch')??entry?.report.pr.branch;
  const branch=branches.find(value=>value===requestedBranch)??branches[0]??'main';
  const copyId=JSON.stringify([demoScope(), account.workspace, repo?.name, branch]);
  const [selectedRuntime,setSelectedRuntime]=useState<{copy:string;runtime:Runtime}>();
  const templateOptions=String(account.prefs[account.workspace+':environments']??(account.workspace==='sample'?'Standard|Acme template':'Standard')).split('|');
  const template=templateOptions.find(item=>item===query.get('template'))??(templateOptions.includes('Acme template')?'Acme template':'Standard');
  const defaultRuntime=String(account.prefs[account.workspace+':template']??'Node 20');
  const runtime=selectedRuntime?.copy===copyId?selectedRuntime.runtime:runtimeByCopy.get(copyId)
    ??runtimes.find(item=>item.startsWith(defaultRuntime))??runtimes[0];
  const pr=repo?.pulls.find(p=>p.branch===branch)??repo?.pulls[0];
  const pull=repo&&pr?workspace.getPull(repo.name,pr.number):undefined;
  const proposal = location.state?.proposal as ProposedEdit | undefined;
  const contextual=entry?.finding.repo===repo?.name && entry?.report.pr.branch===branch ? entry : undefined;
  const switchContext=(repoName:string,branchName?:string)=>{
    const next=new URLSearchParams({repo:repoName});
    if(branchName)next.set('branch',branchName);
    if(query.get('template'))next.set('template',query.get('template')!);
    setQuery(next);
  };
  if (!repo) return <div className="cs-core-page"><section className="cs-core-panel">
    <h1>CodeSentinel Studio</h1><p>Environment not started</p><p>{requestedRepo?'This repository is unavailable in this workspace.':'Choose a repository to open a working copy in Studio.'}</p>
    <Link className="cs-button" to="/app/repositories">Browse repositories</Link> <Link className="cs-button" to="/app/integrations">Repository access</Link>
  </section></div>;
  return <StudioEditor key={copyId} copyId={copyId} runtime={runtime} onRuntime={value=>{runtimeByCopy.set(copyId,value);setSelectedRuntime({copy:copyId,runtime:value});}}
    metadata={environmentMetadata(runtime,template)} simulateFailure={query.get('environment')==='fail'} pull={pull} branch={branch} repo={repo?.name??''} branches={branches}
    repositories={workspace.repositories.map(r=>r.name)} onContext={switchContext}
    requestedPath={query.get('file')??contextual?.file.path} conversation={typeof location.state?.conversation==='string'?location.state.conversation:''} proposal={proposal?.repo===repo?.name&&proposal?.branch===branch?proposal:undefined}
    {...(contextual?{evidence:{scan,fingerprint:fp,path:contextual.file.path,rule:contextual.finding.rule.id,line:contextual.finding.line}}:{})} />;
}

function StudioEditor({ pull, branch, repo, branches, repositories, onContext, requestedPath, proposal, evidence, conversation, copyId, runtime, onRuntime, metadata, simulateFailure }: {
  copyId:string; runtime:Runtime; onRuntime:(runtime:Runtime)=>void; metadata:string; simulateFailure:boolean;
  pull: FixturePull|undefined; branch:string; repo:string; branches:string[]; repositories:string[];
  onContext:(repo:string,branch?:string)=>void; requestedPath:string|undefined; proposal:ProposedEdit|undefined; conversation:string;
  evidence?:{scan:string;fingerprint:string;path:string;rule:string;line:number};
}) {
  const base=snapshotFiles(pull,branch);
  const keys=Object.keys(base);
  const account=useDemo();
  const scope=account.workspace;
  const prefix=demoScope()==='sample'?'codesentinel.demo.studio':`codesentinel.demo.studio.${demoScope()}`;
  const key=`${prefix}.${scope}.${repo}.${branch}`;
  const previous=workingSessions.get(copyId);
  const [saved,setSaved]=useState(()=>readCopy(key));
  const [edited,setEdited]=useState<Record<string,string>>(()=>previous?.edited??{});
  const files={...base,...saved,...edited};
  const first=requestedPath&&requestedPath in base?requestedPath:previous?.selected ?? keys.find(path=>path.endsWith('/profile.js')) ?? keys[0] ?? '';
  const [selected,setSelected]=useState(first);
  const [tabs,setTabs]=useState(()=>[...new Set([...(previous?.tabs??[]),...(first?[first]:[])])]);
  const [pane,setPane]=useState<Pane>('Explorer');
  const [out,setOut]=useState<Output>('Terminal');
  const [query,setQuery]=useState('');
  const [collapsed,setCollapsed]=useState(false);
  const [closedFolders,setClosedFolders]=useState<string[]>([]);
  const [assistant,setAssistant]=useState(true);
  const [expandedCharacter,setExpandedCharacter]=useState(true);
  const [bottom,setBottom]=useState(true);
  const [width,setWidth]=useState(260);
  const [assistantWidth,setAssistantWidth]=useState(320);
  const [checkpoints,setCheckpoints]=useState<CheckpointRecord[]>(()=>previous?.checkpoints??[]);
  const [diff,setDiff]=useState(false);
  const [prompt,setPrompt]=useState('');
  const [command,setCommand]=useState('');
  const [terminal,setTerminal]=useState<string[]>([`Working copy of ${repo} on ${branch}. Type help for preview commands.`]);
  const [staged,setStaged]=useState<string[]>([]);
  const [commit,setCommit]=useState('');
  const [record,setRecord]=useState('');
  const [report,setReport]=useState<ScanResult|undefined>(()=>previous?.report);
  const [tests,setTests]=useState(()=>previous?.tests??'');
  const [checkOutcome,setCheckOutcome]=useState<CheckOutcome|undefined>(previous?.checkOutcome);
  const [prepared,setPrepared]=useState(false);
  const [draftTitle,setDraftTitle]=useState(pull?.pr.title??'Sample working-copy changes');
  const [draftNote,setDraftNote]=useState('');
  const verification=report?`${report.filesScanned} files checked · ${report.outcome.kind==='findings'?`${report.outcome.findings.length} matches`:report.outcome.kind==='clean'?'No rule matched':'Scan failed'} · ${tests||'Tests not run'}`:tests;
  const [pendingProposal,setProposal]=useState(proposal);
  const [draftingProposal,setDraftingProposal]=useState<ProposedEdit>();
  const pre=useRef<HTMLPreElement>(null);
  const editor=useRef<HTMLTextAreaElement>(null);
  const [lineTarget,setLineTarget]=useState<number>();
  const [environmentPhase,setEnvironmentPhase]=useState('starting');
  const ready=environmentPhase==='ready';
  useEffect(()=>{
    if (!draftingProposal||!ready) return;
    const timer=window.setTimeout(()=>{
      setProposal(draftingProposal);
      setDraftingProposal(undefined);
    },560);
    return ()=>window.clearTimeout(timer);
  },[draftingProposal,ready]);
  const [assistantCue,setAssistantCue]=useState<Activity>('idle');
  const [checking,setChecking]=useState<false|'testing'|'verifying'>(false);
  const becameReady=useRef(false);
  useEffect(()=>{
    if (ready&&!becameReady.current) setAssistantCue('ready');
    becameReady.current=ready;
  },[ready]);
  const checkTimer=useRef<number|undefined>(undefined);
  useEffect(()=>()=>window.clearTimeout(checkTimer.current),[]);
  useEffect(()=>{
    if (!ready) {
      window.clearTimeout(checkTimer.current);
      setChecking(false);
    }
  },[ready]);
  useEffect(()=>{
    if (assistantCue==='idle') return;
    const timer=window.setTimeout(()=>setAssistantCue('idle'),1800);
    return ()=>window.clearTimeout(timer);
  },[assistantCue]);
  const nextPath=useRef(requestedPath);
  useEffect(()=>{
    if (nextPath.current===requestedPath) return;
    nextPath.current=requestedPath;
    if (requestedPath && requestedPath in base) open(requestedPath);
  // Reopen the requested file when the route changes within the same working copy.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[requestedPath]);
  useEffect(()=>{
    setProposal(proposal);
    setDraftingProposal(undefined);
  },[proposal]);
  useEffect(()=>{
    workingSessions.set(copyId,{edited,selected,tabs,checkpoints,tests,...(checkOutcome?{checkOutcome}:{}),...(report?{report}:{})});
  },[copyId,edited,selected,tabs,checkpoints,tests,checkOutcome,report]);
  const dirty=Object.keys(edited).length>0;
  useEffect(()=>{
    if (!dirty) return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);
  const [bottomHeight,setBottomHeight]=useState(230);
  const [replacing,setReplacing]=useState(false);
  const text=files[selected]??'';
  useEffect(()=>{
    const input=editor.current;
    if (lineTarget===undefined||!input) return;
    input.focus();
    const lines=input.value.split('\n');
    const position=lines.slice(0,lineTarget-1).reduce((offset,line)=>offset+line.length+1,0);
    input.setSelectionRange(position,position);
    const lineHeight=parseFloat(getComputedStyle(input).lineHeight);
    input.scrollTop=Math.max(0,(lineTarget-3)*lineHeight);
    if(pre.current) pre.current.scrollTop=input.scrollTop;
    setLineTarget(undefined);
  },[lineTarget,selected]);
  const diagnostics=pull ? scanWorkingCopy(pull.pr,files) : undefined;
  const problems=diagnostics?.outcome.kind==='findings'?diagnostics.outcome.findings:[];
  const changed=keys.filter(path=>files[path]!==base[path]);
  const persist=()=>{
    const next={...saved,...edited};setSaved(next);setEdited({});
    try {localStorage.setItem(key,JSON.stringify(next));setRecord('Working copy saved in this browser.');}
    catch{setRecord('Working copy saved for this session.');}
  };
  function open(path:string) {
    if (path!==selected) {
      setAssistantCue(evidence?.path===path?'investigating':'reading');
      setDraftingProposal(undefined);
    }
    setSelected(path);
    setTabs(current=>current.includes(path)?current:[...current,path]);
    setDiff(false);
  }
  function goToLine(path:string,line:number) {
    open(path);
    if (evidence?.path===path) setAssistantCue('investigating');
    setLineTarget(line);
  }
  function close(path:string) {
    const remaining=tabs.filter(value=>value!==path);
    setTabs(remaining);
    if(selected===path)setSelected(remaining.at(-1)??'');
  }
  function stopVerification() {
    window.clearTimeout(checkTimer.current);
    setChecking(false);
  }
  function editFile(path:string,value:string) {
    stopVerification();
    setDraftingProposal(undefined);
    setAssistantCue('reading');
    setEdited(items=>({...items,[path]:value}));
    setTests('');
    setCheckOutcome(undefined);
    setReport(undefined);
  }
  function verify(cue: 'testing'|'verifying'='verifying') {
    if (checking) return;
    const profile=files['src/client/profile.js'];
    setChecking(cue);setOut('Tests');setBottom(true);
    checkTimer.current=window.setTimeout(()=>{
      setChecking(false);
      if (repo!=='demo-auth-service' || !profile?.includes('profile.bio')) {
        setTests('No simulated test is defined for this working copy.');
        setCheckOutcome(undefined);
        setAssistantCue('idle');
        return;
      }
      const match=problems.some(problem=>problem.ruleId==='CS-003'&&problem.filePath==='src/client/profile.js');
      setCheckOutcome(match?'failed':'passed');
      setTests(match?'Failed · profile bio still matches the unsafe DOM insertion rule.':'Passed the sample DOM-insertion assertion. Outcome is limited to this simulated check.');
      setAssistantCue(match?'interrupted':'verified');
    },660);
  }
  function rescan() {
    setReport(diagnostics);setOut('Output');setBottom(true);
    if (diagnostics) setAssistantCue(diagnostics.outcome.kind==='failed'?'interrupted':diagnostics.outcome.kind==='findings'?'risk':'reading');
  }
  function run() {
    const command = runtime.startsWith('TypeScript')?'TypeScript compile preview':runtime.startsWith('Python')?'Python interpreter preview':'Node execution preview';
    setTerminal(lines=>[...lines,`${command} · ${runtime}`, 'Simulated output: no compiler, interpreter or process was invoked.']);
    setOut('Terminal');setBottom(true);
  }
  function submitCommand() {
    const value=command.trim().toLowerCase();
    setCommand('');
    if(!value||!ready)return;
    setTerminal(lines=>[...lines,`› ${value}`]);
    if(value==='help')setTerminal(lines=>[...lines,'Preview commands: run, test, rescan, git status, clear.']);
    else if(value==='run')run();
    else if(value==='test'||value==='npm test')verify('testing');
    else if(value==='rescan')rescan();
    else if(value==='git status')setTerminal(lines=>[...lines,changed.length?`${changed.length} modified files · ${staged.length} staged`:'Working copy clean.']);
    else if(value==='clear')setTerminal([]);
    else setTerminal(lines=>[...lines,'That command is unavailable in the local preview.']);
  }
  function checkpoint() {
    setCheckpoints(items=>[...items,{name:`Checkpoint ${items.length+1}`,files:{...files}}]);
    setRecord('Checkpoint created for this session.');
  }
  function fileButton(path:string,label:string,depth:number) {
    return <button key={path} type="button" className="cs-studio-file" style={{paddingInlineStart:8+depth*12}}
      aria-label={path} aria-current={selected===path?'true':undefined} onClick={()=>open(path)}>
      <File size={13} aria-hidden="true"/><span>{label}</span>
      {changed.includes(path)?<small>M</small>:problems.some(item=>item.filePath===path)?<small>{problems.filter(item=>item.filePath===path).length}</small>:null}
    </button>;
  }
  function renderFiles(folder:string,depth:number) {
    const names=[...new Set(keys.filter(path=>path.startsWith(folder)).map(path=>path.slice(folder.length).split('/')[0]!))].sort();
    return names.map(name=>{
      const path=folder+name;
      if(!keys.some(key=>key.startsWith(path+'/'))) return fileButton(path,name,depth);
      const open=!closedFolders.includes(path);
      return <div key={path}><button className="cs-studio-file cs-studio-folder" type="button" style={{paddingInlineStart:8+depth*12}}
        aria-expanded={open} onClick={()=>setClosedFolders(items=>open?[...items,path]:items.filter(item=>item!==path))}>
        <ChevronRight size={12} aria-hidden="true"/><Folder size={13} aria-hidden="true"/><span>{name}</span></button>
        {open&&renderFiles(path+'/',depth+1)}
      </div>;
    });
  }
  const rule=evidence?getRule(evidence.rule):getRule('CS-003');
  const context=new URLSearchParams({repo,branch,...(selected?{file:selected}:{}),...(evidence?{scan:evidence.scan,finding:evidence.fingerprint}:{})});
  const starting=['starting','resuming'].includes(environmentPhase);
  const contextCue=studioActivity({starting,ready,checking,approval:Boolean(pendingProposal),drafting:Boolean(draftingProposal),reaction:assistantCue});
  const verificationOutcome=report?.outcome.kind==='failed'?'failed':checkOutcome;
  const assistantStatus=starting?'Starting local environment':!ready?environmentLabels[environmentPhase as keyof typeof environmentLabels]:activityLabels[contextCue];
  const desktop=<div className="cs-studio" style={{'--studio-files':collapsed?'0px':`${width}px`,'--studio-assistant':assistant?`${assistantWidth}px`:'0px','--studio-output':`${bottomHeight}px`} as CSSProperties}>
    <header className="cs-studio-tools">
      <select aria-label="Studio repository" value={repo} onChange={event=>onContext(event.currentTarget.value)}>{repositories.map(repoName=><option key={repoName}>{repoName}</option>)}</select>
      <label><GitBranch size={14} aria-hidden="true"/><select aria-label="Studio branch" value={branch} onChange={event=>onContext(repo,event.currentTarget.value)}>{branches.map(value=><option key={value}>{value}</option>)}</select></label>
      <select aria-label="Runtime" value={runtime} onChange={event=>{stopVerification();setDraftingProposal(undefined);setEnvironmentPhase('starting');onRuntime(event.currentTarget.value as Runtime);}}>{runtimes.map(value=><option key={value}>{value}</option>)}</select>
      <button className="cs-button" type="button" disabled={!ready||!selected} onClick={run}><Play size={14} aria-hidden="true"/>{runtime.startsWith('TypeScript')?'Compile':'Run'}</button>
      <button className="cs-button" type="button" disabled={!ready||Boolean(checking)} onClick={()=>verify()}><FlaskConical size={14} aria-hidden="true"/>Test</button>
      <button className="cs-button" type="button" disabled={!ready||Boolean(checking)} onClick={rescan}><ScanSearch size={14} aria-hidden="true"/>Rescan</button>
      <span className="cs-studio-state" role="status" data-ready={ready}>● {environmentLabels[environmentPhase as keyof typeof environmentLabels]}</span>
      <button className="cs-button cs-button-quiet" type="button" onClick={checkpoint}><CircleDot size={14} aria-hidden="true"/>Checkpoint</button>
      <button className="cs-icon-button" aria-label="Toggle focus mode" type="button" onClick={()=>{setCollapsed(!collapsed);setAssistant(collapsed);}}><Maximize2 size={15} aria-hidden="true"/></button>
      <button className="cs-button cs-button-primary" type="button" onClick={()=>setPrepared(!prepared)}><GitPullRequest size={14} aria-hidden="true"/>Prepare pull request</button>
    </header>
    <div className="cs-studio-body">
      <nav className="cs-studio-rail" aria-label="Studio panels">
        {([['Explorer',Files],['Search',Search],['Source control',GitBranch]] as const).map(([kind,Icon])=><button type="button" key={kind} className="cs-icon-button" aria-label={kind}
          aria-pressed={!collapsed&&pane===kind} onClick={()=>{if(pane===kind)setCollapsed(!collapsed);else{setPane(kind);setCollapsed(false);}}}><Icon size={18} aria-hidden="true"/></button>)}
        <button type="button" className="cs-icon-button" aria-label="Toggle Detective" aria-pressed={assistant} onClick={()=>setAssistant(!assistant)}><Sparkles size={17} aria-hidden="true"/></button>
      </nav>
      {!collapsed && <aside className="cs-studio-files" aria-label={pane}>
        <h2>{pane} · {repo}</h2>
        {pane==='Search'&&<input aria-label="Search working copy" value={query} onChange={event=>setQuery(event.currentTarget.value)} placeholder="Find text or files"/>}
        {pane==='Source control'&&<>
          <p>{changed.length} changed files</p>{changed.map(path=><label className="cs-studio-check" key={path}><input type="checkbox" checked={staged.includes(path)} onChange={event=>{const checked=event.currentTarget.checked;setStaged(items=>checked?[...items,path]:items.filter(item=>item!==path));}}/>{path}</label>)}
          <input aria-label="Commit message" value={commit} maxLength={120} onChange={event=>setCommit(event.currentTarget.value)} placeholder="Commit message"/>
          <button type="button" className="cs-button" disabled={!staged.length||!commit.trim()} onClick={()=>{setRecord(`Prepared local commit: ${commit.trim()}`);setStaged([]);setCommit('');}}>Prepare commit</button>
        </>}
        {pane==='Explorer'&&renderFiles('',0)}
        {pane==='Search'&&keys.filter(path=>!query||(path+' '+files[path]).toLowerCase().includes(query.toLowerCase()))
          .map(path=>fileButton(path,path,0))}
        <details className="cs-studio-resize"><summary>Panel width</summary><label>Explorer width<input type="range" min={160} max={330} value={width} onChange={event=>setWidth(Number(event.currentTarget.value))}/></label></details>
      </aside>}
      <div className="cs-studio-center">
        <div className="cs-studio-tabs" aria-label="Editor tabs">{tabs.map(path=><div key={path} className="cs-studio-tab" data-current={path===selected}>
          <button type="button" onClick={()=>open(path)} title={path}>{path.split('/').at(-1)}{path in edited?' •':''}</button><button type="button" aria-label={`Close ${path}`} onClick={()=>close(path)}><X size={12} aria-hidden="true"/></button></div>)}
          {selected&&<button className="cs-button" type="button" onClick={()=>setDiff(!diff)}>{diff?'Back to editor':'Compare with base'}</button>}</div>
        <div className="cs-studio-crumb"><code>{repo} › {selected||'No file selected'}</code><span>{problems.filter(problem=>problem.filePath===selected).length} rule matches · sample snapshot</span></div>
        <div className="cs-studio-edit-area">
        {diff && selected ? <div className="cs-studio-diff" role="region" tabIndex={0} aria-label="Working copy diff">
          {([['Base',base[selected]??''],['Working copy',text]] as const).map(([label,value])=><section key={label}><h2>{label}</h2><pre><Syntax text={value}/></pre></section>)}</div>
          : selected ? <div className="cs-editor">
            <pre aria-hidden="true" ref={pre}>{text.split('\n').map((line,i)=><Fragment key={i}><span className="cs-editor-line" data-match={problems.some(problem=>problem.filePath===selected&&problem.line===i+1)}><span>{i+1}</span><code><Syntax text={line}/></code></span>{'\n'}</Fragment>)}</pre>
            <textarea ref={editor} value={text} aria-label={`Edit ${selected}`} spellCheck={false} readOnly={!ready} tabIndex={ready?0:-1} wrap="off" onScroll={event=>{
              if(pre.current){pre.current.scrollTop=event.currentTarget.scrollTop;pre.current.scrollLeft=event.currentTarget.scrollLeft;}
            }} onChange={event=>{const value=event.currentTarget.value;if(value.length<=30000)editFile(selected,value);}} onKeyDown={event=>{
              if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();persist();}
            }}/>
          </div> : <p className="cs-core-message">Choose a file in the explorer to open its local working copy.</p>}
        <EnvironmentPanel key={JSON.stringify([runtime,metadata])} id={JSON.stringify([copyId,runtime,metadata])} metadata={metadata} simulateFailure={simulateFailure}
          onPhase={setEnvironmentPhase} />
        </div>
        {prepared&&<section className="cs-studio-preview cs-core-panel cs-account-form"><h2>Pull request preparation</h2>
          <label>Draft title<input value={draftTitle} maxLength={100} onChange={event=>setDraftTitle(event.currentTarget.value)}/></label>
          <label>Verification note<input value={draftNote} maxLength={300} onChange={event=>setDraftNote(event.currentTarget.value)}/></label>
          <p>{changed.length} changed files · {verification||'Tests not run'}. GitHub writes require a connected service.</p>
          <div className="cs-report-export"><button type="button" className="cs-button" onClick={async()=>{
            try{await navigator.clipboard.writeText(`${draftTitle}\n\n${draftNote}\n${verification}\n${changed.join('\n')}`);setRecord('Local pull request description copied.');}
            catch{setRecord('Clipboard unavailable.');}
          }}>Copy draft description</button><button type="button" className="cs-button" onClick={()=>setPrepared(false)}>Close preview</button></div></section>}
        {bottom && <input className="cs-studio-output-resize" type="range" min={100} max={350} value={bottomHeight} onChange={event=>setBottomHeight(Number(event.currentTarget.value))} aria-label="Terminal panel height"/>}
        <div className="cs-studio-output" data-expanded={bottom}>
          <div className="cs-studio-output-tabs">
            {(['Terminal','Problems','Tests','Output'] as const).map(label=><button type="button" key={label} aria-pressed={out===label&&bottom} onClick={()=>{setOut(label);setBottom(true);}}>{label}{label==='Problems'&&` ${problems.length}`}</button>)}
            <button type="button" aria-label={bottom?'Collapse bottom panel':'Expand bottom panel'} onClick={()=>setBottom(!bottom)}><PanelBottom size={14} aria-hidden="true"/></button>
          </div>
          {bottom&&<div className="cs-studio-output-content">
            {out==='Terminal'&&<><pre>{ready && `Environment ready · ${metadata} (simulated)\n`}{terminal.join('\n')}</pre><form onSubmit={event=>{event.preventDefault();submitCommand();}}>
              <label><span aria-hidden="true">{account.profile.username}@studio$</span><input aria-label="Simulated terminal command" disabled={!ready} value={command} onChange={event=>setCommand(event.currentTarget.value)} maxLength={120}/></label></form></>}
            {out==='Problems'&&(problems.length?<ul>{problems.map((problem,index)=><li key={problem.fingerprint+index}><button type="button" disabled={!ready} onClick={()=>goToLine(problem.filePath,problem.line)}>{problem.filePath}:{problem.line} · {getRule(problem.ruleId).name}</button></li>)}</ul>:<p>No configured rule matched this local text.</p>)}
            {out==='Tests'&&<p>{checking?'Running the local verification preview…':tests||'Simulated checks have not been run.'}</p>}
            {out==='Output'&&<><p>{record}</p>{report&&<p>Whole-copy preview · {report.filesScanned} files · {report.linesScanned} lines · {report.outcome.kind==='findings'?`${report.outcome.findings.length} matches`:report.outcome.kind==='clean'?'No rule matched':'Scan failed'}. This preview leaves the original scan and review decisions intact.</p>}</>}
          </div>}
        </div>
      </div>
      {assistant&&<aside className="cs-studio-assistant" aria-label="Studio Code Detective"><header className="cs-studio-character-header">
        <div><strong>Code Detective</strong><small>{assistantStatus}</small></div>
        <button type="button" className="cs-icon-button cs-studio-character-toggle" aria-expanded={expandedCharacter} aria-controls="cs-studio-character"
          aria-label={expandedCharacter?'Collapse character':'Expand character'} onClick={()=>setExpandedCharacter(value=>!value)}>
          {expandedCharacter?<ChevronUp size={15} aria-hidden="true"/>:<ChevronDown size={15} aria-hidden="true"/>}
        </button>
      </header>
        <div className="cs-studio-assistant-body">
          <div className="cs-studio-character-stage" id="cs-studio-character" hidden={!expandedCharacter}>
            <Character surface="studio" className="cs-studio-portrait" activity={contextCue}
              reduced={Boolean(account.prefs['reduce-workspace-motion'])}/>
          </div>
          <label>Working on</label><p>{rule.id} · {rule.name}</p><p>{rule.summary}</p>
          {evidence&&<Link className="cs-evidence-ref" to={findingHref(evidence.scan,evidence.fingerprint)}>Return to finding</Link>}
          <div className="cs-studio-actions">{evidence && <button className="cs-button" type="button" disabled={!ready} onClick={()=>goToLine(evidence.path,evidence.line)}>Go to line {evidence.line}</button>}
            {selected&&<button type="button" className="cs-button" disabled={!ready||Boolean(pendingProposal||draftingProposal)} onClick={()=>{
            if(!text.includes(rule.safer.before)){setRecord('The sample before line is absent from this file.');return;}
            const tracking=evidence??{scan:'',fingerprint:''};setDraftingProposal({repo,branch,path:selected,before:rule.safer.before,after:rule.safer.after,scan:tracking.scan,finding:tracking.fingerprint});
          }}>{draftingProposal?'Preparing proposal…':'Propose fix'}</button>} <button type="button" className="cs-button" onClick={persist}>Save buffer</button></div>
          {pendingProposal&&<section className="cs-studio-proposal"><h2>Review proposed edit</h2><code>{pendingProposal.path}</code><pre>{'− '+pendingProposal.before+'\n+ '+pendingProposal.after}</pre>
            <button type="button" className="cs-button" onClick={()=>{
              const path=pendingProposal.path;const original=files[path];
              if(!original?.includes(pendingProposal.before)){setRecord('The buffer changed. Review the current text before applying.');return;}
              checkpoint();editFile(path,original.replace(pendingProposal.before,pendingProposal.after));open(path);setProposal(undefined);
            }}>Apply to local buffer</button> <button type="button" onClick={()=>setProposal(undefined)}>Dismiss</button></section>}
          <section className="cs-studio-proposal"><h2>Verification</h2><p>{tests||'Tests not run'} · {report?'Preview scan recorded':'No preview scan yet'}</p><p>Review decisions stay with the original finding.</p>
            {verification&&<Link className="cs-button" to={`/app/detective?${context}${conversation?`&cid=${encodeURIComponent(conversation)}`:''}`}
              state={{verification,verificationOutcome,repo}}>Review verification in Detective</Link>}</section>
          {!!checkpoints.length&&<details><summary>Checkpoints</summary>{checkpoints.map(point=><button className="cs-button" key={point.name} type="button" onClick={()=>{if(dirty&&!replacing){setReplacing(true);setRecord('Unsaved edits exist. Select the checkpoint again to restore it.');return;}stopVerification();setEdited(point.files);setReplacing(false);setTests('');setCheckOutcome(undefined);setReport(undefined);setRecord('Checkpoint restored.');}}>Restore {point.name}</button>)}</details>}
          <details className="cs-studio-resize"><summary>Assistant width</summary><input aria-label="Assistant width" type="range" min={210} max={355} value={assistantWidth} onChange={event=>setAssistantWidth(Number(event.currentTarget.value))}/></details>
          <p role="status">{record}</p>
        </div>
        <footer><input value={prompt} onChange={event=>setPrompt(event.currentTarget.value)} aria-label="Ask about current file" placeholder="Ask about this file…" maxLength={500}/>
          <Link to={`/app/detective?${context}`} state={{prompt,repo}} aria-label="Open Detective with question"><ArrowUpRight size={16} aria-hidden="true"/></Link></footer>
      </aside>}
    </div>
    <footer className="cs-studio-status"><code>{branch}</code>{dirty && <span>Unsaved edits kept in this tab</span>}<span>{changed.length} modified</span><span>{problems.length} problems</span><span>{tests?'Tests previewed':'Tests not run'}</span><span>{runtime} · Simulated</span></footer>
  </div>;
  return <><section className="cs-studio-small"><CodeXml size={30} aria-hidden="true"/><h1>Studio needs a larger screen</h1>
      <p>Open the local IDE on a larger display to make room for the explorer, editor and Detective.</p>
      <Link to={evidence?findingHref(evidence.scan,evidence.fingerprint):'/app/repositories'} className="cs-button">{evidence?'Return to finding':'Browse repositories'}</Link></section>
    <div className="cs-studio-desktop"><h1 className="visually-hidden">CodeSentinel Studio</h1>{desktop}</div></>;
}

function EnvironmentPanel({id, metadata, simulateFailure, onPhase}: {id:string;metadata:string;simulateFailure:boolean;onPhase:(phase:string)=>void}) {
  const environment=useEnvironment(id,simulateFailure);
  useEffect(()=>onPhase(environment.phase),[environment.phase,onPhase]);
  if (environment.phase==='ready') return <button className="cs-studio-stop" type="button" onClick={environment.stop}>Stop environment</button>;
  const title=environment.phase==='starting'?'Starting your environment'
    :environment.phase==='resuming'?'Resuming your environment':environmentLabels[environment.phase];
  return <div className="cs-studio-environment">
    <section className="cs-environment-panel" aria-label={title}>
      <h2>{title}</h2><p>{metadata}</p>
      {(environment.running||environment.phase==='failed') && <ol aria-label="Startup stages">{stages.map((stage,index)=>{
        const done=index<environment.stage;
        const active=index===environment.stage;
        const Icon=done?Check:active&&environment.running?LoaderCircle:Circle;
        return <li key={stage} data-stage={done?'complete':active&&environment.running?'active':'pending'}
          aria-current={active&&environment.running?'step':undefined}><Icon size={13} aria-hidden="true"/><span>{stage}</span>
          <span className="visually-hidden">{done?'Completed':active&&environment.running?'Running':'Pending'}</span></li>;
      })}</ol>}
      {environment.phase==='failed'&&<p role="alert">The simulated working copy could not be prepared. Retry to start a new attempt.</p>}
      <footer><span>Isolated per developer. Simulated in this prototype.</span>
        {!environment.running && <button type="button" className="cs-button" onClick={environment.restart}>{environment.phase==='failed'?'Retry startup':'Start environment'}</button>}</footer>
      {environment.running && <button type="button" className="cs-environment-cancel" aria-label="Cancel" title="Cancel startup" onClick={environment.cancel}><X size={15} aria-hidden="true"/></button>}
    </section>
  </div>;
}
