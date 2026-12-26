import { createHash } from 'node:crypto';
import type { GitHubSummary, Language, PullContext, PullOption } from '../shared/types.ts';
import { check, HttpError } from './security.ts';
import { MAX_SOURCE_BYTES, validSource } from './scanner.ts';

export const objectId=/^[a-f0-9]{40}$/;
const repoPattern=/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;
export const validRepo=(name:string)=>repoPattern.test(name)&&!['.','..'].includes(name.split('/')[1]??'');
const statusSet=new Set(['added','modified','renamed']);
export const filePath=(value:string)=>value.length<=240&&value.split('/').every(part=>/^[A-Za-z0-9_. -]{1,100}$/.test(part)&&part!=='.'&&part!=='..');
export const languageOf=(path:string):Language|null=>path.endsWith('.js')?'javascript':path.endsWith('.ts')?'typescript':path.endsWith('.py')?'python':null;
export type GitHubConfiguration = {token:string|undefined;allowed:ReadonlySet<string>};
type Reference={ref:string;sha:string;repo?:{full_name?:string}};
type GitHubPull={number:number;title:string;changed_files:number;base:Reference;head:Reference};
export type PatchFile={filename:string;sha:string;status:string;additions:number;deletions:number;patch?:string};

export function githubConfiguration(token:string|undefined, scope:string|undefined, publicRead=false):GitHubConfiguration|undefined {
  if((!token&&!publicRead)||!scope) return undefined;
  const allowed=new Set(scope.split(',').map(name=>name.trim().toLowerCase()).filter(validRepo));
  return allowed.size>0?{token,allowed}:undefined;
}

export function addedLines(file:PatchFile) {
  if(!file.patch||file.patch.length>130_000||!statusSet.has(file.status)||!filePath(file.filename)||!objectId.test(file.sha)
      ||!languageOf(file.filename)||file.additions<1||file.additions>800) return null;
  const result:number[]=[];
  let oldRemaining=0,newRemaining=0,line=0,removed=0,hunk=false;
  const record=file.patch.split('\n');
  if(record.at(-1)==='') record.pop();
  for(const text of record) {
    const header=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if(header) {
      if(oldRemaining!==0||newRemaining!==0||Number(header[3])<line) return null;
      oldRemaining=Number(header[2]??1);newRemaining=Number(header[4]??1);line=Number(header[3]);hunk=true;
      continue;
    }
    if(!hunk) return null;
    if(text==='\\ No newline at end of file') continue;
    if(text.startsWith('+')) { result.push(line++);newRemaining--; }
    else if(text.startsWith('-')) { removed++;oldRemaining--; }
    else if(text.startsWith(' ')) { line++;oldRemaining--;newRemaining--; }
    else return null;
    if(oldRemaining<0||newRemaining<0||line>801) return null;
  }
  return hunk&&oldRemaining===0&&newRemaining===0&&result.length===file.additions&&removed===file.deletions?result:null;
}

export function githubGet(token:string|undefined,transport:typeof fetch=fetch,deadline?:AbortSignal) {
  return async function get<T>(path:string) {
    check(path.startsWith('/')&&!path.startsWith('//'),500,'Invalid GitHub API path.');
    let response: Response;
    const timeout=AbortSignal.timeout(8_000);
    try {
      response=await transport('https://api.github.com'+path,{
        method:'GET',redirect:'error',signal:deadline?AbortSignal.any([deadline,timeout]):timeout,headers:{
          Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',
          ...(token?{Authorization:'Bearer '+token}:{}),
        },
      });
    } catch { throw new HttpError(502,'GitHub could not be reached. Try again.'); }
    if(!response.ok) {
      await response.body?.cancel().catch(()=>{});
      check(response.status!==429&&response.headers.get('x-ratelimit-remaining')!=='0'&&!response.headers.get('retry-after'),429,'GitHub rate limited this request. Try again later.');
      const status=response.status;
      throw new HttpError([401,403,404,451].includes(status)?status:502,status===401?'GitHub authorization expired. Reauthorize repository access.':
        status===404?'GitHub could not find this resource or it is outside the authorized scope.':
        'GitHub could not complete this read. Check the installation and its permissions.');
    }
    if(response.status===204)return {data:null as T,hasNext:false};
    const hasNext=/(?:^|[,;]\s*)rel="next"/.test(response.headers.get('link')??'');
    check(response.body,502,'GitHub returned an incomplete response.');
    const reader=response.body.getReader();
    let size=0;
    const parts:Buffer[]=[];
    try {
      while(true) {
        const chunk=await reader.read();
        if(chunk.done) break;
        size+=chunk.value.byteLength;
        check(size<=2*1024*1024,422,'GitHub response exceeds the evaluation limit.');
        parts.push(Buffer.from(chunk.value));
      }
      return {data:JSON.parse(Buffer.concat(parts).toString()) as T,hasNext};
    } catch(error) {
      if(error instanceof HttpError) throw error;
      throw new HttpError(502,'GitHub returned an incomplete response.');
    } finally { await reader.cancel().catch(()=>{}); }
  };
}

export const repoPath=(name:string)=>'/repos/'+name.split('/').map(encodeURIComponent).join('/');
export type RepositoryRead=<T>(path:string)=>Promise<T>;
type Identity={id?:number;full_name:string;private:boolean;default_branch:string;
  parent?:{full_name:string};source?:{full_name:string};archived?:boolean;disabled?:boolean;has_issues?:boolean;permissions?:{push?:boolean;pull?:boolean}};

export function githubReader(configuration:GitHubConfiguration,transport:typeof fetch=fetch) {
  const api=githubGet(configuration.token,transport);
  const open=(name:string)=>{
    check(validRepo(name)&&configuration.allowed.has(name.toLowerCase()),403,'This repository is outside the approved GitHub scope.');
    return repositoryReader(name,async <T>(path:string)=>{
      try{return (await api<T>(repoPath(name)+path)).data;}
      catch(error){
        if(error instanceof HttpError&&error.status===401)throw new HttpError(502,'The public GitHub fallback credential was rejected.');
        throw error;
      }
    });
  };
  return {
    verify:(name:string)=>Promise.resolve().then(()=>open(name).verify()),
    selection:(name:string,number:number)=>Promise.resolve().then(()=>open(name).selection(number)),
    file:(name:string,number:number,path:string,base:string,head:string)=>Promise.resolve().then(()=>open(name).file(number,path,base,head)),
    allowed:[...configuration.allowed].sort(),
  };
}

export function repositoryReader(name:string,get:RepositoryRead,authorizedId?:number) {
  async function verifyIdentity() {
    const repo=await get<Identity>('');
    check(typeof repo?.full_name==='string'&&repo.full_name.toLowerCase()===name.toLowerCase()
      &&(authorizedId===undefined?repo.private===false:repo.id===authorizedId),403,'The repository no longer matches the authorized GitHub scope.');
    return repo;
  }
  async function verify():Promise<GitHubSummary> {
    const repo=await verifyIdentity();
    const [pulls,branches]=await Promise.all([
      get<GitHubPull[]>('/pulls?state=open&per_page=30'),
      get<{name:string;commit:{sha:string}}[]>('/branches?per_page=20'),
    ]);
    return {name:repo.full_name,defaultBranch:repo.default_branch,
      branches:branches.filter(branch=>objectId.test(branch.commit.sha)).map(branch=>({name:branch.name,sha:branch.commit.sha})),
      pulls:pulls.map(pull=>({
      number:pull.number,title:pull.title.slice(0,160),baseRef:pull.base.ref,headRef:pull.head.ref,
    }))};
  }

  async function selection(number:number) {
    check(Number.isSafeInteger(number)&&number>0&&number<=1_000_000_000,400,'Select a valid pull request number.');
    const repo=await verifyIdentity();
    const pull=await get<GitHubPull>('/pulls/'+number);
    check(pull.number===number&&objectId.test(pull.base.sha)&&objectId.test(pull.head.sha)&&pull.base.repo?.full_name?.toLowerCase()===name.toLowerCase()
      &&Number.isSafeInteger(pull.changed_files)&&pull.changed_files<300,422,'The pull request is outside the supported comparison scope.');
    const comparison=await get<{files?:PatchFile[]}>('/compare/'+pull.base.sha+'...'+pull.head.sha+'?per_page=1');
    check(Array.isArray(comparison.files)&&comparison.files.length===pull.changed_files,422,'GitHub could not prove a complete pinned file inventory.');
    const option:PullOption={
      id:'github:'+name.toLowerCase()+'#'+number,origin:'github-pr',repository:repo.full_name,
      number,title:pull.title.slice(0,160),baseRef:pull.base.ref,headRef:pull.head.ref,baseRevision:pull.base.sha,headRevision:pull.head.sha,
      files:comparison.files.filter(file=>filePath(file.filename)).map(file=>({
        path:file.filename,language:addedLines(file)?languageOf(file.filename):null,additions:file.additions,
      })),
    };
    return {option,files:comparison.files};
  }

  async function file(number:number,path:string,base:string,head:string) {
    const {option,files}=await selection(number);
    check(option.baseRevision===base&&option.headRevision===head,409,'The pull request changed. Reopen its pinned file preview.');
    const item=files.find(file=>file.filename===path);
    const lines=item?addedLines(item):null;
    const language=languageOf(path);
    check(item&&lines&&language,422,'This file has an unsupported type or incomplete added-line patch.');
    const source=await pinnedSource(get,path,head,item.sha);
    check(lines.every(line=>line<=source.split('\n').length),422,'The GitHub source or patch failed integrity validation.');
    const {files:_,...context}=option;
    return {language,source,context:{...context,path,addedLines:lines} satisfies PullContext};
  }
  return {verifyIdentity,verify,selection,file};
}

export async function pinnedSource(get:RepositoryRead,path:string,revision:string,expectedBlob?:string) {
  check(filePath(path)&&objectId.test(revision),400,'Select a supported path and pinned revision.');
  const pinned=await get<{path:string;type:string;encoding:string;content:string;size:number;sha:string}>(
    '/contents/'+path.split('/').map(encodeURIComponent).join('/')+'?ref='+revision);
  check(pinned?.type==='file'&&pinned.path===path&&pinned.encoding==='base64'&&pinned.size<=MAX_SOURCE_BYTES
    &&objectId.test(pinned.sha)&&(!expectedBlob||pinned.sha===expectedBlob)&&typeof pinned.content==='string',422,'GitHub did not return the expected bounded source blob.');
  const bytes=Buffer.from(pinned.content,'base64');
  const calculated=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  const source=bytes.toString('utf8');
  check(bytes.length===pinned.size&&calculated===pinned.sha&&Buffer.from(source).equals(bytes)&&validSource(source),
    422,'The GitHub source failed integrity validation.');
  return source;
}
