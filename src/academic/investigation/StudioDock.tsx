import { ChevronDown, ChevronUp, Files, Maximize2, PanelBottom, Sparkles, Terminal } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Character, CharacterMotionButton } from '../../app/character/Character';
import { type Activity } from '../../app/character/activity';
import { IconButton } from '../../app/workspace/foundation';
import '../../app/screens/tools-v21.css';
import './tool-docks.css';

export function StudioDock({tools,files,editor,output,assistant,status,revealAssistant=false}: {
  tools:ReactNode;files:ReactNode;editor:ReactNode;output?:ReactNode;assistant:ReactNode;status:ReactNode;revealAssistant?:boolean;
}) {
  const compact=window.matchMedia('(max-width: 949px)').matches;
  const [showFiles,setShowFiles]=useState(!compact);
  const [showAssistant,setShowAssistant]=useState(!compact||revealAssistant);
  const [showOutput,setShowOutput]=useState(true);
  const [fileWidth,setFileWidth]=useState(202);
  const [assistantWidth,setAssistantWidth]=useState(290);
  const [outputHeight,setOutputHeight]=useState(238);
  useEffect(()=>{if(revealAssistant)setShowAssistant(true);},[revealAssistant]);
  const focused=!showFiles&&!showAssistant;
  return <section className="cs-studio cs-connected-studio" aria-label="Studio workspace"
    data-files={showFiles} data-assistant={showAssistant}
    style={{'--studio-files':showFiles?fileWidth+'px':'0px','--studio-assistant':showAssistant?assistantWidth+'px':'0px',
      '--studio-output':outputHeight+'px'} as CSSProperties}>
    <header className="cs-studio-tools">
      <h1>CodeSentinel Studio</h1>{tools}
      <IconButton type="button" aria-label="Toggle focus mode" aria-pressed={focused} title="Toggle focus mode"
        onClick={()=>{setShowFiles(focused);setShowAssistant(focused);}}><Maximize2 size={15} aria-hidden="true"/></IconButton>
    </header>
    <div className="cs-studio-body">
      <nav className="cs-studio-rail" aria-label="Studio panels">
        <IconButton type="button" aria-label="Explorer" title="Explorer" aria-pressed={showFiles}
          aria-controls="cs-connected-studio-files" onClick={()=>setShowFiles(value=>!value)}><Files size={17} aria-hidden="true"/></IconButton>
        <IconButton type="button" aria-label="Terminal" title="Terminal" aria-pressed={showOutput}
          aria-controls="cs-connected-studio-output" onClick={()=>setShowOutput(value=>!value)}><Terminal size={17} aria-hidden="true"/></IconButton>
        <IconButton type="button" aria-label="Detective assistant" title="Detective assistant" aria-pressed={showAssistant}
          aria-controls="cs-connected-studio-assistant" onClick={()=>setShowAssistant(value=>!value)}><Sparkles size={17} aria-hidden="true"/></IconButton>
      </nav>
      <aside className="cs-studio-files" id="cs-connected-studio-files" aria-label="File explorer" hidden={!showFiles}>
        {files}
        <details className="cs-studio-resize cs-connected-dock-width"><summary>Explorer width</summary>
          <input aria-label="Explorer width" type="range" min={140} max={265} value={fileWidth} onChange={event=>setFileWidth(Number(event.currentTarget.value))}/>
        </details>
      </aside>
      <div className="cs-studio-center">
        {editor}
        {showOutput&&<input className="cs-studio-output-resize" type="range" min={150} max={350} value={outputHeight}
          aria-label="Terminal panel height" onChange={event=>setOutputHeight(Number(event.currentTarget.value))}/>}
        <div className="cs-studio-output" data-expanded={showOutput}>
          <div className="cs-studio-output-tabs">
            <button type="button" aria-pressed={showOutput} aria-controls="cs-connected-studio-output" onClick={()=>setShowOutput(true)}>Terminal</button>
            <button type="button" aria-label={showOutput?'Collapse bottom panel':'Expand bottom panel'} aria-expanded={showOutput}
              aria-controls="cs-connected-studio-output" onClick={()=>setShowOutput(value=>!value)}><PanelBottom size={14} aria-hidden="true"/></button>
          </div>
          <div id="cs-connected-studio-output" className="cs-studio-output-content" hidden={!showOutput}>
            {output??<p className="ws-muted">Open a completed scan to use the isolated runner.</p>}
          </div>
        </div>
      </div>
      <aside className="cs-studio-assistant" id="cs-connected-studio-assistant" aria-label="Studio Code Detective" hidden={!showAssistant}>
        {assistant}
        <details className="cs-studio-resize cs-connected-dock-width"><summary>Assistant width</summary>
          <input aria-label="Assistant width" type="range" min={220} max={350} value={assistantWidth} onChange={event=>setAssistantWidth(Number(event.currentTarget.value))}/>
        </details>
      </aside>
    </div>
    <footer className="cs-studio-status">{status}</footer>
  </section>;
}

export function StudioAssistant({activity,description,children}:{activity:Activity;description:string;children:ReactNode}) {
  const [collapsed,setCollapsed]=useState(false);
  const [paused,setPaused]=useState(false);
  return <>
    <header className="cs-studio-character-header"><div><strong>Code Detective</strong><small>{description}</small></div>
      <IconButton type="button" className="cs-studio-character-toggle" aria-expanded={!collapsed}
        aria-controls="cs-connected-studio-stage" aria-label={collapsed?'Expand character':'Collapse character'}
        onClick={()=>setCollapsed(value=>!value)}>{collapsed?<ChevronDown size={15} aria-hidden="true"/>:<ChevronUp size={15} aria-hidden="true"/>}</IconButton>
    </header>
    <div className="cs-studio-assistant-body">
      <div className="cs-studio-character-stage" id="cs-connected-studio-stage" hidden={collapsed}>
        {!collapsed&&<>
          <Character id="cs-connected-studio-model" surface="studio" className="cs-studio-portrait" activity={activity} paused={paused}/>
          <CharacterMotionButton controls="cs-connected-studio-model" paused={paused} onToggle={()=>setPaused(value=>!value)}/>
        </>}
      </div>
      {children}
    </div>
  </>;
}
