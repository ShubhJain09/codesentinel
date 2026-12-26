import {createHash} from 'node:crypto';
import type {ChangeFile} from '../shared/prepush.ts';
import {gitRevision} from '../shared/prepush.ts';
import {check,HttpError} from './security.ts';

export type CommitInput={repository:string;branch:string;baseBranch:string;expectedHead:string;createBranch:boolean;
  title:string;description:string;files:ChangeFile[]};
export type WriteRequest=(path:string,body:object)=>Promise<{status:number;data:unknown;limited:boolean}>;
export type PublishRepository={
  repo:{id:number;name:string};info:{archived?:boolean;disabled?:boolean;permissions?:{push?:boolean}};
  canPublish:boolean;publicationRevision?:(operation:'commit')=>string|undefined;get:<T>(path:string)=>Promise<T>;write:WriteRequest;
};
export type PublicationResult={state:'published'|'rejected'|'partial'|'uncertain';branchCreated:boolean;
  commit?:string;url?:string;message:string};
const branchPath=(name:string)=>'/branches/'+encodeURIComponent(name);
const blob=(text:string)=>createHash('sha1').update('blob '+Buffer.byteLength(text)+'\0').update(text).digest('hex');
const cleanGitStatus=(error:unknown,status:number)=>error instanceof HttpError&&error.status===status;

async function showBranch(repository:PublishRepository,branch:string) {
  try{return await repository.get<{name:string;protected?:boolean;commit?:{sha:string}}>(branchPath(branch));}
  catch(error){if(cleanGitStatus(error,404))return null;throw error;}
}
function matchingBranch(branch:Awaited<ReturnType<typeof showBranch>>,name:string,sha:string) {
  return branch?.name===name&&branch.commit?.sha===sha;
}

export async function verifyPublication(repository:PublishRepository,input:CommitInput) {
  check(repository.repo.name.toLowerCase()===input.repository.toLowerCase(),409,'The imported repository identity changed. Prepare the review again.');
  const target=await showBranch(repository,input.branch);
  let origin=target;
  if(input.createBranch) {
    check(!target,409,'The target branch already exists. Prepare a fresh preview for that branch.');
    origin=await showBranch(repository,input.baseBranch);
  }else {
    check(target?.protected!==true,403,'This branch is protected. Choose an eligible feature branch.');
  }
  check(matchingBranch(origin,input.createBranch?input.baseBranch:input.branch,input.expectedHead),
    409,'The selected GitHub branch no longer matches the reviewed base. Export or rebase the changes again.');
  const commit=await repository.get<{sha:string;tree?:{sha:string}}>('/git/commits/'+input.expectedHead);
  check(commit?.sha===input.expectedHead&&gitRevision.test(commit.tree?.sha??''),422,'GitHub did not return the expected base tree.');
  const tree=await repository.get<{sha:string;truncated:boolean;tree?:{path:string;mode:string;type:string;sha:string}[]}>(
    '/git/trees/'+commit.tree!.sha+'?recursive=1');
  check(tree?.sha===commit.tree!.sha&&tree.truncated===false&&Array.isArray(tree.tree)&&tree.tree.length<=15_000,
    422,'The repository tree is too large or incomplete to verify the selected paths.');
  const entries=new Map(tree.tree.map(entry=>[entry.path,entry]));
  for(const file of input.files) {
    const before=entries.get(file.oldPath??file.path);
    check(file.before===null?!before:before?.mode==='100644'&&before.type==='blob'&&before.sha===blob(file.before),
      409,'A selected file does not match the exact base Git object. Review a fresh export.');
    if(file.oldPath)check(!entries.has(file.path),409,'The rename destination already exists at the reviewed base.');
    for(const path of [file.path,file.oldPath].filter((value):value is string=>!!value)){
      const parts=path.split('/');
      for(let i=1;i<parts.length;i++){
        const parent=entries.get(parts.slice(0,i).join('/'));
        check(!parent||parent.type==='tree'&&parent.mode==='040000',409,'A selected path crosses a file, link or submodule.');
      }
      check(!/^\.github\/workflows(?:\/|$)/i.test(path),403,'Workflow files are outside this publisher’s permission scope. Use GitHub’s native review flow.');
    }
  }
}

export function hasWriteAccess(repository:PublishRepository) {
  return repository.canPublish&&repository.info.permissions?.push===true&&!repository.info.archived&&!repository.info.disabled;
}

const commitMutation='mutation CommitReviewedFiles($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid parents(first:1){nodes{oid}}}}}';

export async function publishCommit(repository:PublishRepository,input:CommitInput,publicationId:string,confirm:()=>void):Promise<PublicationResult> {
  let branchCreated=false, dispatched=false;
  const failure=(message:string):PublicationResult=>({state:branchCreated?'partial':'rejected',branchCreated,message});
  const uncertain=():PublicationResult=>({state:'uncertain',branchCreated,
    message:'GitHub may have accepted an operation. Inspect the branch and commit history before taking further action.'});
  const rejected=(status:number,limited:boolean)=>{
    if(limited||status===429)return 'GitHub rate limited the write. Review the branch before preparing another attempt.';
    if(status===401||status===403||status===404)return 'GitHub rejected the write. Check authorization, Contents write permission and branch rules.';
    if(status===409||status===422)return 'GitHub rejected the branch or commit. Check branch rules and changes to its head.';
    return null;
  };
  try {
    check(hasWriteAccess(repository),403,'Publishing requires Contents write, repository push access and an explicitly enabled test repository.');
    await verifyPublication(repository,input);
    confirm();
    if(input.createBranch) {
      dispatched=true;
      const response=await repository.write('/git/refs',{ref:'refs/heads/'+input.branch,sha:input.expectedHead});
      const known=rejected(response.status,response.limited);
      if(known)return failure(known);
      const data=response.data as {ref?:string;object?:{sha?:string}}|null;
      if(response.status!==201||data?.ref!=='refs/heads/'+input.branch||data.object?.sha!==input.expectedHead)return uncertain();
      dispatched=false;
      branchCreated=true;
    }
    const target=await showBranch(repository,input.branch);
    check(matchingBranch(target,input.branch,input.expectedHead),409,'The target branch moved before the commit. Review and prepare again.');
    check(target?.protected===false,403,'The target branch is protected or GitHub has not confirmed that it is unprotected.');
    const additions=input.files.filter(file=>file.after!==null).map(file=>({path:file.path,contents:Buffer.from(file.after!).toString('base64')}));
    const deletions=input.files.flatMap(file=>file.oldPath?[{path:file.oldPath}]:file.after===null?[{path:file.path}]:[]);
    confirm();
    dispatched=true;
    const response=await repository.write('/graphql',{query:commitMutation,variables:{input:{
      branch:{repositoryNameWithOwner:repository.repo.name,branchName:input.branch},expectedHeadOid:input.expectedHead,
      message:{headline:input.title,body:input.description},fileChanges:{additions,deletions},clientMutationId:publicationId,
    }}});
    const known=rejected(response.status,response.limited);
    if(known)return failure(known);
    if(response.status!==200)return uncertain();
    const data=response.data as {errors?:{type?:string;message?:string}[];data?:{createCommitOnBranch?:{commit?:{oid:string;parents?:{nodes?:{oid:string}[]}}}}}|null;
    const commit=data?.data?.createCommitOnBranch?.commit;
    if(commit&&gitRevision.test(commit.oid)&&commit.parents?.nodes?.[0]?.oid===input.expectedHead){
      return {state:'published',branchCreated,commit:commit.oid,url:'https://github.com/'+repository.repo.name+'/commit/'+commit.oid,
        message:'GitHub confirmed the reviewed commit.'};
    }
    if(!data?.data&&Array.isArray(data?.errors)&&data.errors.length&&data.errors.every(item=>
      typeof item.message==='string'&&/^Variable \$input of type CreateCommitOnBranchInput! was provided invalid value\b/.test(item.message))){
      return failure('GitHub rejected the commit input before executing the mutation.');
    }
    if(!commit&&Array.isArray(data?.errors)&&data.errors.length&&data.errors.every(item=>
      ['FORBIDDEN','UNPROCESSABLE','NOT_FOUND','RATE_LIMITED','CONFLICT'].includes(item.type??''))){
      return failure('GitHub rejected the commit. Check for a concurrent update, branch policy or authorization change.');
    }
    return uncertain();
  } catch(error) {
    if(dispatched)return uncertain();
    return failure(error instanceof HttpError?error.message:'CodeSentinel could not confirm the publication preflight.');
  }
}
