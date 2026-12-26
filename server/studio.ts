import { digest,id,now,type DB } from './db.ts';
import { redact,validSource } from './scanner.ts';
import { check } from './security.ts';
import { executionActions,executionLanguages,type Execution,type ExecutionAction,type ExecutionLanguage,type ExecutionResult,type StudioDebug } from '../shared/execution.ts';
import type { Scan } from '../shared/types.ts';
import type { StudioRunner } from './studio-client.ts';

const fields='id,language,action,status,exitCode,stdout,stderr,durationMs,truncated,version,sourceHash,startedAt,finishedAt';
const clean=(value:string)=>redact(value.replace(/[^\P{Cc}\n\t]/gu,'').replace(/\bBearer\s+[A-Za-z0-9._~-]+/gi,'Bearer [REDACTED]'));
export const safeOutput=(value:string)=>clean(value);
const fromRow=(row:unknown):Execution=>({...row as Execution,truncated:!!(row as Execution).truncated});
type Scope={workspace:string;user:string;scan:Scan};

export function createStudio(db:DB,runner?:StudioRunner) {
  const active=new Map<string,Promise<void>>();
  let closing=false;
  const capability=()=>closing||!runner?Promise.resolve({ready:false,busy:false}):runner.capability();
  function entry(scope:Scope,runId:string) {
    const row=db.prepare('SELECT '+fields+' FROM studio_executions WHERE workspaceId=? AND userId=? AND scanId=? AND id=?')
      .get(scope.workspace,scope.user,scope.scan.id,runId);
    check(row,404,'Execution not found.');
    return fromRow(row);
  }
  function history(scope:Scope) {
    return db.prepare('SELECT '+fields+' FROM studio_executions WHERE workspaceId=? AND userId=? AND scanId=? ORDER BY startedAt DESC,id DESC LIMIT 20')
      .all(scope.workspace,scope.user,scope.scan.id).map(row=>{
        const run=fromRow(row);
        const rescan=db.prepare('SELECT id,state,outcome,findingsCount FROM scans WHERE workspaceId=? AND parentScanId=? AND sha256=? ORDER BY startedAt DESC LIMIT 1')
          .get(scope.workspace,scope.scan.id,run.sourceHash) as Execution['rescan'];
        return rescan?{...run,rescan}:run;
      });
  }
  function finish(run:string,result:ExecutionResult) {
    db.prepare("UPDATE studio_executions SET status=?,exitCode=?,stdout=?,stderr=?,durationMs=?,truncated=?,finishedAt=? WHERE id=? AND status='running'")
      .run(result.status,result.exitCode,clean(result.stdout),clean(result.stderr),Math.round(result.durationMs),Number(result.truncated),now(),run);
  }
  function start(scope:Scope,source:string,version:number,action:unknown) {
    check(runner&&!closing,503,'Local execution is unavailable. Start the separate runner first.');
    check(active.size===0,429,'The local runner is handling another execution.');
    check(executionLanguages.includes(scope.scan.language as ExecutionLanguage),400,'This source language cannot be executed.');
    check(executionActions.includes(action as ExecutionAction)&&!(action==='test'&&scope.scan.language==='typescript'),400,'Unsupported operation for this runtime.');
    check(validSource(source)&&source.trim(),400,'Save a nonempty source snapshot within the supported size.');
    const run=id(),startedAt=now(),sourceHash=digest(source),language=scope.scan.language as ExecutionLanguage;
    db.prepare('INSERT INTO studio_executions (id,workspaceId,userId,scanId,version,sourceHash,language,action,status,startedAt) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(run,scope.workspace,scope.user,scope.scan.id,version,sourceHash,language,action as string,'running',startedAt);
    const op=runner.execute(run,{language,action:action as ExecutionAction,source})
      .then(result=>finish(run,result)).catch(()=>finish(run,{status:'unavailable',exitCode:null,
        stdout:'',stderr:'Execution could not be confirmed by the isolated local runner.',durationMs:Date.now()-Date.parse(startedAt),truncated:false}))
      .finally(()=>{
        active.delete(run);
        db.prepare("DELETE FROM studio_executions WHERE userId=? AND status<>'running' AND id NOT IN (SELECT id FROM studio_executions WHERE userId=? ORDER BY startedAt DESC,id DESC LIMIT 100)")
          .run(scope.user,scope.user);
      });
    active.set(run,op);
    return entry(scope,run);
  }
  async function cancel(scope:Scope,run:string) {
    let row=entry(scope,run);
    if(row.status!=='running')return row;
    check(runner,503,'The local runner is unavailable.');
    try {finish(run,await runner.cancel(run));}
    catch {
      row=entry(scope,run);
      check(row.status!=='running',503,'Cancellation could not be confirmed. The runner has a fixed execution deadline.');
    }
    return entry(scope,run);
  }
  function saveProposal(scope:Scope,run:string,proposal:NonNullable<StudioDebug['proposal']>) {
    db.prepare('UPDATE studio_executions SET proposalId=?,proposalSource=? WHERE id=? AND workspaceId=? AND userId=?')
      .run(proposal.id,proposal.source,run,scope.workspace,scope.user);
  }
  function proposed(scope:Scope,run:string,proposalId:unknown) {
    check(typeof proposalId==='string',400,'Choose a valid edit proposal.');
    const row=db.prepare('SELECT proposalSource FROM studio_executions WHERE id=? AND workspaceId=? AND userId=? AND scanId=? AND proposalId=?')
      .get(run,scope.workspace,scope.user,scope.scan.id,proposalId);
    check(typeof row?.proposalSource==='string',409,'This proposal is no longer available.');
    return row.proposalSource;
  }
  function removeProposal(run:string) {
    db.prepare('UPDATE studio_executions SET proposalId=NULL,proposalSource=NULL WHERE id=?').run(run);
  }
  async function drain() {
    closing=true;
    if(runner)await Promise.allSettled([...active.keys()].map(run=>runner.cancel(run)));
    await Promise.allSettled([...active.values()]);
  }
  return {capability,entry,history,start,cancel,saveProposal,proposed,removeProposal,drain};
}
