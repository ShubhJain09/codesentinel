import { browseGitHub } from './github-browse.ts';
import type { GitHubAppRepository } from './github-app.ts';
import { filePath,githubGet,objectId,repoPath,repositoryReader,validRepo,type PatchFile } from './github.ts';
import { safeBranch } from '../shared/prepush.ts';
import type { Comparison,ContributionInput,InlineComment,IssueForm,Related,Research } from '../shared/contributions.ts';
import { redact } from './scanner.ts';
import { check } from './security.ts';

export type ContributionRepo = Pick<GitHubAppRepository,'repo'|'info'|'page'|'get'|'reader'|'branch'> &
  Partial<Pick<GitHubAppRepository,'actor'|'grant'|'contributionPermission'|'writeContribution'|'publicationRevision'>>;
export type Ref={ref:string;sha:string;repo?:{full_name:string;id:number}|null};
export type Pull={number:number;title:string;body?:string;state:string;draft:boolean;merged?:boolean;user?:{login:string};base:Ref;head:Ref};
type Commit={sha:string;commit?:{message:string};author?:{login?:string}};
type Compared={base_commit:{sha:string};ahead_by:number;files?:PatchFile[];commits:Commit[]};
const site=(name:string)=>'https://github.com/'+name;
export const itemNumber=(value:unknown):value is number=>typeof value==='number'&&Number.isInteger(value)&&value>0&&value<=1_000_000_000;
const sameName=(a:string|undefined,b:string)=>a?.toLowerCase()===b.toLowerCase();

export async function publicTarget(name:string,transport:typeof fetch=fetch):Promise<ContributionRepo> {
  check(validRepo(name),400,'Enter a public GitHub repository as owner/name.');
  const api=githubGet(undefined,transport,AbortSignal.timeout(15_000));
  const page=<T>(path:string)=>api<T>(repoPath(name)+path);
  const get=<T>(path:string)=>page<T>(path).then(result=>result.data);
  const reader=repositoryReader(name,get);
  const info=await reader.verifyIdentity();
  check(Number.isSafeInteger(info.id)&&typeof info.default_branch==='string',502,'GitHub returned incomplete repository metadata.');
  const branch=async (name:string)=>{
    check(safeBranch(name),400,'Choose a supported branch name.');
    const value=await get<{name:string;commit:{sha:string}}>('/branches/'+encodeURIComponent(name));
    check(value.name===name&&objectId.test(value.commit?.sha),422,'GitHub did not confirm an exact branch revision.');
    return value.commit.sha;
  };
  return {repo:{id:info.id!,name:info.full_name,description:'',visibility:'public',defaultBranch:info.default_branch,fork:!!info.parent},
    info,page,get,reader,branch};
}

export async function exactPull(repo:ContributionRepo,number:number) {
  check(itemNumber(number),400,'Choose a GitHub pull request number.');
  const pull=await repo.get<Pull>('/pulls/'+number);
  check(pull?.number===number&&pull.base?.repo?.id===repo.repo.id&&objectId.test(pull.base.sha)&&objectId.test(pull.head?.sha)
    &&validRepo(pull.head.repo?.full_name??''),422,'GitHub could not verify the pull request and both revisions.');
  return pull;
}

export async function compare(repo:ContributionRepo,headRepo:ContributionRepo,draft:ContributionInput) {
  const review=draft.kind==='review';
  const pull=review?await exactPull(repo,draft.pull):null;
  const baseRef=pull?.base.ref??draft.base,headRef=pull?.head.ref??draft.head;
  check(review||safeBranch(baseRef)&&safeBranch(headRef),400,'Choose valid base and head branches.');
  const [baseRevision,headRevision]=pull?[pull.base.sha,pull.head.sha]:await Promise.all([repo.branch(baseRef),headRepo.branch(headRef)]);
  const headName=pull?.head.repo?.full_name??headRepo.repo.name;
  if(!pull&&repo.repo.id!==headRepo.repo.id)check(
    sameName(repo.info.source?.full_name??repo.repo.name,headRepo.info.source?.full_name??headRepo.repo.name),
    422,'GitHub did not confirm these repositories belong to the same fork network.');
  const fork=!sameName(headName,repo.repo.name);
  const pair=fork?repo.repo.name.split('/')[0]+':'+baseRevision+'...'+headName.split('/')[0]+':'+headRevision:baseRevision+'...'+headRevision;
  const {data,hasNext}=await repo.page<Compared>('/compare/'+encodeURIComponent(pair)+'?per_page=50&page=1');
  check(data?.base_commit?.sha===baseRevision&&Array.isArray(data.files)&&Array.isArray(data.commits)
    &&Number.isSafeInteger(data.ahead_by)&&data.ahead_by>=0,422,'GitHub did not return a verifiable pinned comparison.');
  const partial=hasNext||data.ahead_by!==data.commits.length||data.files.length>=300||data.files.length>80;
  check(partial||!data.ahead_by||data.commits.at(-1)?.sha===headRevision,422,'GitHub did not confirm the compared head revision.');
  let available=140_000;
  const files=data.files.slice(0,80).map(file=>{
    const safe=filePath(file.filename)&&typeof file.patch==='string'&&file.patch.length<=Math.min(available,24000);
    if(safe)available-=file.patch!.length;
    return {path:file.filename,status:file.status,patch:safe?redact(file.patch!):null,added:file.additions,removed:file.deletions,
      anchorCount:safe?anchors(file.patch!).length:0};
  });
  const result:Comparison={repository:repo.repo.name,headRepository:headName,title:pull?redact(pull.title):draft.title,
    baseRef,headRef,baseRevision,headRevision,state:pull?.merged?'merged':pull?.state==='open'&&pull.draft?'draft':pull?.state??'comparison',author:pull?.user?.login??null,
    url:pull?site(repo.repo.name)+'/pull/'+pull.number:site(repo.repo.name)+'/compare/'+encodeURIComponent(
      baseRef+'...'+(fork?headName.split('/')[0]+':':'')+headRef),files,
    commits:data.commits.slice(0,50).map(commit=>({sha:commit.sha,title:redact(commit.commit?.message?.split('\n')[0]??'').slice(0,200),
      author:commit.author?.login??''})),partial};
  return {result,pull,files:data.files.slice(0,80),ahead:data.ahead_by};
}

export function anchors(patch:string) {
  const result:{line:number;side:InlineComment['side'];position:number}[]=[];
  let position=0,left=0,right=0,leftCount=0,rightCount=0,started=false;
  for(const row of patch.replace(/\n$/,'').split('\n')){
    const hunk=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if(started)position++;
    if(hunk){
      if(leftCount||rightCount)return [];
      left=Number(hunk[1]);right=Number(hunk[3]);leftCount=Number(hunk[2]??1);rightCount=Number(hunk[4]??1);
      started=true;continue;
    }
    if(!started)return [];
    if(row==='\\ No newline at end of file')continue;
    const mark=row[0];
    if(mark==='-'){result.push({line:left++,position,side:'LEFT'});leftCount--;}
    else if(mark==='+'){result.push({line:right++,position,side:'RIGHT'});rightCount--;}
    else if(mark===' '){result.push({line:right++,position,side:'RIGHT'});rightCount--;leftCount--;left++;}
    else return [];
    if(leftCount<0||rightCount<0)return [];
  }
  return leftCount||rightCount?[]:result;
}

// Only unambiguous, plain input and textarea fields can be mirrored locally.
export function readIssueForm(path:string,source:string):IssueForm {
  const scalar=(value:string)=>{
    if(/^[A-Za-z0-9][A-Za-z0-9 .()/_-]{0,99}$/.test(value))return value;
    const quoted=/^(["'])([^"'\\\n]{1,100})\1$/.exec(value);
    return quoted?.[2]??'';
  };
  const name=scalar(/^name:[ \t]*(.+)$/m.exec(source)?.[1]?.trim()??'')||path.split('/').at(-1)!;
  const body=/^body:\s*\n([\s\S]*)$/m.exec(source)?.[1];
  const blocks=body?.split(/^ {0,6}- type: /m).slice(1)??[];
  const fields:IssueForm['fields']=[];
  let supported=!!blocks.length&&blocks.length<=12&&!/^(labels|assignees|projects|title|type):/m.test(source);
  for(const block of blocks){
    const kind=/^(input|textarea)\s*$/m.exec(block.split('\n')[0]??'')?.[1] as 'input'|'textarea'|undefined;
    const label=scalar(/^\s+label:[ \t]*(.+)$/m.exec(block)?.[1]?.trim()??'');
    const validations=/^\s+validations:\s*\n((?:[ \t]+[^\n]+\n?)+)/m.exec(block)?.[1]??'';
    if(!kind||!label||/^\s+(render|value|options):/m.test(block)||validations.trim()&&!/^required: (?:true|false)$/.test(validations.trim()))supported=false;
    else fields.push({kind,label,required:/^\s*required:\s*true\s*$/m.test(block)});
  }
  return {name,path,fields:supported?fields:[],supported};
}

export async function research(repo:ContributionRepo):Promise<Research> {
  const [guides,branches]=await Promise.all([
    browseGitHub(repo,new URLSearchParams({view:'guides'})),
    repo.get<{name:string}[]>('/branches?per_page=50&page=1'),
  ]);
  check('documents' in guides&&guides.documents&&Array.isArray(branches),502,'GitHub research could not be verified.');
  const forms=guides.documents.filter(doc=>/^\.github\/ISSUE_TEMPLATE\/(?!config\.)[^/]+\.ya?ml$/i.test(doc.path))
    .map(doc=>readIssueForm(doc.path,doc.text));
  return {revision:guides.revision,documents:guides.documents,forms,nativeIssueOnly:guides.restrictiveIssues===true,
    url:site(repo.repo.name),defaultBranch:repo.repo.defaultBranch,visibility:repo.repo.visibility,branches:[...new Set([repo.repo.defaultBranch,...branches.map(branch=>branch.name).filter(safeBranch)])]};
}

export async function related(repo:ContributionRepo,keywords:string):Promise<Related[]> {
  const terms=keywords.normalize('NFKC').match(/[\p{L}\p{N}][\p{L}\p{N}_-]{1,31}/gu)?.slice(0,5)??[];
  check(terms.length>0,400,'Enter at least one search word.');
  // Search a bounded recent set through the repository-scoped token, including private targets.
  const issues=await repo.get<{title:string;number:number;state:string;body?:string;pull_request?:unknown}[]>('/issues?state=all&sort=updated&per_page=60&page=1');
  check(Array.isArray(issues),502,'GitHub did not return related contributions.');
  const words=terms.map(term=>term.toLowerCase());
  return issues.map(item=>({item,score:words.reduce((score,word)=>score+
    (item.title.toLowerCase().includes(word)?3:(item.body??'').slice(0,4000).toLowerCase().includes(word)?1:0),0)}))
    .filter(({item,score})=>score>0&&itemNumber(item.number)).sort((a,b)=>b.score-a.score).slice(0,12)
    .map(({item})=>({title:redact(item.title).slice(0,250),number:item.number,kind:item.pull_request?'Pull request':'Issue',
      state:item.state,url:site(repo.repo.name)+(item.pull_request?'/pull/':'/issues/')+item.number}));
}
