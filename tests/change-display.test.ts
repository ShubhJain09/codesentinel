import { describe,expect,it } from 'vitest';
import { parseDisplayPatch } from '../src/academic/change-display';

describe('revision-pinned change display',()=>{
  it('retains old and new line numbers across context, insertions and deletions',()=>{
    const [first,second]=parseDisplayPatch('@@ -4,2 +5,2 @@\n-old\n+new\n context\n@@ -12,0 +19,1 @@\n+tail');
    expect(first?.lines.map(line=>[line.kind,line.oldNo,line.newNo,line.displayText])).toEqual([
      ['del',4,null,'old'],['add',null,5,'new'],['ctx',5,6,'context'],
    ]);
    expect(second?.lines[0]).toMatchObject({oldNo:null,newNo:19,displayText:'tail'});
  });

  it('does not assign line numbers to truncated or excess patch rows',()=>{
    expect(parseDisplayPatch('@@ -3,2 +4 @@\n-only one old line\n+new')).toEqual([]);
    expect(parseDisplayPatch('@@ -3,0 +4 @@\n+new\n extra line')).toEqual([]);
  });
});
