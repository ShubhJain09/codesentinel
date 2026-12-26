import { Fragment,type ReactNode } from 'react';
import { markdownHref } from '../../../shared/contributions';

function inline(text:string) {
  return text.split(/(!?\[[^\]\n]+\]\([^) \n]+\)|\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g).map((part,index)=>{
    const link=/^(!?)\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if(link){
      const href=markdownHref(link[3]!);
      if(href&&!link[1])return <a key={index} href={href} target="_blank" rel="noopener noreferrer">{link[2]}</a>;
      return <Fragment key={index}>{link[1]?'[Image: '+link[2]+']':part}</Fragment>;
    }
    if(part.startsWith('\x60')&&part.endsWith('\x60'))return <code key={index}>{part.slice(1,-1)}</code>;
    if(part.startsWith('**')&&part.endsWith('**'))return <strong key={index}>{part.slice(2,-2)}</strong>;
    if(part.startsWith('*')&&part.endsWith('*'))return <em key={index}>{part.slice(1,-1)}</em>;
    return <Fragment key={index}>{part}</Fragment>;
  });
}

export function ContributionMarkdown({body}: {body:string}) {
  const lines=body.split('\n');
  const blocks:ReactNode[]=[];
  const bullets=/^(?:[-*+]|\d+\.)\s+(.+)$/;
  for(let row=0;row<lines.length;row++){
    const line=lines[row]!;
    const key=row;
    if(!line.trim())continue;
    if(/^\s*(?:\x60{3,}|~{3,})/.test(line)){
      const code=[];
      while(row+1<lines.length&&!/^\s*(?:\x60{3,}|~{3,})/.test(lines[row+1]!))code.push(lines[++row]);
      if(row+1<lines.length)row++;
      blocks.push(<pre key={key}>{code.join('\n')}</pre>);continue;
    }
    const heading=/^(#{1,6}) (.+)$/.exec(line);
    if(heading){
      blocks.push(heading[1]!.length<=2?<h3 key={key}>{inline(heading[2]!)}</h3>:<h4 key={key}>{inline(heading[2]!)}</h4>);continue;
    }
    if(bullets.test(line)){
      const ordered=/^\d/.test(line);
      const items=[line.replace(bullets,'$1')];
      while(row+1<lines.length&&bullets.test(lines[row+1]!)&&/^\d/.test(lines[row+1]!)===ordered)items.push(lines[++row]!.replace(bullets,'$1'));
      const List=ordered?'ol':'ul';
      blocks.push(<List key={key}>{items.map((item,i)=><li key={i}>{inline(item)}</li>)}</List>);continue;
    }
    if(line.startsWith('> ')){blocks.push(<blockquote key={key}>{inline(line.slice(2))}</blockquote>);continue;}
    blocks.push(<p key={key}>{inline(line)}</p>);
  }
  return <div className="cs-contribution-markdown">{blocks.length?blocks:<p>The Markdown preview is empty.</p>}</div>;
}
