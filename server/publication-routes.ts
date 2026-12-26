import type { ServerResponse } from 'node:http';
import { id, digest, transaction, type DB } from './db.ts';
import { json } from './http-response.ts';
import { check, field, type limiter } from './security.ts';
import { compare, publicTarget, related, research } from './contribution-github.ts';
import { createContributions } from './contributions.ts';
import { advisePrePush, prePushTopics, reviewContribution, suggestCommit, type DetectiveProvider } from './detective.ts';
import { commitText, createPrePush } from './prepush.ts';
import { changeRows, unifiedChange } from '../shared/prepush.ts';
import type { ContributionKind, Target } from '../shared/contributions.ts';
import { languageOf } from './github.ts';
import { redact, validSource } from './scanner.ts';
import type { createGitHubApp, GitHubAppConfiguration } from './github-app.ts';
import type { scanRecords } from './scan-records.ts';
import type { createScanJobs } from './scan-jobs.ts';

type Records = Pick<ReturnType<typeof scanRecords>, 'workingCopy' | 'checkpoint' | 'scanSource' | 'scanRow'>;
type GitHubApp = ReturnType<typeof createGitHubApp>;

export function createPublicationRoutes({db, origin, githubApp, detective, firebaseBound, rates, useProviderSlot,
  workingCopy, checkpoint, scanSource, scanRow, startScan}: Records & {
  db: DB; origin: string; githubApp?: GitHubAppConfiguration | undefined; detective?: DetectiveProvider | undefined;
  firebaseBound: boolean; rates: ReturnType<typeof limiter>; useProviderSlot: <T>(work:()=>Promise<T>)=>Promise<T>;
  startScan: ReturnType<typeof createScanJobs>['startScan'];
}) {
  const beta = !!githubApp?.betaPublication;
  const prepush = createPrePush(db);
  const contributions = createContributions(db);
  return async ({res, route, method, urlQuery, scope, workspaceBody, revalidate, requireApp, appRecord, publisher}: {
    res: ServerResponse; route: string; method: string; urlQuery: URLSearchParams; scope: {workspace:string; user:string};
    workspaceBody: ()=>Promise<Record<string, unknown>>; revalidate: ()=>void;
    publisher: NonNullable<Parameters<GitHubApp['repository']>[2]>;
    requireApp: ()=>GitHubApp; appRecord: (id:string)=>Parameters<GitHubApp['repository']>[1] | undefined;
  }) => {
    const {workspace:w,user}=scope;
    if(route==='/contributions'||route.startsWith('/contributions/')) {
      check(origin==='http://127.0.0.1:5225'||!!firebaseBound,404,'Contribution review is available only on the local development instance.');
      const resolve=async(target:Target)=>{
        if(target.id) {
          const record=appRecord(target.id);
          check(record,404,'Select an imported GitHub repository in this workspace.');
          return requireApp().repository(scope,record,beta&&(action==='prepare'||action==='publish') ? publisher : undefined);
        }
        return publicTarget(target.name,githubApp?.transport);
      };
      if(route==='/contributions'&&method==='GET'){
        const kind=urlQuery.get('kind') as ContributionKind;
        check(['pull','issue','review'].includes(kind),400,'Choose a contribution type.');
        return json(res,200,contributions.list(scope,kind));
      }
      if(route==='/contributions'&&method==='POST'){
        rates('contribution-drafts:'+user,30,60_000);
        const data=await workspaceBody();
        return json(res,201,contributions.create(scope,data.input,data.publication));
      }
      const match=/^\/contributions\/(live_[a-f0-9-]+)(?:\/(research|related|compare|advice|prepare|publish|reconcile))?$/.exec(route);
      check(match,404,'Contribution draft route not found.');
      const draftId=match[1]!,action=match[2];
      if(!action&&method==='GET')return json(res,200,contributions.read(scope,draftId));
      if(!action&&method==='PATCH'){
        rates('contribution-save:'+user,60,60_000);
        const data=await workspaceBody();
        return json(res,200,contributions.save(scope,draftId,data.version,data.input));
      }
      check(method==='POST'&&action,404,'Contribution action not found.');
      const data=await workspaceBody();
      rates('contribution:'+action+':'+user,action==='advice'?3:20,60_000);
      if(action==='prepare')return json(res,200,await contributions.prepare(scope,draftId,data,resolve,revalidate));
      if(action==='publish')check(!firebaseBound||beta,403,'GitHub publication is disabled in this workspace.');
      if(action==='publish')return json(res,200,await contributions.publish(scope,draftId,data,resolve,revalidate));
      if(action==='reconcile')return json(res,200,await contributions.reconcile(scope,draftId,data,resolve,revalidate));
      const saved=contributions.read(scope,draftId);
      check(data.version===saved.version,409,'Save the current draft first.');
      const draft=saved.input;
      if(action==='advice')check(data.consent===true,403,'Explicit permission is required before sharing draft or repository excerpts.');
      const repo=await resolve(draft.target);
      const head=async()=>draft.kind==='pull'&&(draft.fork.id||draft.fork.name)?await resolve(draft.fork):repo;
      let result;
      if(action==='research')result=await research(repo);
      if(action==='related')result=await related(repo,field(data.keywords,'search words',2,120));
      if(action==='compare'){
        check(draft.kind!=='issue',400,'Choose a pull request draft or review.');
        result=(await compare(repo,await head(),draft)).result;
      }
      if(action==='advice'){
        const documents=data.includeEvidence===true?await research(repo):null;
        const pinned=draft.kind!=='issue'&&data.includeEvidence===true?(await compare(repo,await head(),draft)).result:null;
        if(pinned)check(data.baseRevision===pinned.baseRevision&&data.headRevision===pinned.headRevision,409,'Inspect the current pinned comparison before sharing its excerpts.');
        const excerpts=documents?.documents.filter(doc=>/CONTRIBUTING|PULL_REQUEST_TEMPLATE/i.test(doc.path)||doc.path===draft.template)
          .slice(0,4).map(doc=>doc.path+'\\n'+doc.text.slice(0,900)).join('\\n')??'';
        const evidence=pinned?JSON.stringify({base:pinned.baseRevision,head:pinned.headRevision,
          files:pinned.files.slice(0,8).map(file=>({path:file.path,patch:file.patch?.slice(0,1100)}))}):'';
        revalidate();
        check(contributions.read(scope,draftId).version===saved.version,409,'The contribution changed. Review the revised draft first.');
        result=await useProviderSlot(()=>reviewContribution(detective,{kind:draft.kind,title:draft.title,body:draft.body,
          evidence:[excerpts,evidence,...(data.includeEvidence===true?[saved.evidence]:[])].filter(Boolean).join('\\n')}));
      }
      revalidate();
      check(contributions.read(scope,draftId).version===saved.version,409,'The draft changed while this request was running.');
      return json(res,200,result);
    }
    if(route==='/prepush'||route.startsWith('/prepush/')) {
      const localhost=new URL(origin).hostname;
      check(localhost==='127.0.0.1'||localhost==='localhost'||localhost==='[::1]'||beta,404,'Local change reviews are available only on a loopback origin.');
      if(route==='/prepush'&&method==='GET')return json(res,200,prepush.list(scope));
      if(route==='/prepush'&&method==='POST'){
        rates('prepush-import:'+user,15,60_000);
        const reviewId=prepush.add(scope,await workspaceBody());
        return json(res,201,prepush.open(scope,reviewId));
      }
      const reviewRoute=/^\/prepush\/(live_[a-f0-9-]+)(?:\/(scan|mark|analysis|suggest|prepare|publish|invalidate|apply-edit))?$/.exec(route);
      check(reviewRoute,404,'Pre-push review route not found.');
      const reviewId=reviewRoute[1]!,action=reviewRoute[2];
      if(!action&&method==='GET')return json(res,200,prepush.open(scope,reviewId));
      check(method==='POST',405,'Method not allowed.');
      const data=await workspaceBody();
      if(action==='invalidate'){
        prepush.invalidate(scope,reviewId,field(data.plan,'publication preview',10,80));
        return json(res,200,{ok:true});
      }
      if(action==='apply-edit'){
        const proposalId=field(data.proposalId,'edit proposal',10,80);
        check(data.approved===true,400,'Explicit approval is required to apply this edit.');
        const edited=transaction(db,()=>{
          const proposal=prepush.proposal(scope,reviewId,proposalId);
          check(data.expectedVersion===proposal.version&&validSource(proposal.source),409,'Review the exact proposed source first.');
          const original=workingCopy(proposal.scanId,user)??checkpoint(proposal.scanId,user,scanSource(w,proposal.scanId),undefined);
          const saved=checkpoint(proposal.scanId,user,proposal.source,original);
          db.prepare('DELETE FROM prepush_proposals WHERE id=?').run(proposalId);
          return saved;
        });
        return json(res,200,edited);
      }
      if(action==='prepare'||action==='publish') {
        rates('prepush-publication:'+action+':'+user,8,60_000);
        const resolveRepo=(id:string)=>{
          const record=appRecord(id);
          check(record,404,'Choose an imported GitHub App repository in this workspace.');
          return requireApp().repository(scope,record,beta ? publisher : undefined);
        };
        if(action==='publish')check(!firebaseBound||beta,403,'GitHub publication is disabled in this workspace.');
        if(action==='publish')return json(res,200,await prepush.publish(scope,reviewId,data,resolveRepo,revalidate));
        const record=field(data.repositoryId,'imported GitHub repository',10,80);
        return json(res,200,await prepush.prepare(scope,reviewId,data,await resolveRepo(record),record,revalidate));
      }
      if(action==='suggest'){
        rates('detective-provider:'+user,5,60_000);
        check(data.consent===true,403,'Consent is required to send the change summary to the AI provider.');
        const {files}=prepush.selectedFiles(scope,reviewId,data.paths);
        const title=await useProviderSlot(()=>suggestCommit(detective,prepush.summary(files)));
        revalidate();
        return json(res,200,{title:commitText(title,'title')});
      }
      const {review,selected,file}=prepush.select(scope,reviewId,data.path);
      if(action==='mark'){
        prepush.mark(reviewId,file,data.hash);
        return json(res,200,{ok:true});
      }
      const language=languageOf(file.path);
      check(language&&validSource(file.after),422,'Choose a supported, nonempty JavaScript, TypeScript or Python file.');
      if(action==='scan'){
        check(file.checkpoint===0,409,'Rescan the edited checkpoint from Studio.');
        if(file.scanId) {
          const previous=scanRow(w,file.scanId);
          if(previous.state!=='failed'&&previous.state!=='timed_out')return json(res,200,previous);
        }
        const lines=changeRows(selected.before,selected.after).flatMap(row=>row.type==='addition'&&row.rightLine!==null?[row.rightLine]:[]);
        const scan=startScan(w,user,{},id(),{repositoryId:null,language,source:file.after,context:{
          id:reviewId,origin:'pre-push',repository:review.input.repository??'Local changes',baseRevision:review.input.base,
          headRef:review.input.branch??'Patch',headRevision:digest(file.after),path:file.path,addedLines:lines,
        }});
        prepush.bindScan(reviewId,selected,scan.id);
        return json(res,202,scan);
      }
      check(action==='analysis',404,'Pre-push review action not found.');
      check(data.consent===true,403,'Confirm consent before sharing any source or diff with the AI provider.');
      const topic=data.focus;
      check(typeof topic==='string'&&Object.hasOwn(prePushTopics,topic),400,'Choose a code review focus.');
      const source=file.after;
      check(redact(source)===source,422,'Remove secret-like material before sharing this checkpoint.');
      const propose=data.propose===true;
      if(propose)check(file.scanId&&scanRow(w,file.scanId).state==='completed',409,'Open a completed scan before requesting a Studio edit.');
      rates('detective-provider:'+user,5,60_000);
      const {replacement,...analysis}=await useProviderSlot(()=>advisePrePush(detective,{
        focus:topic as keyof typeof prePushTopics,language,source,diff:unifiedChange(file),propose,
      }));
      revalidate();
      const updated=prepush.select(scope,reviewId,data.path).file;
      check(updated.hash===file.hash&&updated.checkpoint===file.checkpoint&&updated.scanId===file.scanId,409,'The selected source changed while the provider answered.');
      const proposal=replacement?prepush.saveProposal(reviewId,file,replacement):undefined;
      return json(res,200,{...analysis,...(proposal?{proposal}:{})});
    }
  };
}
