import type { FileDiff, PullRequest } from '../../data/fixtures';
import { isScannable, scanPullRequest } from '../../lib/scanner';
import type { FixturePull } from '../workspace/fixture';

export function snapshotFiles(pull: FixturePull | undefined, branch?:string) {
  if(!pull) return {};
  const base=branch===pull.pr.base;
  return Object.fromEntries(pull.files.filter(file=>file.eligible&&(!base||file.status!=='added')).map(file=>{
    const seen=new Map<number,string>();
    for(const hunk of file.hunks) for(const line of hunk.lines) {
      const number=base?line.oldNo:line.newNo;
      if(number!==null) seen.set(number,line.displayText);
    }
    const last=Math.max(0,...seen.keys());
    return [file.path,Array.from({length:last},(_,offset)=>seen.get(offset+1)??'').join('\n')];
  }));
}

export function scanWorkingCopy(pr: FixturePull['pr'], documents: Record<string,string>) {
  const files: FileDiff[] = Object.entries(documents).filter(([path])=>isScannable({path,status:'added'})).map(([path,text])=>{
    const lines=text.split('\n').map((line,index)=>({kind:'add' as const,oldNo:null,newNo:index+1,text:line}));
    return {path,status:'added',hunks:[{header:`@@ -0,0 +1,${lines.length} @@`,lines}],additions:lines.length,deletions:0};
  });
  const input: PullRequest = {...pr,files};
  return scanPullRequest(input);
}

export type ProposedEdit = { repo:string; branch:string; path:string; before:string; after:string; finding:string; scan:string };
