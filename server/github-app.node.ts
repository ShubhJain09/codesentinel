import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {base,fixtureGitHubApp,head,installationId,repoId,repoName,source} from '../tests/connected/fixtures/github-app.ts';
import type {AcademicSession,Scan,ScanDetail,Workspace,WorkingCopy} from '../shared/types.ts';
import {githubAppCallback} from './github-app.ts';
import {startServer} from './main.ts';

const engine=process.env.CS_TEST_SEMGREP??'semgrep';
const secret='local synthetic account password';
const origin='http://127.0.0.1:5225';

test('GitHub App grants bind to session and browser; private repository review stays scoped and pinned', {timeout:90_000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'codesentinel-app-test-'));
  const dbPath=join(dir,'fixture.sqlite');
  const mock=fixtureGitHubApp();
  const app=await startServer({port:0,origin,dbPath,engine,githubApp:mock.configuration,accountSecurity:{oauth:{}}});
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
  assert.equal(app.engineReady,true);
  const address=app.server.address();
  assert.ok(address&&typeof address!=='string');
  const root='http://127.0.0.1:'+address.port;
  async function req(path:string,session='',data?:Record<string,unknown>,method=data?'POST':'GET') {
    return fetch(root+'/api/academic/v1'+path,{method,redirect:'manual',headers:{
      cookie:session,...(method==='GET'?{}:{Origin:origin,'Content-Type':'application/json'}),'Idempotency-Key':randomUUID(),
    },...(data?{body:JSON.stringify(data)}:{})});
  }
  async function register(username:string) {
    const response=await req('/register','',{username,email:username+'@example.test',password:secret,name:'Synthetic '+username,accepted:true});
    assert.equal(response.status,201);
    return {cookie:response.headers.getSetCookie()[0]!.split(';')[0]!,...(await response.json() as AcademicSession)};
  }
  const operator=await register('github-operator'), outsider=await register('outside-reviewer');
  const organization=await req('/workspaces',operator.cookie,{name:'Synthetic review organization'});
  assert.equal(organization.status,201);
  const {workspace}=await organization.json() as {workspace:Workspace};
  const w='/workspaces/'+workspace.id;
  const g=w+'/github-app';
  assert.equal((await req(w+'/members',operator.cookie,{username:'outside-reviewer',role:'member'})).status,201);
  async function authorize(code:string,checkRejection=false) {
    const response=await req(g+'/start',operator.cookie,{});
    assert.equal(response.status,200);
    const browser=response.headers.getSetCookie()[0]!;
    assert.match(browser,/HttpOnly; SameSite=Lax/);
    const {authorizationUrl}=await response.json() as {authorizationUrl:string};
    const params=new URL(authorizationUrl).searchParams;
    assert.equal(params.get('redirect_uri'),origin+githubAppCallback);
    assert.equal(params.has('scope'),false);
    assert.equal(params.get('code_challenge_method'),'S256');
    mock.expectVerifier(value=>assert.equal(createHash('sha256').update(value).digest('base64url'),params.get('code_challenge')));
    const callback=root+githubAppCallback+'?'+new URLSearchParams({state:params.get('state')!,code});
    if(checkRejection) {
      const invalid=await fetch(callback,{redirect:'manual'});
      assert.match(invalid.headers.get('location')??'',/githubApp=state/);
      assert.equal(mock.exchangeCalls.length,0);
    }
    const cookie=browser.split(';')[0]!;
    // A top-level GitHub callback does not carry the normal SameSite=Strict session cookie.
    const approved=await fetch(callback,{redirect:'manual',headers:{cookie}});
    assert.equal(approved.status,303);
    assert.match(approved.headers.get('location')??'',/githubApp=connected/);
    assert.equal(approved.headers.get('referrer-policy'),'no-referrer');
    const replay=await fetch(callback,{redirect:'manual',headers:{cookie}});
    assert.match(replay.headers.get('location')??'',/githubApp=state/);
  }
  await authorize('short',true);
  const sqlite=new DatabaseSync(dbPath,{readOnly:true});
  try{
    const record=sqlite.prepare('SELECT sealed FROM github_app_grants').get();
    assert.ok(record?.sealed);
    assert.doesNotMatch(String(record.sealed),/gh[ur]_/);
    assert.equal(sqlite.prepare('PRAGMA user_version').get()?.user_version,10);
  }finally{sqlite.close();}
  const installations=await Promise.all([req(g+'/installations',operator.cookie),req(g+'/installations',operator.cookie)]);
  assert.ok(installations.every(response=>response.ok));
  assert.deepEqual(mock.exchangeCalls,['authorize','refresh']);
  assert.equal((await req(g+'/installations',outsider.cookie)).status,403);
  assert.equal((await req(g+'/catalog?installation=999',operator.cookie)).status,403);
  const catalog=await req(g+'/catalog?installation='+installationId+'&q=review',operator.cookie);
  assert.equal(catalog.status,200);
  assert.match(JSON.stringify(await catalog.json()),/fixture-org\/security-review/);
  assert.equal((await req(g+'/repositories',outsider.cookie,{installation:installationId,repository:repoId})).status,403);
  assert.equal((await req(g+'/repositories',operator.cookie,{installation:installationId,repository:9999})).status,403);
  const imported=await req(g+'/repositories',operator.cookie,{installation:installationId,repository:repoId});
  assert.equal(imported.status,200);
  const record=await imported.json() as {id:string;name:string};
  assert.equal(record.name,repoName);
  const view=g+'/repositories/'+record.id;
  const outsiderRead=await req(view,outsider.cookie);
  assert.equal(outsiderRead.status,403);
  assert.doesNotMatch(JSON.stringify(await outsiderRead.json()),/fixture-org/);
  for (const query of ['view=branches','view=files&ref=main','view=commits&ref=main','view=contributors','view=pulls&state=open',
    'view=issues&state=closed','view=issues-detail&number=18','view=pulls-detail&number=12','view=guides']) {
    const response=await req(view+'?'+query,operator.cookie);
    assert.equal(response.status,200,query);
    const contents=JSON.stringify(await response.json());
    if(query==='view=branches')assert.match(contents,/"hasNext":true/);
    if(query.startsWith('view=pulls&'))assert.match(contents,/"draft":true/);
    if(query.startsWith('view=issues&'))assert.doesNotMatch(contents,/Update profile rendering/);
    if(query==='view=guides')assert.match(contents,/Review the exact source revision/);
  }
  const pinnedView=(revision:string,path='profile.js')=>view+'?'+new URLSearchParams({view:'source',ref:'main',revision,path});
  const pinned=await req(pinnedView(head),operator.cookie);
  assert.equal(pinned.status,200);
  assert.deepEqual(await pinned.json(),{path:'profile.js',revision:head,source,language:'javascript'});
  assert.equal((await req(pinnedView(head),outsider.cookie)).status,403);
  assert.equal((await req(pinnedView(base),operator.cookie)).status,409);
  assert.equal((await req(pinnedView(head,'../profile.js'),operator.cookie)).status,400);
  const preview=await req(view+'?view=pull-preview&number=12',operator.cookie);
  assert.equal(preview.status,200);
  const previewData=await preview.json() as {headRevision:string;baseRevision:string};
  assert.deepEqual([previewData.baseRevision,previewData.headRevision],[base,head]);
  const diff=await req(view+'?'+new URLSearchParams({view:'pull-diff',number:'12',base,head,path:'profile.js'}),operator.cookie);
  assert.match(JSON.stringify(await diff.json()),/field.innerHTML/);

  async function scan(data:Record<string,unknown>) {
    const response=await req(w+'/scans',operator.cookie,data);
    assert.equal(response.status,202);
    const pending=await response.json() as Scan;
    for(let i=0;i<24;i++){
      const report=await req(w+'/scans/'+pending.id,operator.cookie);
      assert.equal(report.status,200);
      const value=await report.json() as ScanDetail;
      if(value.scan.state==='completed')return value;
      assert.equal(value.scan.state,'scanning');
      await delay(220);
    }
    assert.fail('Semgrep did not complete the synthetic revision.');
  }
  const githubFile={githubRepositoryId:record.id,head,path:'profile.js'};
  assert.equal((await req(w+'/scans',operator.cookie,{...githubFile,branch:'main',head:base})).status,409);
  mock.controls.brokenBlob=true;
  assert.equal((await req(w+'/scans',operator.cookie,{...githubFile,branch:'main'})).status,422);
  mock.controls.brokenBlob=false;
  const branch=await scan({...githubFile,branch:'main'});
  const pr=await scan({...githubFile,number:12,base});
  assert.equal(branch.source,source);
  assert.equal(branch.scan.context?.origin,'github-branch');
  assert.equal(branch.scan.context.headRevision,head);
  assert.equal(pr.scan.context?.origin,'github-pr');
  assert.deepEqual(pr.scan.context.addedLines,[3]);
  const finding=pr.findings.find(item=>item.ruleId==='CS-003');
  assert.equal(finding?.line,3);
  const details=w+'/findings/'+finding!.id;
  assert.equal((await req(details+'/detective',operator.cookie,{topic:'cause'})).status,200);
  assert.equal((await req(details+'/reviews',operator.cookie,{status:'in_review',expectedVersion:0})).status,201);
  const copyRoute=w+'/scans/'+pr.scan.id+'/copy';
  const checkpoint=await req(copyRoute,operator.cookie,{source:source.replace('innerHTML','textContent'),expectedVersion:0});
  assert.equal(checkpoint.status,200);
  const copy=await checkpoint.json() as WorkingCopy;
  assert.equal((await scan({copyId:copy.id})).scan.outcome,'no_match');

  const overviewPath=w+'/overview/dashboard?days=7';
  const overview=await (await req(overviewPath+'&repository='+record.id,operator.cookie)).json() as {
    scans:number;scannedPulls:number;findings:number;awaiting:number;repositoryCount:number;
    days:{started:number;completed:number}[];repositories:{id:string}[];
  };
  assert.equal(overview.scans,3);
  assert.equal(overview.scannedPulls,1);
  assert.equal(overview.findings,2);
  assert.equal(overview.awaiting,2);
  assert.equal(overview.days.reduce((total,day)=>total+day.completed,0),3);
  assert.deepEqual(overview.repositories.map(repo=>repo.id),[record.id]);
  assert.equal((await req(overviewPath+'&repository='+record.id,outsider.cookie)).status,404);
  const empty=await (await req(overviewPath,outsider.cookie)).json() as typeof overview;
  assert.equal(empty.repositoryCount+empty.scans+empty.findings,0);
  assert.equal((await req(w+'/scans?repository='+record.id,outsider.cookie)).status,404);
  assert.equal((await req(w+'/findings?repository='+record.id,outsider.cookie)).status,404);

  for(const path of [w+'/repositories',w+'/scans',w+'/findings']) {
    const response=await req(path,outsider.cookie);
    assert.deepEqual(await response.json(),[]);
  }
  assert.equal((await req(details,outsider.cookie)).status,403);
  assert.equal((await req(copyRoute,outsider.cookie)).status,403);
  mock.controls.read=false;
  assert.equal((await req(view,operator.cookie)).status,403);
  assert.deepEqual(await (await req(w+'/scans',operator.cookie)).json(),[]);
  mock.controls.read=true;
  mock.controls.suspended=true;
  assert.equal((await req(view,operator.cookie)).status,403);
  mock.controls.suspended=false;
  mock.controls.installed=false;
  assert.equal((await req(details,operator.cookie)).status,403);
  mock.controls.installed=true;
  mock.controls.fail=true;
  assert.equal((await req(g+'/installations',operator.cookie)).status,502);
  assert.equal((await req(overviewPath,operator.cookie)).status,502);
  assert.equal((await req(w+'/repositories',operator.cookie)).status,502);
  mock.controls.fail=false;
  mock.controls.rateLimited=true;
  const limited=await req(g+'/installations',operator.cookie);
  assert.equal(limited.status,429);
  assert.equal((await req(overviewPath,operator.cookie)).status,429);
  assert.equal((await req(w+'/scans',operator.cookie)).status,429);
  assert.doesNotMatch(JSON.stringify(await limited.json()),/private provider value/);
  mock.controls.rateLimited=false;
  const recovered=await req(overviewPath,operator.cookie);
  assert.equal(recovered.status,200);
  assert.equal((await recovered.json() as typeof overview).scans,3);
  // Pause GitHub between the route's first role check and its response.
  let reachedProvider!:()=>void;
  let releaseProvider!:()=>void;
  const providerEntered=new Promise<void>(resolve=>{reachedProvider=resolve;});
  const providerReleased=new Promise<void>(resolve=>{releaseProvider=resolve;});
  mock.pauseRepositoryList(()=>{reachedProvider();return providerReleased;});
  const adminPending=req(w+'/admin',operator.cookie);
  await providerEntered;
  const privileges=new DatabaseSync(dbPath);
  try{
    assert.equal(privileges.prepare("UPDATE memberships SET role='member' WHERE workspaceId=? AND userId=?").run(workspace.id,operator.account!.id).changes,1);
  }finally{
    privileges.close();
    releaseProvider();
  }
  const deniedAfterProvider=await adminPending;
  assert.equal(deniedAfterProvider.status,403);
  assert.ok(!('repositories' in await deniedAfterProvider.json()));
  mock.pauseRepositoryList();
  const restore=new DatabaseSync(dbPath);
  try{restore.prepare("UPDATE memberships SET role='owner' WHERE workspaceId=? AND userId=?").run(workspace.id,operator.account!.id);}
  finally{restore.close();}
  mock.controls.revoked=true;
  assert.equal((await req(g+'/installations',operator.cookie)).status,403);
  const stillSignedIn=await req('/session',operator.cookie);
  assert.equal(((await stillSignedIn.json()) as AcademicSession).account?.id,operator.account?.id);
  assert.equal((await req(g+'/connection',operator.cookie,undefined,'DELETE')).status,200);
  assert.equal((await req(view,operator.cookie)).status,403);
  assert.equal((await req(g+'/start',operator.cookie,{})).status,200);
  assert.equal((await req('/logout',operator.cookie,{})).status,200);
  assert.equal((await req(g+'/installations',operator.cookie)).status,401);
});
