import { Bold, Code, Heading2, Italic, Link2, List, ListOrdered, Quote } from 'lucide-react';
import { useRef } from 'react';
import { ContributionMarkdown } from './ContributionMarkdown';

const formatting=[
  {label:'Heading',icon:Heading2,before:'## ',after:'',example:'Heading',line:true},
  {label:'Bold',icon:Bold,before:'**',after:'**',example:'bold text',line:false},
  {label:'Italic',icon:Italic,before:'*',after:'*',example:'emphasis',line:false},
  {label:'Inline code',icon:Code,before:'\x60',after:'\x60',example:'code',line:false},
  {label:'Link',icon:Link2,before:'[',after:'](https://)',example:'Link text',line:false},
  {label:'List item',icon:List,before:'- ',after:'',example:'List item',line:true},
  {label:'Numbered list item',icon:ListOrdered,before:'1. ',after:'',example:'List item',line:true},
  {label:'Quote',icon:Quote,before:'> ',after:'',example:'Quote',line:true},
] as const;

export function MarkdownEditor({label,body,preview,setPreview,onChange,placeholder}: {
  label:string;body:string;preview:boolean;setPreview:(active:boolean)=>void;onChange:(body:string)=>void;placeholder:string;
}) {
  const field=useRef<HTMLTextAreaElement>(null);
  function format(action:typeof formatting[number]) {
    const editor=field.current;
    if(!editor)return;
    const {selectionStart:start,selectionEnd:end}=editor;
    const selected=body.slice(start,end)||action.example;
    const prefix=action.line&&start>0&&body[start-1]!=='\n'?'\n'+action.before:action.before;
    const next=body.slice(0,start)+prefix+selected+action.after+body.slice(end);
    if(next.length>18000)return;
    onChange(next);
    requestAnimationFrame(()=>{
      editor.focus();
      editor.setSelectionRange(start+prefix.length,start+prefix.length+selected.length);
    });
  }
  return <div className="cs-markdown-composer">
    <span>{label}</span>
    <div className="cs-markdown-surface">
      <div className="cs-markdown-toolbar">
        <div className="cs-change-tabs" role="group" aria-label="Markdown editor mode">
          <button type="button" className="cs-button" aria-pressed={!preview} onClick={()=>setPreview(false)}>Write</button>
          <button type="button" className="cs-button" aria-pressed={preview} onClick={()=>setPreview(true)}>Preview</button>
        </div>
        {!preview&&<div className="cs-markdown-format" role="group" aria-label="Markdown formatting">
          {formatting.map(action=><button key={action.label} type="button" title={action.label} aria-label={action.label}
            onClick={()=>format(action)}><action.icon size={15} aria-hidden="true"/></button>)}
        </div>}
      </div>
      {preview?<div className="cs-markdown-preview" aria-label="Safe Markdown preview"><ContributionMarkdown body={body}/></div>:
        <textarea ref={field} aria-label={label} className="cs-contribution-text" value={body} maxLength={18000}
          onChange={event=>onChange(event.currentTarget.value)} placeholder={placeholder}/>}
    </div>
  </div>;
}
