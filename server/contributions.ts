import { anchors,compare,itemNumber,research,type ContributionRepo } from './contribution-github.ts';
import { digest,id,now,transaction,type DB } from './db.ts';
import { filePath,objectId,validRepo } from './github.ts';
import { safeBranch,type CommitPreview } from '../shared/prepush.ts';
import { blankContribution,type ContributionDraft,type ContributionInput,type ContributionKind,type ContributionPreview,type InlineComment,type Target } from '../shared/contributions.ts';
import { redact } from './scanner.ts';
import { check } from './security.ts';

type Scope={workspace:string;user:string};
type Row={id:string;version:number;payload:string;updatedAt:string};
type Frozen={input:ContributionInput;publication:string;expectedHead:string|null;evidence:string};
type Result=NonNullable<ContributionPreview['result']>;
type Plan={
  repository:string;repoId:number;actor:string|null;grant:string|null;restriction:string;path:string;url:string;operation:string;
  body:Record<string,unknown>;baseRevision:string|null;headRevision:string|null;headRepository:string|null;numberToReview:number;
  metadataRevision:string|null;betaRevision?:string;
};
type Publication={id:string;version:number;fingerprint:string;state:ContributionPreview['state'];payload:string;result:string|null;createdAt:number;attemptedAt:number|null};
type RemoteItem={
  id?:number;number?:number;title?:string;body?:string|null;user?:{login:string};draft?:boolean;pull_request?:unknown;
  base?:{ref:string;sha:string;repo:{id:number}};head?:{ref:string;sha:string;repo:{full_name:string}};
  commit_id?:string;state?:string;path?:string;position?:number;original_position?:number;line?:number;side?:string;
  created_at?:string;submitted_at?:string;
};
export type ResolveRepository=(target:Target)=>Promise<ContributionRepo>;
const localId=/^live_[a-f0-9-]{36}$/;
const expiration=15*60_000;
const normalized=(value:string|null|undefined)=>value??'';
const lower=(value:string|undefined|null)=>value?.toLowerCase();
const key=(value:unknown)=>JSON.stringify(value);

function str(value:unknown,max:number) {
  check(typeof value==='string'&&value.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),400,'One of the contribution fields is invalid or too long.');
  return value.replace(/\r\n?/g,'\n');
}
function target(value:unknown):Target {
  check(value&&typeof value==='object'&&!Array.isArray(value),400,'Select a valid repository.');
  const {id:record,name}=value as Target;
  check(typeof record==='string'&&typeof name==='string'&&(!record||localId.test(record))&&(!name||validRepo(name))&&!(record&&name),400,'Select a valid repository.');
  return {id:record,name};
}
export function parseContributionInput(value:unknown):ContributionInput {
  const item=value as ContributionInput;
  check(item&&['pull','issue','review'].includes(item.kind)&&['bug','feature','documentation','technical'].includes(item.issueType)
    &&['COMMENT','APPROVE','REQUEST_CHANGES','INLINE'].includes(item.event)&&typeof item.draft==='boolean'
    &&(item.pull===0||itemNumber(item.pull))&&Array.isArray(item.comments)&&item.comments.length<=16,400,'Enter a supported contribution draft.');
  const comments:InlineComment[]=item.comments.map(comment=>{
    check(comment&&typeof comment.path==='string'&&filePath(comment.path)&&itemNumber(comment.line)
      &&objectId.test(comment.baseRevision)&&objectId.test(comment.headRevision)&&['LEFT','RIGHT'].includes(comment.side)&&typeof comment.selected==='boolean',400,'Enter a valid inline comment location.');
    return {path:comment.path,baseRevision:comment.baseRevision,headRevision:comment.headRevision,line:comment.line,side:comment.side,body:str(comment.body,3000),selected:comment.selected};
  });
  const title=str(item.title,256);
  check(!/[\n\t]/.test(title),400,'Use one line for the title.');
  const base=str(item.base,180),head=str(item.head,180);
  check((!base||safeBranch(base))&&(!head||safeBranch(head)),400,'Use a supported Git branch name.');
  const handoff=str(item.handoff,100),template=str(item.template,240);
  check((!handoff||localId.test(handoff))&&(!template||/^\.github\/ISSUE_TEMPLATE\/[A-Za-z0-9_. -]+$/.test(template)),400,'Select a supported review or issue template.');
  return {kind:item.kind,target:target(item.target),fork:target(item.fork),base,head,pull:item.pull,draft:item.draft,
    title,body:str(item.body,18000),issueType:item.issueType,event:item.event,comments,handoff,template};
}

function cleanPublication(value:string) {
  check(redact(value)===value,400,'Remove detected credential-like text before preparing publication.');
  check(!/^\s*co-authored-by:.*\b(?:codex|chatgpt|openai|assistant)\b/im.test(value)
    &&!/\b(?:generated|written) (?:with|by) (?:codex|chatgpt|openai)\b/i.test(value),400,'Remove automated attribution before preparing publication.');
  return value;
}
const nativeIssueTemplate=(value:string)=>value.split('/').at(-1)!;
const externalRestriction='Direct publication is unavailable for this public repository. Finish on GitHub.';

export async function wire(draft:ContributionInput,resolve:ResolveRepository,expectedHead:string|null) {
  const repo=await resolve(draft.target);
  check(!repo.info.disabled&&!repo.info.archived,409,'This GitHub repository is unavailable or archived.');
  const plan:Plan={repository:repo.repo.name,repoId:repo.repo.id,actor:repo.actor??null,grant:repo.grant??null,
    restriction:repo.contributionPermission?.(draft.kind)??externalRestriction,path:'',url:'https://github.com/'+repo.repo.name,
    operation:'',body:{},baseRevision:null,headRevision:null,headRepository:null,numberToReview:0,metadataRevision:null};
  const betaRevision=repo.publicationRevision?.(draft.kind);
  if(betaRevision) {
    plan.betaRevision=betaRevision;
    if(draft.kind==='review')check(draft.event==='INLINE',403,'The beta grant supports inline review comments only.');
  }
  if(draft.kind==='issue'){
    const config=await research(repo);
    plan.metadataRevision=config.revision;
    if(draft.template)check(config.documents.some(doc=>doc.path===draft.template),409,'The selected issue template is no longer available.');
    const templateUrl=draft.template?'?template='+encodeURIComponent(nativeIssueTemplate(draft.template)):'';
    plan.url+='/issues/new'+(templateUrl||(config.nativeIssueOnly?'/choose':''));
    plan.path='/issues';
    plan.operation='Create issue';
    plan.body={title:cleanPublication(draft.title.trim()),body:cleanPublication(draft.body)};
    check(draft.title.trim()&&draft.body.trim(),400,'Enter an issue title and body.');
    if(repo.info.has_issues===false)plan.restriction='Issues are disabled for this repository.';
    else if(config.nativeIssueOnly||draft.template)plan.restriction='Finish on GitHub to preserve the repository’s issue template or form requirements.';
    return {repo,plan};
  }
  const headRepo=draft.kind==='pull'&&(draft.fork.id||draft.fork.name)?await resolve(draft.fork):repo;
  const {result,pull,files,ahead}=await compare(repo,headRepo,draft);
  check(!expectedHead||expectedHead===result.headRevision,409,'The previously published pre-push commit is no longer the head of this branch.');
  plan.baseRevision=result.baseRevision;plan.headRevision=result.headRevision;
  plan.headRepository=result.headRepository;plan.url=result.url;
  if(!pull) {
    check(draft.title.trim(),400,'Enter a pull request title.');
    check(result.baseRevision!==result.headRevision&&ahead>0,422,'Choose a head branch with commits to propose.');
    check(draft.kind==='pull',400,'Select a valid review.');
    const fork=repo.repo.id!==headRepo.repo.id;
    const headOwner=headRepo.repo.name.split('/')[0]!;
    const head= (fork?headOwner+':':'')+draft.head;
    plan.path='/pulls';
    plan.operation=draft.draft?'Create draft pull request':'Create pull request';
    plan.body={title:cleanPublication(draft.title.trim()),body:cleanPublication(draft.body),base:draft.base,head,draft:draft.draft,
      ...(fork&&lower(headOwner)===lower(repo.repo.name.split('/')[0])?{head_repo:headRepo.repo.name.split('/')[1]}:{})};
    if(fork&&!headRepo.grant)plan.restriction='The head fork is public but outside the current GitHub authorization. Finish on GitHub.';
    if(result.partial)plan.restriction='The full comparison exceeds local review limits. Finish on GitHub to inspect all changes.';
    return {repo,plan};
  }
  check(pull.state==='open',409,'This pull request is closed. Open it on GitHub to inspect its history.');
  if(draft.event==='APPROVE'||draft.event==='REQUEST_CHANGES') {
    check(!plan.actor||lower(plan.actor)!==lower(pull.user?.login),422,'GitHub does not allow this review decision on your own pull request.');
    check(!pull.draft,422,'Mark the pull request ready for review on GitHub before submitting a review decision.');
  }
  const comments=draft.comments.filter(comment=>comment.selected).map(comment=>{
    const file=files.find(file=>file.filename===comment.path);
    const anchor=file?.patch&&file.patch.length<=24000?anchors(file.patch).find(line=>line.line===comment.line&&line.side===comment.side):null;
    check(comment.baseRevision===result.baseRevision&&comment.headRevision===result.headRevision,409,'A selected comment was drafted for different revisions. Recheck and replace it.');
    check(anchor&&comment.body.trim(),422,'A selected comment does not belong to the pinned diff or has no text.');
    return {path:comment.path,line:comment.line,side:comment.side,position:anchor.position,body:cleanPublication(comment.body)};
  });
  plan.numberToReview=draft.pull;
  if(draft.event==='INLINE'){
    check(comments.length===1&&!draft.body.trim(),400,'Select exactly one inline comment and leave the general review body empty.');
    const {position:_,...comment}=comments[0]!;
    plan.operation='Publish inline comment';
    plan.path='/pulls/'+draft.pull+'/comments';
    plan.body={commit_id:result.headRevision,...comment};
  } else {
    check(draft.event==='APPROVE'||draft.body.trim(),400,'Write a review summary for this review action.');
    plan.operation=draft.event==='APPROVE'?'Submit approval':draft.event==='REQUEST_CHANGES'?'Request changes':'Submit comment review';
    plan.path='/pulls/'+draft.pull+'/reviews';
    plan.body={commit_id:result.headRevision,event:draft.event,body:cleanPublication(draft.body),
      comments:comments.map(({path,body,position})=>({path,body,position}))};
  }
  if(result.partial)plan.restriction='The full comparison exceeds local review limits. Finish the review on GitHub.';
  return {repo,plan};
}

function resultOf(plan:Plan,item:RemoteItem|null|undefined):Result|null {
  if(!item||lower(item.user?.login)!==lower(plan.actor)||!plan.actor)return null;
  const number=plan.numberToReview||item.number;
  if(!itemNumber(number))return null;
  if(normalized(item.body)!==normalized(plan.body.body as string|undefined))return null;
  const url='https://github.com/'+plan.repository;
  if(plan.path==='/issues') {
    return item.title===plan.body.title&&!item.pull_request?{number,url:url+'/issues/'+number,author:item.user!.login}:null;
  }
  if(plan.path==='/pulls') {
    const head=String(plan.body.head).split(':').at(-1);
    return item.title===plan.body.title&&item.draft===plan.body.draft&&item.base?.repo?.id===plan.repoId
      &&item.base.ref===plan.body.base&&item.base.sha===plan.baseRevision&&item.head?.ref===head
      &&item.head?.sha===plan.headRevision&&lower(item.head?.repo?.full_name)===lower(plan.headRepository)?
      {number,url:url+'/pull/'+number,author:item.user!.login}:null;
  }
  if(!Number.isSafeInteger(item.id)||item.id!<=0||item.commit_id!==plan.headRevision)return null;
  if(plan.path.endsWith('/comments')){
    if(item.path!==plan.body.path||item.line!==plan.body.line||item.side!==plan.body.side)return null;
    return {number,url:url+'/pull/'+number+'#discussion_r'+item.id,author:item.user!.login};
  }
  const state=plan.body.event==='APPROVE'?'APPROVED':plan.body.event==='REQUEST_CHANGES'?'CHANGES_REQUESTED':'COMMENTED';
  return item.state===state?{number,url:url+'/pull/'+number+'#pullrequestreview-'+item.id,author:item.user!.login}:null;
}

async function reviewCommentsMatch(repo:ContributionRepo,plan:Plan,item:RemoteItem) {
  if(!plan.path.endsWith('/reviews'))return true;
  const expected=plan.body.comments as {path:string;position:number;body:string}[];
  const {data,hasNext}=await repo.page<RemoteItem[]>('/pulls/'+plan.numberToReview+'/reviews/'+item.id+'/comments?per_page=30');
  if(hasNext||!Array.isArray(data)||data.length!==expected.length)return false;
  const tuple=(path:string|undefined,position:number|undefined,body:string|null|undefined)=>key([path,position,body]);
  return key(expected.map(x=>tuple(x.path,x.position,x.body)).sort())===
    key(data.map(x=>tuple(x.path,x.original_position??x.position,x.body)).sort());
}

// Keep contribution drafts and publication state tied to the authorized workspace.
export function createContributions(db:DB) {
  function lookup(scope:Scope,draftId:string) {
    const row=db.prepare('SELECT id,version,payload,updatedAt FROM contribution_drafts WHERE id=? AND workspaceId=? AND userId=?')
      .get(draftId,scope.workspace,scope.user) as Row|undefined;
    check(row,404,'Contribution draft not found.');
    return {row,frozen:JSON.parse(row.payload) as Frozen};
  }
  const recent=(draftId:string)=>db.prepare('SELECT * FROM contribution_publications WHERE draftId=? ORDER BY rowid DESC LIMIT 20').all(draftId) as Publication[];
  const view=(row:Publication):ContributionPreview=>{
    const {repository,actor,restriction,url,baseRevision,headRevision,headRepository,numberToReview,operation,body}=JSON.parse(row.payload) as Plan;
    const state=row.state==='prepared'&&Date.now()-row.createdAt>=expiration?'superseded':row.state;
    const outcome=row.result?JSON.parse(row.result) as Result|{detail:string}:null;
    return {id:row.id,version:row.version,state,repository,actor,restriction,url,baseRevision,headRevision,headRepository,
      numberToReview,operation,body,result:outcome&&'url' in outcome?outcome:null,detail:outcome&&'detail' in outcome?outcome.detail:null};
  };
  function read(scope:Scope,draftId:string):ContributionDraft {
    const {row,frozen}=lookup(scope,draftId);
    return {id:row.id,version:row.version,updatedAt:row.updatedAt,input:frozen.input,evidence:frozen.evidence,history:recent(draftId).map(view)};
  }
  function create(scope:Scope,draft:unknown,publication?:unknown) {
    const parsed=parseContributionInput(draft);
    const frozen:Frozen={input:parsed,publication:'',expectedHead:null,evidence:''};
    check(!parsed.handoff,400,'Create a linked draft from the reviewed publication.');
    if(publication) {
      check(parsed.kind==='pull'&&typeof publication==='string'&&localId.test(publication),400,'Choose a published pre-push review.');
      const row=db.prepare([
        'SELECT p.payload,p.result,r.id AS reviewId FROM prepush_publications p JOIN prepush_reviews r ON r.id=p.reviewId',
        "WHERE p.id=? AND p.state='published' AND r.workspaceId=? AND r.userId=?",
      ].join(' ')).get(publication,scope.workspace,scope.user);
      check(row,404,'Published pre-push review not found.');
      const {input:commit,recordId,validation}=JSON.parse(String(row.payload)) as {input:CommitPreview;recordId:string;validation:CommitPreview['validation']};
      const result=JSON.parse(String(row.result)) as {commit?:string};
      check(result.commit&&objectId.test(result.commit),409,'The pre-push publication has no verified commit.');
      const lines=['## Pre-push review','- Reviewed commit: '+result.commit,
        '- Selected changes: '+commit.files.map(file=>redact(file.path)).join(', ')];
      for(const file of commit.files){
        const verified=validation[file.path];
        if(!verified?.exact)continue;
        if(verified.state==='completed')lines.push('- Semgrep, '+file.path+': '+(verified.outcome==='no-match'?'no matches':verified.findingsCount+' finding occurrence(s)')+'.');
        for(const run of verified.runs)lines.push('- '+run.action+', '+file.path+': '+run.status+(run.exitCode===null?'':' (exit '+run.exitCode+')')+'.');
      }
      frozen.input={...blankContribution('pull'),title:commit.title,body:commit.description,target:{id:recordId,name:''},base:commit.baseBranch,
        head:commit.branch,handoff:publication};
      frozen.expectedHead=result.commit;frozen.publication=publication;frozen.evidence=redact(lines.join('\n')).slice(0,8000);
    }
    const draftId=id();
    transaction(db,()=>{
      const count=db.prepare('SELECT count(*) AS total FROM contribution_drafts WHERE workspaceId=? AND userId=?').get(scope.workspace,scope.user);
      check(Number(count?.total)<100,409,'This workspace account has reached its draft limit.');
      db.prepare('INSERT INTO contribution_drafts VALUES (?,?,?,?,?,?)').run(draftId,scope.workspace,scope.user,1,key(frozen),now());
    });
    return read(scope,draftId);
  }
  function save(scope:Scope,draftId:string,version:unknown,draft:unknown) {
    const {row,frozen}=lookup(scope,draftId);
    const parsed=parseContributionInput(draft);
    check(version===row.version,409,'This draft was edited elsewhere. Reload the saved version.');
    check(parsed.kind===frozen.input.kind&&parsed.handoff===frozen.publication,400,'Start a new draft to change the contribution type.');
    if(frozen.expectedHead)check(key(parsed.target)===key(frozen.input.target)&&key(parsed.fork)===key(frozen.input.fork)
      &&parsed.head===frozen.input.head,409,'Create a separate draft to change the published review’s repository or head branch.');
    if(key(frozen.input)===key(parsed))return read(scope,draftId);
    transaction(db,()=>{
      check(db.prepare('SELECT 1 FROM contribution_publications WHERE draftId=? AND state IN (\'sending\',\'uncertain\')').get(draftId)===undefined,
        409,'Resolve the pending publication before editing this draft.');
      check(db.prepare('UPDATE contribution_drafts SET version=version+1,payload=?,updatedAt=? WHERE id=? AND version=?')
        .run(key({...frozen,input:parsed}),now(),draftId,row.version).changes===1,409,'Reload the latest saved draft.');
      db.prepare("UPDATE contribution_publications SET state='superseded' WHERE draftId=? AND state='prepared'").run(draftId);
    });
    return read(scope,draftId);
  }
  const list=(scope:Scope,kind:ContributionKind)=> (db.prepare('SELECT id,version,payload,updatedAt FROM contribution_drafts WHERE workspaceId=? AND userId=? ORDER BY updatedAt DESC,id LIMIT 100')
    .all(scope.workspace,scope.user) as Row[]).flatMap(row=>{
      const {input}=JSON.parse(row.payload) as Frozen;
      return input.kind===kind?[{id:row.id,title:input.title||'Untitled draft',updatedAt:row.updatedAt}]:[];
    });
  const load=(scope:Scope,draftId:string)=>lookup(scope,draftId).frozen;
  async function prepare(scope:Scope,draftId:string,data:Record<string,unknown>,resolve:ResolveRepository,revalidate:()=>void) {
    const {row,frozen}=lookup(scope,draftId);
    check(data.version===row.version,409,'Save and reopen the current draft before previewing publication.');
    const {plan}=await wire(frozen.input,resolve,frozen.expectedHead);
    check(plan.baseRevision===null||data.baseRevision===plan.baseRevision&&data.headRevision===plan.headRevision,409,
      'Inspect the current pinned comparison before preparing publication.');
    revalidate();
    const publication=id();
    const fingerprint=digest(key([lower(plan.actor),plan.repoId,plan.path,plan.body,plan.headRevision]));
    transaction(db,()=>{
      check(lookup(scope,draftId).row.version===row.version,409,'The draft changed. Prepare a new preview.');
      check(!db.prepare("SELECT 1 FROM contribution_publications WHERE draftId=? AND state IN ('sending','uncertain','published')").get(draftId),
        409,'This draft already has a published or unresolved submission. Inspect its publication history.');
      db.prepare("UPDATE contribution_publications SET state='superseded' WHERE draftId=? AND state='prepared'").run(draftId);
      db.prepare("INSERT INTO contribution_publications VALUES (?,?,?,?,'prepared',?,NULL,?,NULL)")
        .run(publication,draftId,row.version,fingerprint,key(plan),Date.now());
    });
    return view(recent(draftId)[0]!);
  }
  const publicationFor=(draftId:string,publication:unknown)=>{
    check(typeof publication==='string'&&localId.test(publication),400,'Select an existing publication preview.');
    const record=db.prepare('SELECT * FROM contribution_publications WHERE id=? AND draftId=?').get(publication,draftId) as Publication|undefined;
    check(record,404,'Publication preview not found.');
    return record;
  };
  async function publish(scope:Scope,draftId:string,data:Record<string,unknown>,resolve:ResolveRepository,revalidate:()=>void) {
    const {row,frozen}=lookup(scope,draftId);
    const record=publicationFor(draftId,data.preview);
    const previous=JSON.parse(record.payload) as Plan;
    check(data.approved===true&&record.state==='prepared'&&record.version===row.version&&Date.now()-record.createdAt<expiration,
      409,'This approval is stale or missing. Review a new publication preview.');
    check(!previous.restriction,403,previous.restriction);
    const {plan,repo}=await wire(frozen.input,resolve,frozen.expectedHead);
    check(!plan.restriction&&repo.writeContribution,403,plan.restriction||externalRestriction);
    check(key(previous)===key(plan),409,'GitHub access, target revisions, or repository requirements changed. Prepare a new preview.');
    if(plan.path==='/pulls'){
      const branch=String(plan.body.head);
      const head=branch.includes(':')?branch:repo.repo.name.split('/')[0]+':'+branch;
      const matches=await repo.get<RemoteItem[]>('/pulls?'+new URLSearchParams({state:'open',base:String(plan.body.base),head,per_page:'30'}));
      check(Array.isArray(matches)&&matches.length===0,409,'An open pull request already targets these branches. Review it in GitHub.');
    }
    revalidate();
    transaction(db,()=>{
      check(lookup(scope,draftId).row.version===row.version&&Date.now()-record.createdAt<expiration,409,'This approval expired or the draft changed.');
      check(!db.prepare("SELECT 1 FROM contribution_publications WHERE fingerprint=? AND state IN ('sending','uncertain','published')")
        .get(record.fingerprint),409,'An identical contribution has already been submitted or has an unresolved outcome.');
      check(db.prepare("UPDATE contribution_publications SET state='sending',attemptedAt=? WHERE id=? AND state='prepared'")
        .run(Date.now(),record.id).changes===1,409,'This preview was already used or invalidated.');
    });
    let state:Publication['state']='uncertain',result:Result|null=null,detail:string|null=null;
    const rejected:Partial<Record<number,string>>={
      400:'GitHub rejected the payload. Review the contribution fields.',
      401:'GitHub authorization expired. Reconnect and prepare another preview.',
      403:'GitHub denied this operation. Verify repository permissions and restrictions.',
      404:'The target is no longer accessible. Check the repository and GitHub App installation.',
      409:'GitHub reported a conflict. Refresh the target and prepare another preview.',
      410:'The GitHub endpoint or feature is unavailable for this repository.',
      422:'GitHub declined the submission. Check for an existing item, unsupported draft PRs, invalid anchors or repository requirements.',
      429:'GitHub is rate limiting writes. Wait before reviewing and explicitly approving another attempt.',
    };
    try {
      const response=await repo.writeContribution(plan.path,plan.body);
      if(response.status>=200&&response.status<300) {
        const item=response.data as RemoteItem;
        result=resultOf(plan,item);
        if(result&&await reviewCommentsMatch(repo,plan,item))state='published';
        else result=null;
      } else if(rejected[response.status]){
        state='rejected';
        detail=rejected[response.limited?429:response.status]!;
      }
    } catch {
      // A request can reach GitHub even when its response cannot be read.
    }
    db.prepare("UPDATE contribution_publications SET state=?,result=? WHERE id=? AND state='sending'")
      .run(state,result?key(result):detail?key({detail}):null,record.id);
    return view(publicationFor(draftId,record.id));
  }
  async function reconcile(scope:Scope,draftId:string,data:Record<string,unknown>,resolve:ResolveRepository,revalidate:()=>void) {
    const {frozen}=lookup(scope,draftId);
    const record=publicationFor(draftId,data.preview);
    check(record.state==='uncertain'&&record.attemptedAt,409,'Only an uncertain submission needs reconciliation.');
    const plan=JSON.parse(record.payload) as Plan;
    const repo=await resolve(frozen.input.target);
    check(repo.repo.id===plan.repoId&&lower(repo.actor)===lower(plan.actor),403,'Reconnect as the original publisher to reconcile this attempt.');
    const after=new Date(record.attemptedAt-2000).toISOString();
    const query=new URLSearchParams({per_page:'50',page:'1'});
    if(!plan.numberToReview){query.set('state','all');query.set('sort','created');query.set('direction','desc');}
    if(plan.path==='/issues')query.set('since',after);
    const {data:items,hasNext}=await repo.page<RemoteItem[]>(plan.path+'?'+query);
    check(Array.isArray(items),502,'GitHub did not return a valid publication history.');
    const exact=items.filter(item=>(item.submitted_at??item.created_at??'')>=after&&resultOf(plan,item));
    const result=!hasNext&&exact.length===1&&await reviewCommentsMatch(repo,plan,exact[0]!)?resultOf(plan,exact[0]!):null;
    revalidate();
    if(result)db.prepare("UPDATE contribution_publications SET state='published',result=? WHERE id=? AND state='uncertain'").run(key(result),record.id);
    return view(publicationFor(draftId,record.id));
  }
  return {create,list,read,save,load,prepare,publish,reconcile};
}
