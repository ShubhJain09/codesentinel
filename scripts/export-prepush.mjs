import {constants,closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {changeLimits,gitRevision,githubName,safeBranch,safeChangePath} from '../shared/prepush.ts';
import {applyGitPatch,patchSections,plainSource,validateChangeSet} from '../server/prepush-input.ts';

const options={repo:{type:'string'},base:{type:'string'},mode:{type:'string'},remote:{type:'string'},
  include:{type:'string',multiple:true},file:{type:'string',multiple:true},patch:{type:'string'}};
function requireChoice(condition,message){if(!condition)throw new Error(message);}
function exportChanges(){
  const {values}=parseArgs({options});
  requireChoice(values.repo,'Pass --repo with the exact local Git repository root.');
  const root=realpathSync(resolve(values.repo));
  const env={PATH:process.env.PATH,LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'};
  function git(args,optional=false){
    const process=spawnSync('git',['--no-optional-locks','--literal-pathspecs','-c','core.fsmonitor=false',
      '-c','core.hooksPath=/dev/null','-C',root,...args],{env,timeout:6500,maxBuffer:512*1024});
    if(optional&&process.status===1&&!process.error)return null;
    requireChoice(process.status===0&&!process.error,'A bounded local Git read failed. Check the repository, selected base and file sizes.');
    return process.stdout;
  }
  const text=(args,optional)=>git(args,optional)?.toString('utf8').trim()??null;
  requireChoice(realpathSync(text(['rev-parse','--show-toplevel'])??'.')===root&&text(['rev-parse','--is-inside-work-tree'])==='true',
    'Select the repository root explicitly.');
  const ref=values.base??'HEAD',mode=values.mode??'worktree',remote=values.remote??'origin';
  requireChoice(safeBranch(ref)&&(mode==='staged'||mode==='worktree')&&/^[A-Za-z0-9_-]{1,30}$/.test(remote),'Use a supported base, remote and export mode.');
  const base=text(['rev-parse','--verify','--end-of-options',ref+'^{commit}']);
  const head=text(['rev-parse','--verify','HEAD^{commit}']);
  const branch=text(['symbolic-ref','--quiet','--short','HEAD'],true);
  requireChoice(gitRevision.test(base??'')&&gitRevision.test(head??''),'The selected Git base does not resolve to a SHA-1 commit.');
  const origin=text(['config','--local','--get','remote.'+remote+'.url'],true);
  const upstream=origin&&/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(origin)?.[1];
  const repository=upstream&&githubName.test(upstream)&&safeChangePath(upstream)?upstream:null;
  requireChoice(!origin||repository,'The selected remote must be a GitHub repository URL without embedded credentials.');
  const pathspec=values.file??[],include=values.include??[];
  requireChoice(pathspec.length<=16&&include.length<=16&&[...pathspec,...include].every(safeChangePath),'Choose supported repository-relative paths.');
  const diff=(extra,paths=pathspec)=>git(['diff','--name-status','-z','-M','--no-ext-diff','--no-textconv',
    '--ignore-submodules=all',...extra,'--',...paths]).toString('utf8').split('\0').filter(Boolean);
  function changed(tokens){
    const result=[];
    for(let i=0;i<tokens.length;){
      const status=tokens[i++], first=tokens[i++], renamed=status?.startsWith('R');
      const path=renamed?tokens[i++]:first;
      if(path&&first&&safeChangePath(path)&&safeChangePath(first))result.push({path,oldPath:renamed?first:null,status});
      else if(pathspec.length)throw new Error('A selected change path is unsupported or may contain credentials.');
    }
    return result;
  }
  function blob(entry,path){
    requireChoice(entry.length<=1,'The selected path is ambiguous or unmerged.');
    if(!entry.length)return null;
    const match=/^100644 (?:blob )?([a-f0-9]{40})(?: 0)?\t(.+)$/.exec(entry[0]);
    requireChoice(match&&match[2]===path,'Only regular mode-100644 Git text files are supported.');
    const size=Number(text(['cat-file','-s',match[1]]));
    requireChoice(Number.isSafeInteger(size)&&size<=changeLimits.sourceBytes,'The selected Git blob exceeds 32 KiB.');
    const bytes=git(['cat-file','blob',match[1]]);
    const source=bytes.toString('utf8');
    requireChoice(Buffer.from(source).equals(bytes)&&plainSource(source),'The selected Git blob is not supported UTF-8 text.');
    return source;
  }
  const selectedBase=path=>blob(git(['ls-tree','-z',base,'--',path]).toString('utf8').split('\0').filter(Boolean),path);
  const indexed=path=>blob(git(['ls-files','--stage','-z','--',path]).toString('utf8').split('\0').filter(Boolean),path);
  const snapshot=(path,limit,inside=false)=>{
    const stat=lstatSync(path);
    requireChoice(stat.isFile()&&stat.nlink===1&&(!inside||realpathSync(path)===path),'Symlinks, hardlinks and paths outside the selected checkout are unsupported.');
    const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const opened=fstatSync(fd);
      requireChoice(opened.isFile()&&opened.nlink===1&&opened.ino===stat.ino&&opened.dev===stat.dev&&opened.size<=limit&&
        (!inside||realpathSync(path)===path&&!(opened.mode&0o111)),'The selected file changed or is not supported.');
      const buffer=Buffer.alloc(limit+1);
      let count=0;
      while(count<=limit){const length=readSync(fd,buffer,count,limit+1-count,null);if(!length)break;count+=length;}
      requireChoice(count<=limit,'The selected file exceeds its size limit.');
      const bytes=buffer.subarray(0,count),result=bytes.toString('utf8');
      requireChoice(Buffer.from(result).equals(bytes),'The selected file is not valid UTF-8.');
      return result;
    }finally{closeSync(fd);}
  };
  const staged=changed(diff(['--cached','HEAD'])).map(file=>file.path).slice(0,64);
  const unstaged=changed(diff([])).map(file=>file.path).slice(0,64);
  const fingerprints=()=>[text(['rev-parse','HEAD']),git(['ls-files','--stage','-z','--',...pathspec]).toString('base64')];
  const first=fingerprints();
  let files;
  if(values.patch){
    const patch=snapshot(resolve(values.patch),changeLimits.bytes);
    const bases=new Map(patchSections(patch).map(section=>[section.oldPath,selectedBase(section.oldPath)]));
    files=applyGitPatch(patch,path=>bases.get(path));
  }else{
    requireChoice(mode==='worktree'||!include.length,'Explicit untracked files require worktree mode.');
    const input=changed(diff(mode==='staged'?['--cached',base]:[base]));
    requireChoice(input.length+include.length<=changeLimits.files,'Select up to 16 paths using --file and --include.');
    files=input.map(({path,oldPath,status})=>{
      requireChoice(/^(?:[AMD]|R\d{1,3})$/.test(status),'The selection contains a mode change, conflict or unsupported Git status.');
      const prior=selectedBase(oldPath??path);
      const after=status==='D'?null:mode==='staged'?indexed(path):snapshot(resolve(root,path),changeLimits.sourceBytes,true);
      if(status!=='D')indexed(path); // Reject tracked links, executable files and unmerged index entries even in worktree mode.
      return {path,oldPath,before:prior,after};
    });
    for(const path of include){
      const answer=git(['ls-files','--others','--exclude-standard','-z','--',path]).toString('utf8');
      requireChoice(answer===path+'\0'&&!files.some(file=>file.path===path),'An explicitly selected untracked file is ignored, tracked, missing or unsafe.');
      const after=snapshot(resolve(root,path),changeLimits.sourceBytes,true);
      const rename=files.filter(file=>file.after===null&&file.before===after);
      if(rename.length===1){
        const prior=rename[0];
        prior.oldPath=prior.path;prior.path=path;prior.after=after;
      }else files.push({path,oldPath:null,before:null,after});
    }
  }
  requireChoice(JSON.stringify(first)===JSON.stringify(fingerprints()),'HEAD or the index changed during export. Export the intended revision again.');
  return validateChangeSet({version:1,source:values.patch?'patch':'git',mode:values.patch?'patch':mode,repository,branch,
    baseRef:ref,base,head,staged,unstaged,files});
}
try{process.stdout.write(JSON.stringify(exportChanges())+'\n');}
catch(error){
  const message=error instanceof Error&&!('code' in error)?error.message:'Could not read the explicitly selected local files.';
  process.stderr.write(message+'\n');process.exitCode=1;
}
