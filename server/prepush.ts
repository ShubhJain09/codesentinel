import {changeKind,changeRows,gitRevision,safeBranch,type ChangeFile,type ChangeSet,type CommitPreview,type CommitState,
  type PrePushReview,type ReviewEdit,type ReviewFile,type ReviewPreview,type ReviewValidation} from '../shared/prepush.ts';
import type {Scan} from '../shared/types.ts';
import {digest,id,now,transaction,type DB} from './db.ts';
import {applyGitPatch,validateChangeSet} from './prepush-input.ts';
import {hasWriteAccess,publishCommit,verifyPublication,type CommitInput,type PublicationResult,type PublishRepository} from './prepush-publish.ts';
import {languageOf} from './github.ts';
import {redact} from './scanner.ts';
import {check,field} from './security.ts';

type Scope={workspace:string;user:string};
type ReviewRow={id:string;createdAt:string;input:string};
type Frozen={input:CommitInput;recordId:string;remoteId:number;versions:Record<string,{version:number;hash:string|null}>;
  validation:Record<string,ReviewValidation|null>;canPublish:boolean;betaRevision?:string};
type PlanRow={id:string;reviewId:string;digest:string;state:CommitState;payload:string;result:string|null;createdAt:number};
type Repo=PublishRepository;

export function commitText(value:unknown,label:'title'|'description') {
  const cleaned=typeof value==='string'?value.trim():'';
  check(cleaned.length<=(label==='title'?100:1500)&&(label!=='title'||cleaned.length>0&&!/[\r\n]/.test(cleaned))
    &&!(/[\x00-\x08\x0b-\x1f\x7f]/.test(cleaned))&&redact(cleaned)===cleaned,400,'Enter an expected commit '+label+' without secrets.');
  check(!/^\s*co-authored-by:.*\b(?:codex|chatgpt|openai|assistant)\b/im.test(cleaned)
    &&!/\b(?:generated|written) (?:with|by) (?:codex|chatgpt|openai)\b/i.test(cleaned),400,'Remove automated attribution from the commit message.');
  return cleaned;
}

export function createPrePush(db:DB) {
  const lookup=(scope:Scope,reviewId:string)=>{
    const row=db.prepare('SELECT id,createdAt,input FROM prepush_reviews WHERE id=? AND workspaceId=? AND userId=?')
      .get(reviewId,scope.workspace,scope.user) as ReviewRow|undefined;
    check(row,404,'Pre-push review not found.');
    return {id:row.id,createdAt:row.createdAt,input:JSON.parse(row.input) as ChangeSet};
  };
  const plan=(reviewId:string,planId:string)=>{
    const row=db.prepare('SELECT * FROM prepush_publications WHERE id=? AND reviewId=?').get(planId,reviewId) as PlanRow|undefined;
    check(row,404,'Publication preview not found.');
    return row;
  };
  const plans=(reviewId:string)=>db.prepare('SELECT * FROM prepush_publications WHERE reviewId=? ORDER BY createdAt DESC LIMIT 10').all(reviewId) as PlanRow[];
  const preview=(plan:PlanRow):CommitPreview=>{
    const saved=JSON.parse(plan.payload) as Frozen;
    return {id:plan.id,digest:plan.digest,state:plan.state,...saved.input,validation:saved.validation,canPublish:saved.canPublish,
      ...(plan.result?{result:JSON.parse(plan.result) as PublicationResult}:{})};
  };

  function add(scope:Scope,data:Record<string,unknown>) {
    let candidate=data.bundle;
    if(data.patch!==undefined) {
      const base=typeof data.baseReview==='string'&&data.baseReview?lookup(scope,data.baseReview).input:null;
      const snapshots=new Map((base?.files??[]).map(file=>[file.oldPath??file.path,file.before]));
      const files=applyGitPatch(data.patch,path=>snapshots.get(path));
      candidate={version:1,source:'patch',mode:'patch',repository:base?.repository??null,branch:base?.branch??null,
        baseRef:base?.baseRef??null,base:base?.base??null,head:base?.head??null,staged:[],unstaged:[],files};
    }
    const input=validateChangeSet(candidate);
    const reviewId=id();
    transaction(db,()=>{
      const {count}=db.prepare('SELECT COUNT(*) AS count FROM prepush_reviews WHERE userId=? AND workspaceId=?').get(scope.user,scope.workspace)!;
      check(Number(count)<80,409,'This workspace reached its local review limit.');
      db.prepare('INSERT INTO prepush_reviews VALUES (?,?,?,?,?)').run(reviewId,scope.workspace,scope.user,JSON.stringify(input),now());
    });
    return reviewId;
  }

  function list(scope:Scope):ReviewPreview[] {
    const records=db.prepare('SELECT id,createdAt,input FROM prepush_reviews WHERE workspaceId=? AND userId=? ORDER BY createdAt DESC,id DESC')
      .all(scope.workspace,scope.user) as ReviewRow[];
    return records.map(row=>{
      const {repository,branch,base,mode,files}=JSON.parse(row.input) as ChangeSet;
      return {id:row.id,createdAt:row.createdAt,repository,branch,base,mode,files:files.length};
    });
  }

  const scanLink=(reviewId:string,path:string)=>db.prepare('SELECT scanId FROM prepush_review_scans WHERE reviewId=? AND path=?')
    .get(reviewId,path)?.scanId as string|undefined;

  function recordFile(reviewId:string,actor:string,file:ChangeFile):ReviewFile {
    const scanId=scanLink(reviewId,file.path)??null;
    const copy=scanId?db.prepare('SELECT source,version FROM working_copies WHERE scanId=? AND userId=?').get(scanId,actor):undefined;
    const after=copy?String(copy.source):file.after;
    const hash=after===null?null:digest(after);
    const latest=scanId?db.prepare([
      'SELECT id,profile,state,outcome,findingsCount,sha256 FROM scans',
      'WHERE (id=? OR parentScanId=?) AND actorId=? ORDER BY (sha256 IS ?) DESC,startedAt DESC,id DESC LIMIT 1',
    ].join(' ')).get(scanId,scanId,actor,hash) as Pick<Scan,'id'|'profile'|'state'|'outcome'|'findingsCount'|'sha256'>|undefined:undefined;
    const runs=scanId?db.prepare([
      'SELECT action,status,exitCode,durationMs FROM studio_executions WHERE scanId=? AND userId=? AND sourceHash=?',
      'ORDER BY startedAt DESC LIMIT 8',
    ].join(' ')).all(scanId,actor,hash) as ReviewValidation['runs']:[];
    const validation=latest?{profile:latest.profile,state:latest.state,outcome:latest.outcome,findingsCount:latest.findingsCount,
      scanId:latest.id,exact:latest.sha256===hash,runs}:null;
    const mark=db.prepare('SELECT reviewedHash FROM prepush_marks WHERE reviewId=? AND path=?').get(reviewId,file.path);
    return {...file,after,hash,sourceChanged:after!==file.after,checkpoint:Number(copy?.version??0),scanId,validation,
      reviewed:mark?.reviewedHash===(hash??'deleted')};
  }

  function open(scope:Scope,reviewId:string):PrePushReview {
    const review=lookup(scope,reviewId);
    return {...review,files:review.input.files.map(file=>recordFile(reviewId,scope.user,file)),publications:plans(reviewId).map(preview)};
  }
  function select(scope:Scope,reviewId:string,path:unknown) {
    const review=lookup(scope,reviewId);
    const selected=review.input.files.find(file=>file.path===path);
    check(selected,404,'Changed file not found.');
    return {review,selected,file:recordFile(reviewId,scope.user,selected)};
  }
  function mark(reviewId:string,file:ReviewFile,hash:unknown) {
    check(hash===file.hash,409,'The current source changed. Refresh the review before marking this file.');
    db.prepare('INSERT INTO prepush_marks VALUES (?,?,?) ON CONFLICT(reviewId,path) DO UPDATE SET reviewedHash=excluded.reviewedHash')
      .run(reviewId,file.path,file.hash??'deleted');
  }
  function bindScan(reviewId:string,file:ChangeFile,scanId:string) {
    db.prepare('INSERT INTO prepush_review_scans VALUES (?,?,?) ON CONFLICT(reviewId,path) DO UPDATE SET scanId=excluded.scanId').run(reviewId,file.path,scanId);
  }

  function saveProposal(reviewId:string,file:ReviewFile,source:string):ReviewEdit {
    check(file.scanId&&file.hash&&redact(source)===source,409,'An edit needs a completed, unchanged Studio source snapshot.');
    const proposal={id:id(),reviewId,scanId:file.scanId,version:file.checkpoint,source};
    db.prepare('INSERT INTO prepush_proposals (id,reviewId,scanId,path,version,sourceHash,source,createdAt) VALUES (?,?,?,?,?,?,?,?)')
      .run(proposal.id,reviewId,file.scanId,file.path,file.checkpoint,file.hash,source,Date.now());
    return proposal;
  }
  function proposal(scope:Scope,reviewId:string,id:string) {
    lookup(scope,reviewId);
    const row=db.prepare('SELECT scanId,path,version,sourceHash,source,createdAt FROM prepush_proposals WHERE reviewId=? AND id=?')
      .get(reviewId,id) as {scanId:string;path:string;version:number;sourceHash:string;source:string;createdAt:number}|undefined;
    check(row&&row.createdAt>Date.now()-30*60_000,409,'The edit proposal expired or was already used.');
    const {file}=select(scope,reviewId,row.path);
    check(file.scanId===row.scanId&&file.checkpoint===row.version&&file.hash===row.sourceHash,409,'The source changed. Review the latest checkpoint before applying an edit.');
    return row;
  }

  function selectedFiles(scope:Scope,reviewId:string,paths:unknown) {
    const current=open(scope,reviewId);
    check(Array.isArray(paths)&&paths.length>0&&paths.length<=current.files.length&&new Set(paths).size===paths.length,
      400,'Select at least one distinct reviewed file.');
    const files=current.files.filter(file=>paths.includes(file.path));
    check(files.length===paths.length,400,'Select only files from this review.');
    return {current,files};
  }

  function ensureFresh(scope:Scope,reviewId:string,frozen:Frozen) {
    const {files}=selectedFiles(scope,reviewId,frozen.input.files.map(file=>file.path));
    for(const file of files){
      const expected=frozen.versions[file.path];
      check(expected&&file.hash===expected.hash&&file.checkpoint===expected.version,409,'A reviewed file or checkpoint changed. Prepare a new publication preview.');
    }
  }

  async function prepare(scope:Scope,reviewId:string,data:Record<string,unknown>,target:Repo,recordId:string,revalidate:()=>void) {
    const {current,files}=selectedFiles(scope,reviewId,data.paths);
    check(current.input.repository?.toLowerCase()===target.repo.name.toLowerCase()&&current.input.base&&gitRevision.test(current.input.base),
      409,'Export from the matching GitHub repository with an exact base revision before preparing a commit.');
    const branch=field(data.branch,'target branch',1,180),createBranch=data.createBranch===true;
    const baseBranch=createBranch?field(data.baseBranch,'base branch',1,180):branch;
    check(safeBranch(branch)&&safeBranch(baseBranch)&&(!createBranch||branch!==baseBranch),400,'Choose valid feature and base branches.');
    const clean=validateChangeSet({...current.input,files});
    for(const file of files){
      if(file.after?.trim()&&languageOf(file.path))check(file.validation?.exact&&file.validation.state==='completed',
        409,'Complete a Semgrep scan of each selected supported file at its exact current checkpoint.');
    }
    const input:CommitInput={repository:target.repo.name,branch,baseBranch,expectedHead:current.input.base,createBranch,
      title:commitText(data.title,'title'),description:commitText(data.description,'description'),files:clean.files};
    const frozen:Frozen={input,remoteId:target.repo.id,recordId,versions:Object.fromEntries(files.map(file=>[file.path,
      {version:file.checkpoint,hash:file.hash}])),validation:Object.fromEntries(files.map(file=>[file.path,file.validation])),canPublish:hasWriteAccess(target)};
    const betaRevision=target.publicationRevision?.('commit');
    if(betaRevision)frozen.betaRevision=betaRevision;
    const unresolved=()=>db.prepare([
      'SELECT id,reviewId,digest,state,payload,result,createdAt FROM prepush_publications',
      "WHERE repository=? COLLATE NOCASE AND branch=? AND state IN ('publishing','uncertain')",
    ].join(' ')).all(target.repo.name,branch) as PlanRow[];
    const attempts=unresolved();
    const previous=attempts[0];
    let reconciliation:{id:string;result:string}|undefined;
    if(previous){
      check(attempts.length===1&&previous.reviewId===reviewId&&previous.state==='uncertain'&&previous.result&&
        previous.digest===digest(previous.id+previous.payload)&&!createBranch&&frozen.canPublish,
        409,'This branch has an unresolved publication. Inspect it in GitHub before preparing another attempt.');
      const prior=JSON.parse(previous.payload) as Frozen;
      const outcome=JSON.parse(previous.result) as PublicationResult;
      check(outcome.branchCreated&&prior.input.createBranch&&prior.recordId===recordId&&prior.remoteId===target.repo.id&&
        prior.input.repository===input.repository&&prior.input.branch===input.branch&&prior.input.expectedHead===input.expectedHead&&
        prior.input.title===input.title&&prior.input.description===input.description&&
        JSON.stringify(prior.input.files)===JSON.stringify(input.files)&&JSON.stringify(prior.versions)===JSON.stringify(frozen.versions),
        409,'Only the exact original commit can be prepared for the branch created by this attempt.');
      const base=await target.get<{name:string;commit?:{sha:string}}>('/branches/'+encodeURIComponent(prior.input.baseBranch));
      check(base.name===prior.input.baseBranch&&base.commit?.sha===input.expectedHead,409,'The original base branch moved. Inspect the publication in GitHub.');
      reconciliation={id:previous.id,result:JSON.stringify({
        state:'partial',branchCreated:true,
        message:'Verified that the created branch remains at the approved base and the reviewed commit is absent.',
        previousState:previous.state,originalMessage:outcome.message,observedHead:input.expectedHead,reconciledAt:now(),
      })};
    }
    // This read-only check must confirm the new branch head and base blobs before resolving the earlier attempt.
    await verifyPublication(target,input);
    revalidate();ensureFresh(scope,reviewId,frozen);
    const planId=id();const payload=JSON.stringify(frozen);
    transaction(db,()=>{
      if(reconciliation)check(db.prepare("UPDATE prepush_publications SET state='partial',result=? WHERE id=? AND state='uncertain'")
        .run(reconciliation.result,reconciliation.id).changes===1,409,'The earlier publication changed. Refresh the review.');
      check(!unresolved().length,409,'A publication on this branch became unresolved.');
      db.prepare("UPDATE prepush_publications SET state='superseded' WHERE reviewId=? AND state='prepared'").run(reviewId);
      db.prepare("INSERT INTO prepush_publications (id,reviewId,repository,branch,digest,state,payload,createdAt) VALUES (?,?,?,?,?,'prepared',?,?)")
        .run(planId,reviewId,input.repository,branch,digest(planId+payload),payload,Date.now());
    });
    return preview(plan(reviewId,planId));
  }

  function invalidate(scope:Scope,reviewId:string,planId:string) {
    lookup(scope,reviewId);
    db.prepare("UPDATE prepush_publications SET state='superseded' WHERE id=? AND reviewId=? AND state='prepared'").run(planId,reviewId);
  }

  async function publish(scope:Scope,reviewId:string,data:Record<string,unknown>,resolveRepo:(id:string)=>Promise<Repo>,revalidate:()=>void) {
    lookup(scope,reviewId);
    const planId=field(data.plan,'publication preview',10,80);
    const row=plan(reviewId,planId);
    const frozen=JSON.parse(row.payload) as Frozen;
    const verify=()=>{
      revalidate();
      const latest=plan(reviewId,planId);
      check(latest.state==='publishing'&&latest.digest===row.digest,409,'Publication approval changed.');
      ensureFresh(scope,reviewId,frozen);
    };
    check(data.approved===true&&row.digest===data.digest&&row.digest===digest(row.id+row.payload)&&
      row.state==='prepared'&&row.createdAt>Date.now()-15*60_000,409,'Approve the exact current preview within 15 minutes.');
    check(frozen.canPublish,403,'Live publishing was unavailable when this preview was prepared.');
    ensureFresh(scope,reviewId,frozen);
    const target=await resolveRepo(frozen.recordId);
    revalidate();
    check(target.repo.id===frozen.remoteId&&hasWriteAccess(target),403,'The repository or write authorization changed.');
    check(target.publicationRevision?.('commit')===frozen.betaRevision,409,'Beta publication approval changed. Prepare a new preview.');
    ensureFresh(scope,reviewId,frozen);
    transaction(db,()=>{
      check(!db.prepare("SELECT 1 FROM prepush_publications WHERE repository=? COLLATE NOCASE AND branch=? AND state IN ('publishing','uncertain') LIMIT 1")
        .get(frozen.input.repository,frozen.input.branch),409,'There is an unresolved publication for this branch.');
      check(db.prepare("UPDATE prepush_publications SET state='publishing' WHERE id=? AND digest=? AND state='prepared'")
        .run(planId,row.digest).changes===1,409,'This preview was consumed or superseded.');
    });
    const result=await publishCommit(target,frozen.input,planId,verify);
    db.prepare('UPDATE prepush_publications SET state=?,result=? WHERE id=? AND state=?')
      .run(result.state,JSON.stringify(result),planId,'publishing');
    return preview(plan(reviewId,planId));
  }

  const summary=(files:ReviewFile[])=>files.map(file=>{
    const rows=changeRows(file.before,file.after);
    return {kind:changeKind(file),language:languageOf(file.path)??'other',added:rows.filter(row=>row.type==='addition').length,
      removed:rows.filter(row=>row.type==='deletion').length};
  });
  return {add,list,open,select,selectedFiles,summary,mark,bindScan,saveProposal,proposal,prepare,invalidate,publish};
}
