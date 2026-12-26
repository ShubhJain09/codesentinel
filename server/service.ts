import { workspaceAdministration } from './workspace-admin-routes.ts';
import { createPublicationRoutes } from './publication-routes.ts';
import { createScanJobs } from './scan-jobs.ts';
import { json } from './http-response.ts';
import { scanRecords, visibleRepository } from './scan-records.ts';
import { dateWindow, workspaceInsights } from './workspace-insights.ts';
import { canAdmin, requireWorkspacePermission } from './workspace-authorization.ts';
import { connectedFirebaseSessions } from './firebase/connected-sessions.ts';
import { operationalPrefix, type OperationalStore } from './firebase/operational.ts';
import { acceptPolicies,createAccountSecurity,recordPolicies,type AccountSecurityConfig } from './account-security.ts';
import { applyProposal, boundProposal, sameProposal } from '../shared/proposals.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AcademicAccount, Finding, ReviewStatus, Workspace } from '../shared/types.ts';
import { validate } from '../design/workspace/phase-6b/contracts/validate.ts';
import { accountFor, createWorkspace, digest, id, issueSession, now, transaction, workspaceList, type DB } from './db.ts';
import { audit, parseProfile } from './accounts.ts';
import { githubReader, type GitHubConfiguration } from './github.ts';
import { createGitHubApp,githubAppCallback,type GitHubAppConfiguration } from './github-app.ts';
import { workspaceGitHub } from './workspace-github-routes.ts';
import { debugExecution,investigate,topics,type DetectiveProvider } from './detective.ts';
import { createStudio } from './studio.ts';
import type { StudioRunner } from './studio-client.ts';
import { pullOptions } from './pulls.ts';
import { redact, SEMGREP_VERSION, validSource } from './scanner.ts';
import { body, check, cookie, field, hashPassword, HttpError, limiter,  requestSession, validPassword, verifyPassword } from './security.ts';

type Options = {
  db: DB;
  origin: string;
  engine: string;
  engineReady: boolean;
  firebaseHosted?: boolean;
  operationalStore?: OperationalStore | undefined;
  fixtures: {flagged: string; safe: string; rulesDigest: string};
  studioRunner?: StudioRunner|undefined; detective?: DetectiveProvider; github?:GitHubConfiguration|undefined; githubApp?:GitHubAppConfiguration|undefined; registrationCode?:string|undefined; accountSecurity?:AccountSecurityConfig|undefined;
};
const statuses = new Set<ReviewStatus>(['open','in_review','resolved','false_positive','accepted_risk']);
const keyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const pathPrefix = '/api/academic/v1';
// Check the browser origin, session and workspace access before dispatching API requests.
export function createApi(options: Options) {
  const { db, engine, engineReady, fixtures } = options;
  const secure = new URL(options.origin).protocol === 'https:';
  const rates = limiter();
  const studio=createStudio(db,options.studioRunner);
  let activeProviderRequests=0;
  async function useProviderSlot<T>(work:()=>Promise<T>):Promise<T> {
    check(activeProviderRequests<3,429,'AI assistance is busy. Try again shortly or use rule guidance.');
    rates('detective-service',30,60_000);
    activeProviderRequests++;
    try { return await work(); }
    finally { activeProviderRequests--; }
  }
  const github=options.github?githubReader(options.github):undefined;
  const verifyFirebaseSession=options.accountSecurity?.validateFirebaseSession;
  const firebaseSessions=verifyFirebaseSession?connectedFirebaseSessions(db,verifyFirebaseSession):undefined;
  const githubApp=options.githubApp?createGitHubApp(db,options.githubApp,options.origin):undefined;
  const registration:'invite'|'open'=options.registrationCode?'invite':'open';

  const { recentScans, scanRow, scanSource, workingCopy, checkpoint, copyVersion, scanDetail, findingRow } = scanRecords(db);
  const { overview, dashboard } = workspaceInsights(db,recentScans);

  const scans = createScanJobs({db, engine, engineReady, fixtures, rates, scanRow});
  const { startScan } = scans;
  const publication = createPublicationRoutes({db, origin:options.origin, githubApp:options.githubApp, detective:options.detective,
    firebaseBound:!!firebaseSessions, rates, useProviderSlot, workingCopy, checkpoint, scanSource, scanRow, startScan});

  const detective=options.detective?'provider':'rules';
  const ai={detective,...(options.detective?{detectiveIdentity:{provider:options.detective.provider,model:options.detective.model}}:{})} as const;
  function authSnapshot(token:string|undefined,authStep?:'two-factor'|'verify-email') {
    const account=accountFor(db,token);
    return {account,workspaces:account&&!account.mustChange?workspaceList(db,account.id):[],...ai,registration,security:auth.info,
      ...(account?{onboarding:{required:auth.profile.required(account.id),pending:auth.profile.needsAttention(account.id)}}:{}),...(authStep?{authStep}:{})};
  }
  const auth:ReturnType<typeof createAccountSecurity>=createAccountSecurity({
    ...options.accountSecurity,oauth:options.accountSecurity?.oauth??{},db,origin:options.origin,registrationCode:options.registrationCode,json,firestoreMetrics:options.operationalStore?.metrics,firestoreOrganizations:options.operationalStore?.organizations,rememberFirebaseBrowser:options.operationalStore?.rememberBrowserProof,bindFirebaseSession:firebaseSessions?.bind,
    snapshot:authSnapshot,
  });
  const operational=!options.firebaseHosted&&options.operationalStore&&options.accountSecurity?.firebaseIdentity
    ? options.operationalStore.route({db,verify:options.accountSecurity.firebaseIdentity,passwordProof:options.accountSecurity.firebasePassword},{engine,engineReady,rulesDigest:fixtures.rulesDigest},json)
    : undefined;
  async function handle(req: IncomingMessage, res: ServerResponse, url: URL) {
    const method = req.method ?? 'GET';
    const path = url.pathname;
    if (method !== 'GET') {
      check(['POST', 'PATCH', 'DELETE'].includes(method), 405, 'Method not allowed.');
      check(req.headers.origin === options.origin, 403, 'Use the same-origin workspace.');
    }
    if (method === 'GET' && path === '/api/health') {
      return json(res, 200, {status:'ok', scanner: engineReady ? SEMGREP_VERSION : 'unavailable', detective});
    }
    const token = requestSession(req);
    const account = accountFor(db, token);
    if(firebaseSessions&&account&&token&&!(method==='POST'&&path===pathPrefix+'/logout')){
      const valid=await firebaseSessions.valid(digest(token),account.id);
      if(!valid){
        db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token));
        res.setHeader('Set-Cookie',cookie('',secure,0));
        if(path===pathPrefix+'/session')return json(res,200,authSnapshot(undefined));
        if(path==='/api/v1/session')return json(res,200,{version:1,data:{state:'anonymous'}});
        check(false,401,'Your session has ended. Sign in again.');
      }
    }
    if(path.startsWith(operationalPrefix+'/')){
      check(!options.firebaseHosted,404,'Endpoint not found.');
      if(operational)return operational(req,res,url);
    }
    if (method === 'GET' && path === '/api/v1/session') {
      const data = account ? {
        version: 1, data: {state:'authenticated', actor:{id:account.id, displayName:account.name}, workspaces:(account.mustChange||auth.profile.required(account.id)?[]:workspaceList(db, account.id)).map(workspace => ({
          id:workspace.id,name:workspace.name,capabilities:{canReadSource:true,canRunScan:true,canReview:true,canManageIntegration:!!(github||githubApp)&&canAdmin(workspace.role)},
        }))},
      } : {version:1,data:{state:'anonymous'}};
      check(validate('SessionResponse', data).ok, 500, 'Session response could not be validated.');
      return json(res, 200, data);
    }
    if (method==='GET'&&path===pathPrefix+'/session') {
      const authStep=!account?auth.step(req):undefined;
      const profile=account&&firebaseSessions?await options.operationalStore?.connectedProfile(account.id).read()
        .catch(()=>check(false,503,'Your profile is temporarily unavailable. Try again shortly.')):undefined;
      const state=authSnapshot(token,authStep);
      return json(res,200,{...state,account:state.account&&profile?{...state.account,...profile}:state.account});
    }
    if(method==='GET'&&path===githubAppCallback) {
      check(githubApp,503,'GitHub App repository access is unconfigured.');
      return githubApp.finish(req,res,url,auth.profile.required,firebaseSessions?.valid);
    }
    if(options.accountSecurity?.firebaseLive&&method!=='GET'&&path.startsWith(pathPrefix+'/account/security')&&path!==pathPrefix+'/account/security/reauth'){
      const verifier=options.accountSecurity.firebaseIdentity;
      check(account&&token&&verifier&&await options.operationalStore?.verifyBrowserUser(token,account,verifier),
        403,'Confirm your Firebase identity before changing account security.');
      check(accountFor(db,token)?.id===account.id,401,'Your session has ended.');
    }
    if(path.startsWith(pathPrefix+'/')&&await auth.route(req,res,url,path.slice(pathPrefix.length)))return;
    check(account, 401, 'Sign in to access the connected workspace.');
    const authenticatedBody = async () => {
      const data = await body(req);
      check(accountFor(db, token)?.id === account.id, 401, 'Your session has ended.');
      return data;
    };
    if (method === 'POST' && path === pathPrefix + '/logout') {
      db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token!));
      auth.event(account.id,'Signed out');
      res.setHeader('Set-Cookie', cookie('', secure, 0));
      return json(res, 200, {account:null,workspaces:[],...ai,registration,security:auth.info});
    }
    check(!options.accountSecurity?.firebaseLive||firebaseSessions,404,'Connected workspace services are unavailable.');
    check(!auth.profile.required(account.id),403,'Complete your profile before opening the workspace.');
    if (method === 'PATCH' && path === pathPrefix + '/profile') {
      check(!account.mustChange,403,'Change the temporary password first.');
      const data = await authenticatedBody();
      const profile=parseProfile(data);
      const cloud=firebaseSessions?options.operationalStore?.connectedProfile(account.id):undefined;
      if(cloud){
        check(!db.prepare('SELECT id FROM users WHERE username=? AND id<>?').get(profile.username,account.id),409,'Username is unavailable.');
        check(await firebaseSessions?.valid(digest(token!),account.id),401,'Your session has ended.');
        await cloud.save(profile).catch(()=>check(false,503,'Your profile could not be saved. Try again shortly.'));
      }
      transaction(db,()=>{
        check(accountFor(db,token)?.id===account.id,401,'Your session has ended.');
        check(!db.prepare('SELECT id FROM users WHERE username=? AND id<>?').get(profile.username,account.id),409,'Username is unavailable.');
        db.prepare('UPDATE users SET name=?,username=?,bio=?,github=?,avatar=?,birthDate=? WHERE id=?')
          .run(profile.name,profile.username,profile.bio,profile.github,profile.avatar,profile.birthDate,account.id);
      });
      return json(res,200,{account:accountFor(db,token),workspaces:workspaceList(db,account.id),...ai,registration,security:auth.info});
    }
    if (method === 'POST' && path === pathPrefix + '/password') {
      check(!options.accountSecurity?.firebaseLive,404,'Use the password reset link for this account.');
      rates('password:' + account.id, 5, 60_000);
      const data = await authenticatedBody();
      const next=validPassword(data.password);
      const user=db.prepare('SELECT password,acceptedAt,totpSecret FROM users WHERE id=?').get(account.id)!;
      const record=String(user.password);
      const sessionHash=digest(token!);
      if(!user.acceptedAt)acceptPolicies(data);
      if(!record||(!account.mustChange&&user.totpSecret))auth.sensitive(account.id,sessionHash);
      if(record) {
        const previous=validPassword(data.previous,1);
        check(previous!==next,400,'Choose a new password.');
        check(await verifyPassword(previous,record),403,'Current password is incorrect.');
      }
      const hash = await hashPassword(next);
      transaction(db, () => {
        check(accountFor(db, token), 401, 'Your session has ended.');
        const result=db.prepare("UPDATE users SET password=?,mustChange=0,acceptedAt=CASE WHEN acceptedAt='' THEN ? ELSE acceptedAt END WHERE id=? AND password=?")
          .run(hash,now(),account.id,record);
        check(result.changes === 1, 409, 'The password changed. Sign in again before retrying.');
        if(!user.acceptedAt)recordPolicies(db,account.id);
        auth.invalidate(account.id);
        auth.event(account.id,'Password changed');
        const current=issueSession(db,account.id);
        res.setHeader('Set-Cookie',cookie(current,secure));
        const managed=db.prepare('SELECT managedBy FROM users WHERE id=?').get(account.id)?.managedBy;
        if(typeof managed==='string') audit(db,managed,account.id,account.id,'account.password-change');
      });
      return json(res, 200, {changed:true,passwordNotice:await auth.notifyPasswordChange(account.id)});
    }
    check(!account.mustChange,403,'Change the temporary password before using your workspace.');
    if (method === 'POST' && path === pathPrefix + '/workspaces') {
      check(!account.managed,403,'Managed accounts belong to their issuing organization.');
      rates('workspaces:' + account.id, 6, 60_000);
      const data = await authenticatedBody();
      check(workspaceList(db, account.id).length < 40, 409, 'Workspace limit reached.');
      const workspace = transaction(db, () => createWorkspace(db, account.id, field(data.name, 'organization name', 2, 70), 'organization'));
      return json(res, 201, {account, workspaces:workspaceList(db, account.id), workspace, ...ai,registration,security:auth.info});
    }
    const match = path.match(/^\/api\/academic\/v1\/workspaces\/(live_[a-f0-9-]+)(\/.*)$/);
    check(match, 404, 'Endpoint not found.');
    const workspace = workspaceList(db, account.id).find(item => item.id === match[1]);
    check(workspace, 404, 'Workspace not found.');
    const route = match[2]!;
    return workspaceAction(req, res, workspace, account, route, method,url.searchParams);
  }

  async function workspaceAction(req: IncomingMessage, res: ServerResponse, workspace: Workspace, account: AcademicAccount, route: string, method: string,urlQuery:URLSearchParams) {
    const w = workspace.id;
    const user = account.id;
    const scope={workspace:w,user};
    const revalidate=(minimumRole?:'admin'|'owner')=>
      requireWorkspacePermission(db,scope,requestSession(req),minimumRole);
    const workspaceBody = async (minimumRole?: 'admin' | 'owner') => {
      const data=await body(req);
      if(firebaseSessions){
        const token=requestSession(req);
        check(token&&await firebaseSessions.valid(digest(token),user),401,'Your session has ended.');
      }
      revalidate(minimumRole);
      return data;
    };
    const requireApp=()=>{
      check(githubApp,503,'GitHub App repository access is unconfigured.');
      return githubApp;
    };
    const appRecord=(recordId:string)=>db.prepare([
      'SELECT r.id,r.name,a.remoteId,a.installation FROM github_app_repositories a JOIN repositories r ON r.id=a.repositoryId',
      'WHERE r.workspaceId=? AND r.id=?',
    ].join(' ')).get(w,recordId) as {id:string;name:string;remoteId:number;installation:number}|undefined;
    const accessRepository=async(recordId:string|null)=>{
      const record=recordId?appRecord(recordId):undefined;
      if(record) {
        rates('github-record-access:'+user,60,60_000);
        await requireApp().repository(scope,record);
        revalidate();
      }
    };
    const accessScan=async(scanId:string)=>{
      const entry=db.prepare('SELECT repositoryId,privateUserId FROM scans WHERE workspaceId=? AND id=?').get(w,scanId);
      check(entry&&(entry.privateUserId===null||entry.privateUserId===user),404,'Scan not found.');
      await accessRepository(entry.repositoryId===null?null:String(entry.repositoryId));
    };
    const allowedRecords=async()=>{
      const records=await githubApp?.authorizedRecords(scope);
      revalidate();
      return JSON.stringify(records??[]);
    };
    const selectedDateWindow=()=>{
      const days=urlQuery.get('days');
      check(!days||['7','14','30'].includes(days),400,'Choose a 7, 14 or 30 day range.');
      return days?dateWindow(Number(days)):[];
    };
    const requireVisibleRepository=(id:string|null,allowed:string)=>{
      if(!id)return;
      check(/^live_[a-f0-9-]+$/.test(id)&&db.prepare('SELECT 1 FROM repositories WHERE workspaceId=? AND id=? AND '+
        visibleRepository('repositories.id')).get(w,id,allowed),404,'Repository not found in this workspace.');
    };
    if (route === '/contributions' || route.startsWith('/contributions/') || route === '/prepush' || route.startsWith('/prepush/')) {
      const checkWorkspace=()=>{
        requireWorkspacePermission(db,scope,requestSession(req),'admin');
        check(db.prepare(`SELECT 1 FROM users JOIN workspaces ON workspaces.id=?
          WHERE users.id=? AND users.emailVerifiedAt IS NOT NULL AND workspaces.kind='organization'`).get(w,user),
          403,'Beta publication requires a verified organization administrator.');
      };
      const verifySession=async()=>{
        const token=requestSession(req);
        check(token&&firebaseSessions&&await firebaseSessions.valid(digest(token),user),401,'Your session has ended.');
        checkWorkspace();
      };
      return publication({res, route, method, urlQuery, scope, workspaceBody, revalidate, requireApp, appRecord,
        publisher:{verifySession,checkWorkspace}});
    }
    const requireGitHub=()=>{
      check(github,503,'GitHub setup required. Configure a public repository allowlist and enable public reads or supply a scoped read-only credential.');
      return github;
    };
    const githubRecord=(id:string)=>{
      const repository=db.prepare("SELECT name FROM repositories WHERE id=? AND workspaceId=? AND kind='github'").get(id,w);
      check(typeof repository?.name==='string'&&!appRecord(id),404,'Verified public repository record not found.');
      return repository.name;
    };
    if (/^\/github(?:-app)?(?:\/|$)/.test(route)&&await workspaceGitHub({req, res, route, method, scope, workspace, urlQuery,
      db, github, githubApp, requireApp, appRecord, requireGitHub, githubRecord, workspaceBody, allowedRecords, revalidate, rates})) return;
    if (method === 'GET' && route === '/sample-pulls') return json(res,200,pullOptions);
    if (method === 'GET' && route === '/overview') return json(res, 200, overview(w,await allowedRecords(),user));
    if (method === 'GET' && route === '/overview/dashboard') {
      const range=urlQuery.get('days')??'7';
      const repository=urlQuery.get('repository');
      check(['7','14','30'].includes(range),400,'Choose a 7, 14 or 30 day range.');
      check(!repository||/^live_[a-f0-9-]+$/.test(repository),400,'Choose a workspace repository.');
      return json(res,200,dashboard(w,await allowedRecords(),user,Number(range),repository));
    }
    if (method === 'GET' && route === '/repositories') {
      return json(res, 200, db.prepare('SELECT id,name,kind,CASE WHEN EXISTS (SELECT 1 FROM github_app_repositories a WHERE a.repositoryId=repositories.id) THEN \'app\' END AS integration FROM repositories WHERE workspaceId=? AND '+visibleRepository('repositories.id')+' ORDER BY name LIMIT 100')
        .all(w,await allowedRecords()));
    }
    const repositoryPath = route.match(/^\/repositories\/(live_[a-f0-9-]+)$/);
    if (method === 'GET' && repositoryPath) {
      const repository = db.prepare('SELECT id,name,kind FROM repositories WHERE workspaceId=? AND id=?').get(w, repositoryPath[1]!);
      check(repository, 404, 'Repository not found.');
      await accessRepository(repositoryPath[1]!);
      return json(res, 200, appRecord(repositoryPath[1]!) ? {...repository,integration:'app'} : repository);
    }
    if (method === 'POST' && route === '/repositories') {
      check(canAdmin(workspace.role), 403, 'Only workspace administrators can create repository records.');
      const data = await workspaceBody('admin');
      const name = field(data.name, 'repository name', 2, 100);
      check(/^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)?$/i.test(name), 400, 'Use a repository name or an owner/name pair.');
      check(!db.prepare('SELECT id FROM repositories WHERE workspaceId=? AND name=? COLLATE NOCASE').get(w, name), 409, 'Repository record already exists.');
      const repository = {id:id(), name, kind:'local'};
      db.prepare('INSERT INTO repositories VALUES (?,?,?,?)').run(repository.id, w, name, 'local');
      return json(res, 201, repository);
    }
    if (/^\/(?:members|managed-accounts|audit|admin)(?:\/|$)/.test(route)&&
      await workspaceAdministration({db, req, res, workspace, user, route, method, firebaseBound:!!firebaseSessions, rates,
      workspaceBody, allowedRecords, revalidate, overview, engineReady})) return;
    if (method === 'GET' && route === '/scans') {
      const repository=urlQuery.get('repository');
      const allowed=await allowedRecords();
      requireVisibleRepository(repository,allowed);
      return json(res, 200, recentScans(w,100,allowed,user,repository??undefined,selectedDateWindow()));
    }
    if (method === 'POST' && route === '/scans') {
      const key = req.headers['idempotency-key'];
      check(typeof key === 'string' && keyPattern.test(key), 400, 'A valid idempotency key is required.');
      const data=await workspaceBody();
      let imported:Parameters<typeof startScan>[4];
      if(typeof data.githubRepositoryId==='string') {
        rates('github:'+user,15,60_000);
        const record=appRecord(data.githubRepositoryId);
        check(typeof data.head==='string'&&typeof data.path==='string',400,'Choose a pinned revision and supported file.');
        if(record&&typeof data.branch==='string'){
          const repo=await requireApp().repository(scope,record);
          imported={...await repo.branchFile(data.branch,data.head,data.path),repositoryId:record.id};
        }else{
          check(typeof data.base==='string'&&typeof data.number==='number',400,'Choose a pinned pull request and supported changed file.');
          const snapshot=record?await (await requireApp().repository(scope,record)).reader.file(data.number,data.path,data.base,data.head):
            await requireGitHub().file(githubRecord(data.githubRepositoryId),data.number,data.path,data.base,data.head);
          imported={...snapshot,repositoryId:data.githubRepositoryId};
        }
        revalidate();
      }else if(typeof data.copyId==='string'){
        const copy=db.prepare('SELECT c.scanId FROM working_copies c JOIN scans s ON s.id=c.scanId WHERE c.id=? AND c.userId=? AND s.workspaceId=?')
          .get(data.copyId,user,w);
        if(copy)await accessScan(String(copy.scanId));
      }else if(typeof data.repositoryId==='string'){
        await accessRepository(data.repositoryId);
      }
      const scan=startScan(w,user,data,key,imported);
      res.setHeader('Location', pathPrefix + '/workspaces/' + w + '/scans/' + scan.id);
      return json(res, 202, scan);
    }
    if (method === 'GET' && route === '/findings') {
      const repository=urlQuery.get('repository');
      const allowed=await allowedRecords();
      requireVisibleRepository(repository,allowed);
      const window=selectedDateWindow();
      return json(res, 200, db.prepare([
        'SELECT f.id,f.scanId,f.ruleId,f.severity,f.fileName,f.line,f.message,f.status,f.reviewVersion,f.fingerprint,',
        "s.repositoryId,COALESCE(json_extract(s.context,'$.repository'),r.name) AS repositoryName,",
        "json_extract(s.context,'$.headRevision') AS revision,s.startedAt",
        'FROM findings f JOIN scans s ON s.id=f.scanId LEFT JOIN repositories r ON r.workspaceId=s.workspaceId AND r.id=s.repositoryId',
        'WHERE s.workspaceId=? AND '+visibleRepository('s.repositoryId')+' AND (s.privateUserId IS NULL OR s.privateUserId=?)',
        repository?' AND s.repositoryId=?':'',window.length?' AND s.startedAt>=? AND s.startedAt<?':'',
        'ORDER BY s.startedAt DESC,f.line,f.id LIMIT 500',
      ].join(' ')).all(w,allowed,user,...(repository?[repository]:[]),...window));
    }
    const comparison = route.match(/^\/scans\/(live_[a-f0-9-]+)\/compare\/(live_[a-f0-9-]+)$/);
    if (comparison && method==='GET') {
      await accessScan(comparison[1]!);
      await accessScan(comparison[2]!);
      const prior=scanDetail(w,comparison[1]!);
      const next=scanDetail(w,comparison[2]!);
      const a=prior.scan,b=next.scan;
      const workCopy=(!a.context||a.context.origin==='github-branch')&&!b.context&&b.parentScanId===a.id;
      const pull=a.context&&b.context&&a.context.origin!=='github-branch'&&b.context.origin!=='github-branch'
        &&a.context.origin!=='pre-push'&&b.context.origin!=='pre-push'&&a.context.id===b.context.id&&a.context.path===b.context.path&&a.context.baseRevision===b.context.baseRevision
        &&a.context.origin===b.context.origin&&a.context.repository===b.context.repository;
      const branch=a.context?.origin==='github-branch'&&b.context?.origin==='github-branch'&&a.repositoryId===b.repositoryId
        &&a.context.id===b.context.id&&a.context.path===b.context.path;
      check(a.id!==b.id&&a.state==='completed'&&b.state==='completed'&&a.filesChecked===1&&b.filesChecked===1
        &&a.rulesDigest===b.rulesDigest&&a.engineVersion===b.engineVersion&&a.fileName===b.fileName&&a.language===b.language
        &&(workCopy||pull||branch)&&[...prior.findings,...next.findings].every(f=>f.fingerprint),409,
        'Choose two completed scans with the same scope, file, and rule version. A whole-file Studio scan cannot be compared with an added-line report.');
      const remaining=new Map<string,Finding[]>();
      for (const f of prior.findings) remaining.set(f.fingerprint!,[...(remaining.get(f.fingerprint!)??[]),f]);
      const introduced:Finding[]=[],unchanged:Finding[]=[];
      for (const f of next.findings) (remaining.get(f.fingerprint!)?.shift()?unchanged:introduced).push(f);
      return json(res,200,{baseline:a.id,current:b.id,introduced,unchanged,resolved:[...remaining.values()].flat()});
    }
    const executionPath=route.match(/^\/scans\/(live_[a-f0-9-]+)\/executions(?:\/(live_[a-f0-9-]+)(?:\/(cancel|debug|approve|reject))?)?$/);
    if(executionPath) {
      await accessScan(executionPath[1]!);
      const scan=scanRow(w,executionPath[1]!);
      check(scan.state==='completed',409,'Studio requires a completed scan.');
      const scope={workspace:w,user,scan};
      const runId=executionPath[2],operation=executionPath[3];
      if(method==='GET'&&!operation){
        if(runId)return json(res,200,studio.entry(scope,runId));
        const state=await studio.capability();
        check(accountFor(db,requestSession(req))?.id===user&&db.prepare('SELECT 1 FROM memberships WHERE workspaceId=? AND userId=?').get(w,user),
          401,'Workspace access ended.');
        return json(res,200,{...state,runs:studio.history(scope),canDebug:!!options.detective&&scan.context?.origin==='sample-pr'});
      }
      check(method==='POST',405,'Method not allowed.');
      const data=await workspaceBody();
      const latest=workingCopy(scan.id,user);
      const currentSource=latest?.source??scanSource(w,scan.id);
      if(!runId){
        rates('studio-launch:'+user,12,60_000);
        check(data.expectedVersion===(latest?.version??0),409,'The working copy changed. Reload before executing this snapshot.');
        const execution=studio.start(scope,currentSource,latest?.version??0,data.action);
        return json(res,202,execution);
      }
      if(operation==='cancel')return json(res,200,await studio.cancel(scope,runId));
      const run=studio.entry(scope,runId);
      if(operation==='reject'){
        studio.proposed(scope,runId,data.proposalId);
        studio.removeProposal(runId);
        return json(res,200,{ok:true});
      }
      check(run.sourceHash===digest(currentSource)&&run.version===(latest?.version??0),409,
        'This execution belongs to a different checkpoint. Run the current source first.');
      if(operation==='debug'){
        check(data.share===true&&scan.context?.origin==='sample-pr',403,'Explicit sharing is available only for curated synthetic working copies.');
        check(run.status==='failed'||run.status==='timed_out',409,'Select a failed execution with a diagnostic.');
        rates('detective-provider:'+user,5,60_000);
        const answer=await useProviderSlot(()=>debugExecution(options.detective,run,currentSource,data.propose===true));
        const actor=accountFor(db,requestSession(req));
        check(actor?.id===user&&!actor.mustChange&&db.prepare('SELECT 1 FROM memberships WHERE workspaceId=? AND userId=?').get(w,user),
          401,'Workspace access ended.');
        check((workingCopy(scan.id,user)?.version??0)===run.version,409,'The checkpoint changed while the provider was responding.');
        if(answer.proposal)studio.saveProposal(scope,runId,answer.proposal);
        return json(res,200,answer);
      }
      if(operation==='approve'){
        check(data.expectedVersion===run.version,409,'Reload the checkpoint before approving.');
        const approved=transaction(db,()=>{
          const source=studio.proposed(scope,runId,data.proposalId);
          check(validSource(source),409,'The proposed source is invalid.');
          const original=latest??checkpoint(scan.id,user,currentSource,undefined);
          const saved=checkpoint(scan.id,user,source,original);
          studio.removeProposal(runId);
          return saved;
        });
        return json(res,200,approved);
      }
      throw new HttpError(404,'Execution action not found.');
    }
    const checkpointPath=route.match(/^\/scans\/(live_[a-f0-9-]+)\/copy\/versions(?:\/([1-9][0-9]{0,8}))?$/);
    if (checkpointPath&&method==='GET') {
      await accessScan(checkpointPath[1]!);
      const scan=scanRow(w,checkpointPath[1]!);
      const copy=db.prepare('SELECT id FROM working_copies WHERE scanId=? AND userId=?').get(scan.id,user);
      if (checkpointPath[2]) {
        check(copy,404,'Checkpoint not found.');
        const version=db.prepare('SELECT version,source,updatedAt FROM checkpoint_versions WHERE copyId=? AND version=?')
          .get(copy.id!,Number(checkpointPath[2]));
        check(version,404,'Checkpoint not found.');
        return json(res,200,version);
      }
      return json(res,200,copy?db.prepare('SELECT version,updatedAt FROM checkpoint_versions WHERE copyId=? ORDER BY version DESC').all(copy.id!):[]);
    }
    const scanPath = route.match(/^\/scans\/(live_[a-f0-9-]+)(\/copy)?$/);
    if(scanPath)await accessScan(scanPath[1]!);
    if (scanPath && method === 'GET' && !scanPath[2]) return json(res, 200, scanDetail(w, scanPath[1]!));
    if (scanPath && scanPath[2] && method === 'GET') {
      const scan = scanRow(w, scanPath[1]!);
      check(scan.state === 'completed', 409, 'Studio requires a completed scan.');
      return json(res,200,workingCopy(scan.id,user)??null);
    }
    if (scanPath && scanPath[2] && method === 'POST') {
      const scan = scanRow(w, scanPath[1]!);
      check(scan.state === 'completed', 409, 'Studio requires a completed scan.');
      const data = await workspaceBody();
      const {source, expectedVersion} = data;
      check(validSource(source), 400, 'Provide supported source within 32 KiB and 800 lines.');
      const expected=copyVersion(expectedVersion);
      const copy=transaction(db,()=>{
        const existing=workingCopy(scan.id,user);
        check((existing?.version??0)===expected,409,'The working copy changed. Reload before saving.');
        return checkpoint(scan.id,user,source,existing);
      });
      return json(res,200,copy);
    }
    const findingPath = route.match(/^\/findings\/(live_[a-f0-9-]+)(\/reviews|\/detective|\/proposal)?$/);
    check(findingPath, 404, 'Endpoint not found.');
    const found = findingRow(w, findingPath[1]!);
    await accessScan(found.scanId);
    const resource = findingPath[2];
    if (method === 'GET' && !resource) return json(res, 200, found);
    if (method === 'GET' && resource === '/reviews') {
      return json(res, 200, db.prepare('SELECT r.status,r.rationale,u.username AS actor,r.version,r.createdAt FROM reviews r JOIN users u ON u.id=r.userId WHERE r.findingId=? ORDER BY r.version DESC LIMIT 100').all(found.id));
    }
    if (method === 'POST' && resource === '/reviews') {
      const data = await workspaceBody();
      const status = data.status as ReviewStatus;
      const rationale = typeof data.rationale === 'string' ? data.rationale.trim() : '';
      const rationaleSize = [...rationale].length;
      check(statuses.has(status) && rationaleSize <= 1000 && (status !== 'accepted_risk' || rationaleSize >= 8), 400, 'Accepted risk requires a rationale of 8–1,000 characters.');
      const version = found.reviewVersion + 1;
      check(data.expectedVersion === found.reviewVersion, 409, 'The review state changed. Reload before saving.');
      const event = {status, rationale:redact(rationale),actor:account.username,version,createdAt:now()};
      transaction(db, () => {
        const updated = db.prepare('UPDATE findings SET status=?,reviewVersion=? WHERE id=? AND reviewVersion=?').run(status, version, found.id, found.reviewVersion);
        check(updated.changes === 1, 409, 'The review state changed. Reload before saving.');
        db.prepare('INSERT INTO reviews VALUES (?,?,?,?,?,?)').run(found.id, version, user, status, event.rationale, event.createdAt);
      });
      return json(res, 201, event);
    }
    if (method==='POST'&&resource==='/proposal') {
      const data=await workspaceBody();
      const expectedVersion=copyVersion(data.expectedVersion);
      const scan=scanRow(w,found.scanId);
      const original=scanSource(w,scan.id);
      const expected=boundProposal(original,found,scan);
      check(expected&&sameProposal(data.proposal,expected),400,'The proposal must match the finding, file, and source revision.');
      const copy=transaction(db,()=>{
        const current=workingCopy(scan.id,user);
        check((current?.version??0)===expectedVersion,409,'The working copy changed. Reload before approving the edit.');
        const proposal=applyProposal(current?.source??original,expected);
        check(validSource(proposal),409,'The proposed line changed. Review the current checkpoint before approving an edit.');
        const before=current??checkpoint(scan.id,user,original,undefined);
        return checkpoint(scan.id,user,proposal,before);
      });
      return json(res,200,copy);
    }
    if (method === 'POST' && resource === '/detective') {
      const data = await workspaceBody();
      if (data.useProvider===true) rates('detective-provider:'+user,5,60_000);
      else rates('detective-rules:'+user,10,60_000);
      const topic = data.topic;
      check(typeof topic==='string'&&Object.hasOwn(topics,topic),400,'Select a finding question.');
      const scan=scanRow(w,found.scanId);
      const source=scanSource(w,scan.id);
      const investigateFinding=()=>investigate(options.detective,{
        finding:found,scan,source,topic:topic as keyof typeof topics,useProvider:data.useProvider===true,shareExample:data.shareExample===true,
      });
      const answer=await (data.useProvider===true?useProviderSlot(investigateFinding):investigateFinding());
      const current=accountFor(db,requestSession(req));
      check(current?.id===user&&!current.mustChange,401,'Your session has ended.');
      await accessRepository(scan.repositoryId);
      return json(res,200,answer);
    }
    throw new HttpError(404, 'Endpoint not found.');
  }

  return { handle, drain: () => Promise.allSettled([scans.drain(),studio.drain(),auth.drain()]) };
}
