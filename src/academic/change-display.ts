import type { DisplayLine } from '../app/workspace/fixture';

type Line=Omit<DisplayLine,'occurrences'>;
type Hunk={header:string;lines:Line[]};

/** Maps a bounded GitHub patch to display rows. Publication validates anchors independently. */
export function parseDisplayPatch(patch:string) {
  const hunks:Hunk[]=[];
  let active:Hunk|undefined;
  let old=0,next=0,oldRemaining=0,nextRemaining=0;
  for(const source of patch.replace(/\n$/,'').split('\n')){
    const header=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(source);
    if(header){
      if(oldRemaining||nextRemaining)return [];
      old=Number(header[1]);next=Number(header[3]);
      oldRemaining=Number(header[2]??1);nextRemaining=Number(header[4]??1);
      active={header:source,lines:[]};hunks.push(active);continue;
    }
    if(!active)continue;
    if(source==='\\ No newline at end of file')continue;
    const sign=source[0];
    if(sign!==' '&&sign!=='+'&&sign!=='-')return [];
    if(sign!=='+')oldRemaining--;
    if(sign!=='-')nextRemaining--;
    if(oldRemaining<0||nextRemaining<0)return [];
    active.lines.push({id:'change-'+hunks.length+'-'+active.lines.length,
      kind:sign==='+'?'add':sign==='-'?'del':'ctx',oldNo:sign==='+'?null:old++,
      newNo:sign==='-'?null:next++,displayText:source.slice(1)});
  }
  return oldRemaining||nextRemaining?[]:hunks;
}
