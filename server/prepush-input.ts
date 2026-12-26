import {changeLimits,gitRevision,githubName,joinLines,safeBranch,safeChangePath,textLines,type ChangeFile,type ChangeSet,type DiffLine} from '../shared/prepush.ts';
import {redact} from './scanner.ts';
import {check} from './security.ts';

export function plainSource(value:unknown):value is string {
  return typeof value==='string'&&Buffer.byteLength(value)<=changeLimits.sourceBytes&&textLines(value).length<=changeLimits.lines
    &&!(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))&&Buffer.from(value).toString('utf8')===value;
}

function safeSnapshot(value:unknown):value is string|null {
  return value===null||plainSource(value)&&redact(value)===value;
}

export function validateChangeSet(input:unknown):ChangeSet {
  check(input&&typeof input==='object',400,'Choose a CodeSentinel Git export.');
  const data=input as Partial<ChangeSet>;
  check(data.version===1&&(data.source==='git'&&(data.mode==='staged'||data.mode==='worktree')||data.source==='patch'&&data.mode==='patch'),
    400,'The Git export version or mode is unsupported.');
  const optional=(text:unknown,predicate:(text:string)=>boolean):text is string|null=>text===null||typeof text==='string'&&predicate(text);
  check(optional(data.repository,value=>githubName.test(value)&&safeChangePath(value))
    &&optional(data.branch,safeBranch)&&optional(data.baseRef,safeBranch)
    &&optional(data.base,value=>gitRevision.test(value))&&optional(data.head,value=>gitRevision.test(value)),400,'The repository or revision metadata is invalid.');
  const names=(values:unknown)=>Array.isArray(values)&&values.length<=changeLimits.files*4&&
    values.every(path=>typeof path==='string'&&safeChangePath(path));
  check(names(data.staged)&&names(data.unstaged)&&Array.isArray(data.files)&&data.files.length>0&&data.files.length<=changeLimits.files,
    400,'Select up to 16 supported changed files for one review.');
  const seen=new Set<string>();
  let bytes=0;
  const files=data.files.map(item=>{
    check(item&&typeof item.path==='string'&&safeChangePath(item.path)&&optional(item.oldPath,safeChangePath),400,'A change path is unsupported or may contain credentials.');
    check(!item.oldPath||item.oldPath!==item.path&&item.before!==null&&item.after!==null,400,'A rename has invalid source or destination.');
    for(const path of [item.path,item.oldPath])if(path){
      const normalized=path.toLowerCase();
      check(!seen.has(normalized)&&![...seen].some(other=>other.startsWith(normalized+'/')||normalized.startsWith(other+'/')),
        400,'Review paths must be distinct and cannot contain a file-directory conflict.');
      seen.add(path.toLowerCase());
    }
    check(safeSnapshot(item.before)&&safeSnapshot(item.after),400,'A file exceeds the text limits or contains a secret-like value. Remove credentials before exporting.');
    check(item.before!==item.after||!!item.oldPath,400,'The export contains a file without changes.');
    bytes+=Buffer.byteLength(item.before??'')+Buffer.byteLength(item.after??'');
    return {path:item.path,oldPath:item.oldPath,before:item.before,after:item.after};
  });
  check(bytes<=changeLimits.bytes,413,'Selected snapshots exceed the 120 KiB review limit.');
  return {version:1,source:data.source,mode:data.mode,repository:data.repository,branch:data.branch,baseRef:data.baseRef,base:data.base,head:data.head,
    staged:data.staged!,unstaged:data.unstaged!,files};
}

type PatchSection={path:string;oldPath:string;mode:'add'|'delete'|'edit';rename:boolean;index?:string;body:string[]};
const patchHeading=/^diff --git (?:"a\/([^"]+)"|a\/(.+?)) (?:"b\/([^"]+)"|b\/(.+))$/;

export function patchSections(patch:unknown):PatchSection[] {
  check(typeof patch==='string'&&Buffer.byteLength(patch)<=changeLimits.bytes&&!patch.includes('\0'),400,'Choose a bounded UTF-8 Git patch.');
  const sections:PatchSection[]=[];
  let active:PatchSection|undefined;
  for(const line of patch.replace(/^\uFEFF/,'').split('\n')){
    if(line.startsWith('diff --git ')){
      const match=patchHeading.exec(line);
      check(match,400,'The patch contains an unsupported file header.');
      const oldPath=(match[1]??match[2])!,path=(match[3]??match[4])!;
      check(safeChangePath(oldPath)&&safeChangePath(path),400,'The patch contains a restricted or unsafe path.');
      check(sections.length<changeLimits.files,400,'Select a patch with up to 16 changed files.');
      active={oldPath,path,mode:'edit',rename:oldPath!==path,body:[]};sections.push(active);
    }else if(active){
      if(line.startsWith('new file mode ')){check(line==='new file mode 100644',400,'The patch contains an unsupported file mode.');active.mode='add';}
      else if(line.startsWith('deleted file mode ')){check(line==='deleted file mode 100644',400,'The patch contains an unsupported file mode.');active.mode='delete';}
      else if(/^(?:old mode|new mode|copy from|copy to|Binary files|GIT binary patch) /.test(line)||line==='GIT binary patch'){
        check(false,400,'Binary files, copies and mode changes are unsupported.');
      }else if(line.startsWith('index ')){
        check(/^index [a-f\d]+\.\.[a-f\d]+(?: 100644)?$/.test(line),400,'The patch contains unsupported Git objects.');
        active.index=line;
      }else if(line.startsWith('rename from ')||line.startsWith('rename to ')){
        const from=line.startsWith('rename from ');
        check(active.rename&&line.slice(from?12:10)===(from?active.oldPath:active.path),400,'The rename metadata does not match its paths.');
      }else if(!/^(?:dis)?similarity index \d{1,3}%$/.test(line))active.body.push(line);
    }else if(line.trim())check(false,400,'Choose a unified Git diff beginning with a diff --git header.');
  }
  check(sections.length,400,'The patch has no Git file changes.');
  return sections;
}

export function applyGitPatch(patch:unknown,baseSource?:(path:string)=>string|null|undefined):ChangeFile[] {
  return patchSections(patch).map(section=>{
    const {path,oldPath,mode,rename}=section;
    let before=mode==='add'?null:baseSource?.(oldPath);
    const lines=[...section.body];
    if(lines.at(-1)==='')lines.pop();
    if(!lines.length&&mode==='add'&&/^index 0+\.\.e69de29[a-f\d]*$/.test(section.index??''))
      return {path,oldPath:null,before:null,after:''};
    if(!lines.length&&mode==='delete'&&/^index e69de29[a-f\d]*\.\.0+$/.test(section.index??'')){
      check(before===undefined||before==='',409,'The patch does not match the selected empty base file.');
      return {path,oldPath:null,before:'',after:null};
    }
    if(!lines.length&&rename){
      check(typeof before==='string',409,'Use a Git export with an exact base for a rename.');
      return {path,oldPath,before,after:before};
    }
    const header=(line:string|undefined,side:string,expected:string|null)=>{
      if(expected===null)return line===side+' /dev/null';
      const name=side+' '+expected;
      return line===name||line===side+' "'+expected+'"'||line?.replace(/\t.*$/,'')===name;
    };
    check(header(lines.shift(),'---',mode==='add'?null:'a/'+oldPath)&&header(lines.shift(),'+++',mode==='delete'?null:'b/'+path),
      400,'The Git patch paths do not match its headers.');
    const hunks:{oldAt:number;newAt:number;old:DiffLine[];next:DiffLine[]}[]=[];
    while(lines.length) {
      const marker=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*$/.exec(lines.shift()??'');
      check(marker,400,'The Git patch has an invalid hunk header.');
      const oldCount=Number(marker[2]??1),newCount=Number(marker[4]??1);
      const oldAt=Number(marker[1])-(oldCount?1:0),newAt=Number(marker[3])-(newCount?1:0);
      check([oldAt,newAt,oldCount,newCount].every(value=>Number.isSafeInteger(value)&&value>=0&&value<=changeLimits.lines),400,'The patch hunk exceeds the supported range.');
      const old:DiffLine[]=[],next:DiffLine[]=[];
      while(lines.length&&!lines[0]!.startsWith('@@ ')){
        const line=lines.shift()!;
        check(/^[ +\-]/.test(line),400,'The Git patch contains an invalid hunk line.');
        const token={text:line.slice(1),newline:lines[0]!=='\\ No newline at end of file'};
        if(!token.newline)lines.shift();
        if(line[0]!=='+')old.push(token);
        if(line[0]!=='-')next.push(token);
      }
      check(old.length===oldCount&&next.length===newCount,400,'The Git patch hunk is incomplete.');
      hunks.push({oldAt,newAt,old,next});
    }
    check(hunks.length,400,'The Git patch contains no text hunks.');
    if(before===undefined&&mode==='delete'&&hunks.length===1&&hunks[0]!.oldAt===0)before=joinLines(hunks[0]!.old);
    check(before!==undefined,409,'Modified files need their exact base. Import this patch with the local CLI or select a matching saved review.');
    check(mode==='add'?before===null:typeof before==='string',409,'The patch does not match the selected base file.');
    const prior=textLines(before),output:DiffLine[]=[];
    let offset=0;
    for(const hunk of hunks) {
      check(hunk.oldAt>=offset&&hunk.oldAt+hunk.old.length<=prior.length,409,'The patch does not match the selected base revision.');
      output.push(...prior.slice(offset,hunk.oldAt));
      check(output.length===hunk.newAt&&hunk.old.every((line,i)=>line.text===prior[hunk.oldAt+i]?.text&&line.newline===prior[hunk.oldAt+i]?.newline),
        409,'The patch context differs from the selected base revision.');
      output.push(...hunk.next);offset=hunk.oldAt+hunk.old.length;
    }
    output.push(...prior.slice(offset));
    check(output.slice(0,-1).every(line=>line.newline)&&(mode!=='delete'||!output.length),400,'The Git patch creates invalid line endings or an incomplete deletion.');
    return {path,oldPath:rename?oldPath:null,before,after:mode==='delete'?null:joinLines(output)};
  });
}
