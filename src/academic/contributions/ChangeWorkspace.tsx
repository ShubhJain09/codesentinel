import { useMemo, useState } from 'react';
import { FileCode, Folder, GitCommitHorizontal, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react';
import { DiffStat, DiffView, Syntax } from '../../app/workspace/Evidence';
import { SearchField } from '../../app/workspace/ui';
import type { DisplayHunk, DisplayLine } from '../../app/workspace/fixture';
import { parseDisplayPatch } from '../change-display';

type File = {path:string;state?:string;added?:number;removed?:number;reviewed?:boolean};
type Node = {name:string;path:string;files:File[];folders:Map<string,Node>};
const node=(name:string,path:string):Node=>({name,path,files:[],folders:new Map()});
const stateLetters:Record<string,string>={added:'A',modified:'M',removed:'D',deleted:'D',renamed:'R'};

function listTree(files:readonly File[]) {
  const root=node('','');
  for(const file of files){
    let current=root;
    for(const part of file.path.split('/').slice(0,-1)){
      const next=current.folders.get(part)??node(part,current.path+part+'/');
      current.folders.set(part,next);
      current=next;
    }
    current.files.push(file);
  }
  return root;
}

export function ChangeNavigator({files,path,onChange}: {files:readonly File[];path:string;onChange:(path:string)=>void}) {
  const [search,setSearch]=useState('');
  const filtered=files.filter(file=>file.path.toLowerCase().includes(search.trim().toLowerCase()));
  const tree=listTree(filtered);
  function render(folder:Node){
    return <ul>{[...folder.folders.values()].map(item=><li key={item.path}>
      <details open><summary><Folder size={14} aria-hidden="true"/>{item.name}</summary>{render(item)}</details>
    </li>)}{folder.files.map(file=><li key={file.path}>
      <button type="button" aria-current={path===file.path?'true':undefined} title={file.path} onClick={()=>onChange(file.path)}>
        <FileCode size={14} aria-hidden="true"/><span>{file.path.split('/').at(-1)}</span>
        {file.reviewed&&<small>Reviewed</small>}
        {file.state&&Object.hasOwn(stateLetters,file.state)&&<small data-file-state={file.state} aria-label={file.state}>{stateLetters[file.state]}</small>}
      </button>
    </li>)}</ul>;
  }
  return <aside className="cs-change-files" aria-label="Changed files">
    <SearchField label="Search changed files" placeholder="Search files…" value={search} onChange={setSearch}/>
    <nav className="cs-change-tree" aria-label="Changed-file navigation">
      {filtered.length?render(tree):<p>No files match this search.</p>}
    </nav>
  </aside>;
}

export function PatchEvidence({path,patch,added,removed,status,annotations=[],findingHref}: {
  path:string;patch:string;added:number;removed:number;status?:string|undefined;
  annotations?:readonly {id:string;title:string;line:number}[];findingHref?:((id:string)=>string)|undefined;
}) {
  const [split,setSplit]=useState(false);
  const parsed=useMemo(()=>parseDisplayPatch(patch),[patch]);
  if(!parsed.length)return <pre className="cs-academic-code" tabIndex={0} aria-label={'Diff for '+path}>{patch}</pre>;
  const hunks:DisplayHunk[]=parsed.map(hunk=>({header:hunk.header,lines:hunk.lines.map((line):DisplayLine=>({
    ...line,occurrences:line.kind==='add'?annotations.filter(item=>item.line===line.newNo).map(item=>({id:item.id,title:item.title,ranges:[]})):[],
  }))}));
  return <>
    <div className="cs-change-modes" role="group" aria-label="Diff layout">
      <button className="cs-button" type="button" aria-pressed={!split} onClick={()=>setSplit(false)}>Unified diff</button>
      <button className="cs-button" type="button" aria-pressed={split} onClick={()=>setSplit(true)}>Side-by-side diff</button>
    </div>
    {split?<section className="ws-code-card" aria-label={'Split diff for '+path}>
      <header className="ws-code-head"><strong>{path}</strong><DiffStat additions={added} deletions={removed}/></header>
      <div className="cs-prepush-split cs-change-split" role="region" tabIndex={0} aria-label="Side-by-side diff">
        {(['Base','Head'] as const).map(side=><div key={side} className="cs-change-split-side"><h4>{side}</h4>
          <pre>{parsed.flatMap(hunk=>[<span key={hunk.lines[0]?.id+'-hunk'} className="cs-change-hunk">{hunk.header}{'\n'}</span>,
            ...hunk.lines.map(line=>{const no=side==='Base'?line.oldNo:line.newNo;
              return <span key={line.id} className={no===null?'':('ws-line-'+line.kind)}>{no??' '}{'  '}
                {no!==null&&<Syntax text={line.displayText}/>}{'\n'}</span>;})])}</pre>
        </div>)}
      </div>
    </section>:<DiffView path={path} status={status??''} additions={added} deletions={removed} hunks={hunks} {...(findingHref?{findingHref}:{})}/>}
  </>;
}

export function RevisionLabel({revision}: {revision:string}) {
  return <code title={revision}>{revision.slice(0,12)}</code>;
}

export function PullState({state}: {state:string}) {
  const Icon=state==='draft'?GitPullRequestDraft:state==='merged'?GitMerge:state==='closed'?GitPullRequestClosed:GitPullRequest;
  const label={draft:'Draft',closed:'Closed',merged:'Merged',open:'Open'}[state];
  return label?<span className="cs-core-tag cs-git-state" data-state={state}><Icon size={14} aria-hidden="true"/>{label}</span>:null;
}

export function ChangeSummary({files,added,removed,partial,commits}: {files:number;added:number;removed:number;partial:boolean;commits:number}) {
  return <div className="cs-change-summary">
    <strong>{files}{partial?'+':''} changed {files===1?'file':'files'}</strong>
    <span><GitCommitHorizontal size={16} aria-hidden="true"/>{commits}{partial?'+':''} {commits===1?'commit':'commits'}</span>
    <DiffStat additions={added} deletions={removed}/>
  </div>;
}
