import type {GitHubAppRepository} from './github-app.ts';
import {filePath,languageOf,objectId,pinnedSource} from './github.ts';
import {redact} from './scanner.ts';
import {check,HttpError} from './security.ts';

type Node={path:string;type:string;size:number};
type Person={login?:string};
type Pull={number:number;title:string;draft:boolean;state:string;merged_at?:string|null;user?:Person|null;base:{ref:string};head:{ref:string}};
type Issue={number:number;title:string;state:string;user:Person;pull_request?:unknown};
type Commit={sha:string;commit:{message:string;author?:{name:string;date:string}}};
const text=(value:string|undefined,max:number)=>redact(value??'').slice(0,max);

export async function browseGitHub(repo:Pick<GitHubAppRepository,'repo'|'info'|'page'|'get'|'reader'|'branch'>,query:URLSearchParams) {
  const view=query.get('view')??'details';
  const page=Number(query.get('page')??'1');
  check(Number.isSafeInteger(page)&&page>=1&&page<=25,400,'Choose a supported page.');
  const paging='per_page=25&page='+page;
  const state=query.get('state')??'open';
  check(state==='open'||state==='closed'||state==='all',400,'Choose open, closed or all activity.');
  const ref=query.get('ref')??repo.repo.defaultBranch;
  if(view==='details')return {...repo.repo,parent:repo.info.parent?.full_name??null,upstream:repo.info.source?.full_name??null};
  if(view==='branches') {
    const {data,hasNext}=await repo.page<{name:string;commit:{sha:string};protected:boolean}[]>('/branches?'+paging);
    return {items:data.filter(item=>objectId.test(item.commit.sha)).map(item=>({name:item.name,sha:item.commit.sha,protected:item.protected===true})),hasNext};
  }
  if(view==='commits') {
    const revision=await repo.branch(ref);
    if(query.has('revision'))check(query.get('revision')===revision,409,'The branch changed. Refresh its pinned commit history.');
    const {data,hasNext}=await repo.page<Commit[]>('/commits?'+paging+'&sha='+revision);
    return {items:data.map(item=>({sha:item.sha,title:text(item.commit.message,500),author:text(item.commit.author?.name,120),date:item.commit.author?.date??null})),
      hasNext,revision};
  }
  if(view==='pulls') {
    const {data,hasNext}=await repo.page<Pull[]>('/pulls?'+paging+'&state='+state);
    return {items:data.map(item=>({number:item.number,title:text(item.title,200),draft:item.draft===true,state:item.merged_at?'merged':item.state,
      author:item.user?.login??null,baseRef:item.base.ref,headRef:item.head.ref})),hasNext};
  }
  if(view==='issues') {
    const {data,hasNext}=await repo.page<Issue[]>('/issues?'+paging+'&state='+state);
    return {items:data.filter(item=>!item.pull_request).map(item=>({number:item.number,title:text(item.title,200),state:item.state,author:item.user?.login??null})),hasNext};
  }
  if(view==='contributors') {
    const {data,hasNext}=await repo.page<{login:string;contributions:number}[]>('/contributors?'+paging);
    return {items:(data??[]).map(item=>({login:item.login,contributions:item.contributions})),hasNext};
  }
  if(view==='issues-detail'||view==='pulls-detail') {
    const number=Number(query.get('number'));
    check(Number.isSafeInteger(number)&&number>=1&&number<=1_000_000_000,400,'Select a valid GitHub item.');
    const kind=view==='issues-detail'?'issues':'pulls';
    const item=await repo.get<{number:number;title:string;body:string|null;state:string;draft?:boolean;user:Person;pull_request?:unknown}>('/'+kind+'/'+number);
    check(item?.number===number&&(kind!=='issues'||!item.pull_request),404,'GitHub item not found.');
    return {number,title:text(item.title,200),body:text(item.body??'',20000),state:item.state,draft:item.draft===true,author:item.user?.login??null};
  }
  if(view==='pull-preview')return (await repo.reader.selection(Number(query.get('number')))).option;
  if(view==='pull-diff') {
    const number=Number(query.get('number'));
    const {option,files}=await repo.reader.selection(number);
    check(query.get('base')===option.baseRevision&&query.get('head')===option.headRevision,409,'The pull request changed. Refresh its pinned preview.');
    const selected=files.find(item=>item.filename===query.get('path'));
    check(selected&&filePath(selected.filename),404,'Changed file not found.');
    return {diff:selected.patch&&selected.patch.length<=130000?redact(selected.patch):null,additions:selected.additions,deletions:selected.deletions};
  }
  if(view==='files') {
    const path=query.get('path')??'';
    check(!path||filePath(path),400,'Select a supported directory path.');
    const revision=await repo.branch(ref);
    if(query.has('revision'))check(query.get('revision')===revision,409,'The branch changed. Refresh its pinned file list.');
    const parts=path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    const entries=await repo.get<Node[]>('/contents'+(parts?'/'+parts:'')+'?ref='+revision);
    check(Array.isArray(entries),422,'GitHub did not return a bounded directory listing.');
    const supported=entries.filter(item=>filePath(item.path)&&(item.type==='dir'||item.type==='file'));
    return {revision,path,truncated:entries.length>=1000||supported.length>250,
      items:supported.slice(0,250).map(item=>({path:item.path,directory:item.type==='dir',language:item.type==='file'&&item.size<=32*1024?languageOf(item.path):null}))};
  }
  if(view==='source') {
    const revision=query.get('revision')??'';
    const path=query.get('path')??'';
    const language=languageOf(path);
    check(language&&filePath(path)&&objectId.test(revision),400,'Select a supported file and pinned branch revision.');
    check(await repo.branch(ref)===revision,409,'The branch changed. Refresh its pinned file list.');
    return {path,revision,language,source:redact(await pinnedSource(repo.get,path,revision))};
  }
  if(view==='guides') {
    const revision=await repo.branch(repo.repo.defaultBranch);
    const missing=(error:unknown)=>{
      if(error instanceof HttpError&&error.status===404)return null;
      throw error;
    };
    const directories=['.github/ISSUE_TEMPLATE','.github/PULL_REQUEST_TEMPLATE'];
    const lists=await Promise.all(directories.map(directory=>repo.get<Node[]>('/contents/'+directory+'?ref='+revision).catch(missing)));
    const paths=['CONTRIBUTING.md','.github/CONTRIBUTING.md','docs/CONTRIBUTING.md','PULL_REQUEST_TEMPLATE.md',
      '.github/PULL_REQUEST_TEMPLATE.md','docs/PULL_REQUEST_TEMPLATE.md',
      'pull_request_template.md','.github/pull_request_template.md','docs/pull_request_template.md',...lists.flatMap((list,i)=>
        Array.isArray(list)?list.filter(item=>item.type==='file'&&item.path.startsWith(directories[i]!+'/')&&filePath(item.path)
          &&/\.(md|ya?ml)$/i.test(item.path)).slice(0,6).map(item=>item.path):[])];
    const documents=await Promise.all([...new Set(paths)].map(async path=>{
      try { return {path,text:text(await pinnedSource(repo.get,path,revision),16000)}; }
      catch(error) {
        if(error instanceof HttpError&&[404,422].includes(error.status))return null;
        throw error;
      }
    }));
    const issueFiles=lists[0]?.filter(item=>item.type==='file'&&/\.(md|ya?ml)$/i.test(item.path))??[];
    return {revision,documents:documents.filter(item=>item!==null),
      restrictiveIssues:issueFiles.some(item=>/\.ya?ml$/i.test(item.path))||issueFiles.length>6};
  }
  throw new HttpError(400,'Choose a supported GitHub view.');
}
