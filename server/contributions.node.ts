import type { PublicationOperation, PublicationTarget, SyntheticPublication } from './beta-publication.ts';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { blankContribution,markdownHref,type ContributionKind } from '../shared/contributions.ts';
import { baseRevision,contributionFixture,fixtureActor,fixtureHead,fixtureRepository,fixtureRepositoryId,headRevision,installationId,otherRevision } from '../tests/connected/fixtures/contributions.ts';
import { anchors,readIssueForm } from './contribution-github.ts';
import { githubAppCallback } from './github-app.ts';
import { id } from './db.ts';
import { startServer } from './main.ts';

const origin='http://127.0.0.1:5225';
const engine=process.env.CS_TEST_SEMGREP??'semgrep';
const pins={baseRevision,headRevision};

async function harness(t:import('node:test').TestContext,beta?:SyntheticPublication) {
  const site=beta?'https://evaluation.example.test':origin;
  const registrationCode=beta?'synthetic-evaluation-invite':undefined;
  const dir=await mkdtemp(join(tmpdir(),'cs-contributions-test-'));
  const dbPath=join(dir,'test.sqlite');
  const mock=contributionFixture(site);
  const {publishRepository:_,contributions:__,...transport}=mock.configuration;
  const sessionControl={active:true};
  const app=await startServer({origin:site,port:0,dbPath,engine,registrationCode,
    githubApp:beta?{...transport,betaPublication:beta}:mock.configuration,detective:mock.detective,
    accountSecurity:beta?{oauth:{},validateFirebaseSession:async()=>sessionControl.active,
      firebaseIdentity:async name=>({uid:name,projectId:'demo-codesentinel',email:name+'@example.test',
        emailVerified:true,provider:'google.com',subjects:[name],authTime:Math.floor(Date.now()/1000)})}:{oauth:{}}});
  const address=app.server.address();
  assert.ok(address&&typeof address!=='string');
  const root='http://127.0.0.1:'+address.port;
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
  async function send(path:string,cookie='',data?:Record<string,unknown>,method=data?'POST':'GET',expected=200) {
    const response=await fetch(root+'/api/academic/v1'+path,{method,redirect:'manual',headers:{cookie,Origin:site,
      ...(data?{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()}:{}),
    },...(data?{body:JSON.stringify(data)}:{})});
    const result=await response.json();
    assert.equal(response.status,expected,JSON.stringify(result));
    return {result,cookie:response.headers.getSetCookie()[0]?.split(';')[0]??''};
  }
  async function getAccount(username:string) {
    const profile={username,name:'Synthetic contributor',accepted:true,registrationCode};
    const account=beta?await send('/firebase/signup','',{...profile,idToken:username},'POST',201):
      await send('/register','',{...profile,email:username+'@example.test',password:'strong synthetic password'},'POST',201);
    const user=account.result.account.id;
    if(beta){
      const org=await send('/workspaces',account.cookie,{name:username+' organization'},'POST',201);
      return {cookie:account.cookie,path:'/workspaces/'+org.result.workspace.id,user,workspace:org.result.workspace.id};
    }
    return {cookie:account.cookie,path:'/workspaces/'+account.result.workspaces[0].id,user,workspace:account.result.workspaces[0].id};
  }
  const operator=await getAccount('contribution-operator');
  const member=await getAccount('contribution-member');
  async function authorize() {
    const flow=await send(operator.path+'/github-app/start',operator.cookie,{});
    const state=new URL(flow.result.authorizationUrl).searchParams.get('state')!;
    const callback=await fetch(root+githubAppCallback+'?'+new URLSearchParams({state,code:'fake-code'}),{redirect:'manual',headers:{cookie:flow.cookie}});
    assert.match(callback.headers.get('location')??'',/githubApp=connected/);
  }
  await authorize();
  const imported=await send(operator.path+'/github-app/repositories',operator.cookie,{installation:installationId,repository:fixtureRepositoryId},'POST',200);
  const repository=imported.result.id as string;
  const target={id:repository,name:''};
  const path=operator.path+'/contributions';
  const draftFor=(kind:ContributionKind)=>({...blankContribution(kind),target,title:'Clarify profile label',body:'The text changes',
    ...(kind==='pull'?{base:'main',head:fixtureHead}:kind==='review'?{pull:14}:{})});
  const create=async (input:ReturnType<typeof draftFor>,publication?:string)=> (await send(path,operator.cookie,{input,publication},'POST',201)).result;
  const action=(draft:{id:string;version:number},op:string,data:Record<string,unknown>={},expected=200)=>
    send(path+'/'+draft.id+'/'+op,operator.cookie,{version:draft.version,...data},'POST',expected).then(value=>value.result);
  const save=(draft:{id:string;version:number},input:ReturnType<typeof draftFor>,expected=200)=>
    send(path+'/'+draft.id,operator.cookie,{version:draft.version,input},'PATCH',expected).then(value=>value.result);
  return {app,dbPath,mock,operator,member,send,authorize,path,repository,draftFor,create,action,save,sessionControl};
}

test('draft recovery, user isolation, verified research, forms, related results and consent-based Detective review',async t=>{
  const h=await harness(t);
  const draft=await h.create(h.draftFor('issue'));
  const updated=await h.save(draft,{...draft.input,body:'The text changes.\nAuthorization: Bearer synthetic-fragment-42'});
  await h.save(draft,draft.input,409);
  assert.equal((await h.send(h.path+'/'+draft.id,h.operator.cookie)).result.version,2);
  await h.send(h.path+'/'+draft.id,h.member.cookie,undefined,'GET',404);
  await h.send(h.member.path+'/contributions/'+draft.id,h.member.cookie,undefined,'GET',404);
  const references=await h.action(updated,'research');
  assert.equal(references.revision,baseRevision);
  assert.deepEqual(references.documents.map((doc:{path:string})=>doc.path).sort(),
    ['.github/ISSUE_TEMPLATE/bug.yml','.github/PULL_REQUEST_TEMPLATE.md','CONTRIBUTING.md']);
  assert.equal(references.forms[0].fields[0].required,true);
  assert.equal(references.nativeIssueOnly,true);
  const matches=await h.action(updated,'related',{keywords:'profile label'});
  assert.deepEqual(matches.map((match:{kind:string})=>match.kind).sort(),['Issue','Pull request']);
  assert.ok(matches.some((match:{url:string})=>match.url.endsWith('/issues/22')));
  await h.action(updated,'advice',{},403);
  assert.equal(h.mock.providerInputs.length,0);
  const advice=await h.action(updated,'advice',{consent:true});
  assert.equal(advice.suggestions[0].replacement,'The profile label changes');
  assert.doesNotMatch(h.mock.providerInputs[0]!,/synthetic-fragment-42/);
  assert.match(h.mock.providerInputs[0]!,/\[REDACTED\]/);
  const unsafeBody=await h.action(updated,'prepare',{},400);
  assert.match(unsafeBody.error,/credential/);
  const clean=await h.save(updated,{...updated.input,body:'The text changes'});
  const preview=await h.action(clean,'prepare');
  assert.match(preview.restriction,/form requirements/);
  await h.action(clean,'publish',{preview:preview.id,approved:true},403);
  assert.equal(h.mock.writes.length,0);
  const publicDraft=await h.create({...h.draftFor('pull'),target:{id:'',name:fixtureRepository}});
  await h.action(publicDraft,'compare',{},404);
  const sqlite=new DatabaseSync(h.dbPath,{readOnly:true});
  t.after(()=>sqlite.close());
  assert.equal(sqlite.prepare('PRAGMA user_version').get()?.user_version,10);
});

test('pinned PR approval rejects changed revisions, edited drafts, missing permissions and changed grant',async t=>{
  const h=await harness(t);
  const draft=await h.create(h.draftFor('pull'));
  const compared=await h.action(draft,'compare');
  assert.equal(compared.files[0].path,'label.js');
  assert.equal(compared.commits[0].sha,headRevision);
  await h.action(draft,'prepare',{},409);
  const first=await h.action(draft,'prepare',pins);
  await h.action(draft,'publish',{preview:first.id},409);
  h.mock.controls.head=otherRevision;
  await h.action(draft,'publish',{preview:first.id,approved:true},409);
  h.mock.controls.head=headRevision;
  h.mock.controls.installed=false;
  await h.action(draft,'publish',{preview:first.id,approved:true},403);
  h.mock.controls.installed=true;
  h.mock.controls.pullWrite=false;
  await h.action(draft,'publish',{preview:first.id,approved:true},403);
  h.mock.controls.pullWrite=true;
  await h.authorize();
  await h.action(draft,'publish',{preview:first.id,approved:true},409);
  const second=await h.action(draft,'prepare',pins);
  const revised=await h.save(draft,{...draft.input,draft:false,title:'Update the profile label'});
  await h.action(revised,'publish',{preview:second.id,approved:true},409);
  assert.equal(h.mock.writes.length,0);
  const approved=await h.action(revised,'prepare',pins);
  const published=await h.action(revised,'publish',{preview:approved.id,approved:true});
  assert.equal(published.state,'published');
  assert.equal(published.result.author,fixtureActor);
  assert.equal(published.result.url,'https://github.com/'+fixtureRepository+'/pull/71');
  assert.deepEqual(h.mock.writes,[{path:'/pulls',payload:{title:'Update the profile label',body:'The text changes',base:'main',head:fixtureHead,draft:false}}]);
  await h.action(revised,'publish',{preview:approved.id,approved:true},409);
  const newDraft=await h.create(h.draftFor('pull'));
  const duplicate=await h.action(newDraft,'prepare',pins);
  await h.action(newDraft,'publish',{preview:duplicate.id,approved:true},409);
  assert.equal(h.mock.writes.length,1);
});

test('issue approval prevents concurrent duplicates and reconciles a lost response only from one exact GitHub item',async t=>{
  const h=await harness(t);
  h.mock.controls.form=false;
  const a=await h.create(h.draftFor('issue'));
  const b=await h.create(h.draftFor('issue'));
  const first=await h.action(a,'prepare');
  const second=await h.action(b,'prepare');
  h.mock.controls.uncertain=true;
  assert.equal((await h.action(a,'publish',{preview:first.id,approved:true})).state,'uncertain');
  await h.action(b,'publish',{preview:second.id,approved:true},409);
  h.mock.controls.ambiguous=true;
  assert.equal((await h.action(a,'reconcile',{preview:first.id})).state,'uncertain');
  h.mock.controls.ambiguous=false;
  const recovered=await h.action(a,'reconcile',{preview:first.id});
  assert.equal(recovered.result.number,32);
  assert.equal(recovered.state,'published');
  assert.equal(h.mock.writes.length,1);
  const c=await h.create({...h.draftFor('issue'),title:'Check write rate limits'});
  h.mock.controls.rateLimit=true;
  const preview=await h.action(c,'prepare');
  const declined=await h.action(c,'publish',{preview:preview.id,approved:true});
  assert.equal(declined.state,'rejected');
  assert.match(declined.detail,/rate limiting/);
});

test('review and standalone comment submission own the exact hunk location and actual resulting review',async t=>{
  const h=await harness(t);
  const comment={body:'This matches the stated profile label.',path:'label.js',line:1,side:'RIGHT',selected:true,...pins} as const;
  const draft=await h.create({...h.draftFor('review'),comments:[comment],event:'REQUEST_CHANGES'});
  const preview=await h.action(draft,'prepare',pins);
  assert.deepEqual(preview.body.comments,[{path:'label.js',body:comment.body,position:2}]);
  const published=await h.action(draft,'publish',{preview:preview.id,approved:true});
  assert.equal(published.state,'published');
  assert.match(published.result.url,/#pullrequestreview-4000000015$/);
  const stale=await h.create({...h.draftFor('review'),comments:[{...comment,headRevision:otherRevision}]});
  await h.action(stale,'prepare',pins,409);
  const inline=await h.create({...h.draftFor('review'),body:'',comments:[comment],event:'INLINE'});
  const inlinePreview=await h.action(inline,'prepare',pins);
  assert.equal((await h.action(inline,'publish',{preview:inlinePreview.id,approved:true})).state,'published');
  assert.deepEqual(h.mock.writes[1]?.payload,{commit_id:headRevision,path:'label.js',line:1,side:'RIGHT',body:comment.body});
  h.mock.controls.pullAuthor=fixtureActor;
  const approve=await h.create({...h.draftFor('review'),event:'APPROVE'});
  await h.action(approve,'prepare',pins,422);
});

test('pre-push handoff binds workspace, published SHA, and recorded evidence; Markdown and form helpers are conservative',async t=>{
  const h=await harness(t);
  const review=id(),publication=id();
  const db=new DatabaseSync(h.dbPath);
  db.prepare('INSERT INTO prepush_reviews VALUES (?,?,?,?,?)').run(review,h.operator.workspace,h.operator.user,'{}',new Date().toISOString());
  db.prepare('INSERT INTO prepush_publications VALUES (?,?,?,?,?,?,?,?,?)').run(publication,review,fixtureRepository,fixtureHead,'synthetic','published',
    JSON.stringify({recordId:h.repository,input:{title:'Reviewed label',description:'',branch:fixtureHead,baseBranch:'main',files:[{path:'label.js'}]},
      validation:{'label.js':{exact:true,state:'completed',outcome:'no-match',findingsCount:0,runs:[{action:'syntax',status:'completed',exitCode:0}]}}}),
    JSON.stringify({commit:headRevision}),Date.now());
  db.close();
  const linked=await h.create(h.draftFor('pull'),publication);
  assert.equal(linked.input.head,fixtureHead);
  assert.match(linked.evidence,/Semgrep, label.js: no matches/);
  assert.match(linked.evidence,/exit 0/);
  await h.send(h.member.path+'/contributions',h.member.cookie,{input:blankContribution('pull'),publication},'POST',404);
  await h.save(linked,{...linked.input,head:'another-branch'},409);
  await h.action(linked,'prepare',pins);
  h.mock.controls.head=otherRevision;
  await h.action(linked,'prepare',{baseRevision,headRevision:otherRevision},409);
  assert.equal(markdownHref('javascript:alert(1)'),null);
  assert.equal(markdownHref('https://person:pass@example.test/path'),null);
  assert.equal(markdownHref('https://example.test/path'),'https://example.test/path');
  assert.deepEqual(anchors('@@ -2,2 +2,2 @@\n old\n-invalid\n+valid').map(item=>[item.line,item.side,item.position]),
    [[2,'RIGHT',1],[3,'LEFT',2],[3,'RIGHT',3]]);
  assert.equal(anchors('@@ -1,2 +1,1 @@\n x').length,0);
  assert.equal(readIssueForm('bug.yml','name: Bug\nbody:\n  - type: dropdown\n    attributes:\n      label: Version').supported,false);
});

test('fork comparisons pin both branches and never authorize a handoff-only head',async t=>{
  const h=await harness(t);
  const {wire}=await import('./contributions.ts');
  const {repositoryReader}=await import('./github.ts');
  const {compare}=await import('./contribution-github.ts');
  const pair='Upstream:'+baseRevision+'...Sender:'+headRevision;
  const upstream='Upstream/project',fork='Sender/project-fork';
  const page=async <T>(path:string)=>{
    assert.equal(decodeURIComponent(path),'/compare/'+pair+'?per_page=50&page=1');
    return {data:{base_commit:{sha:baseRevision},ahead_by:1,files:[],commits:[{sha:headRevision}]} as T,hasNext:false};
  };
  const get=<T>(path:string)=>page<T>(path).then(item=>item.data);
  const root={repo:{name:upstream,id:1,description:'',defaultBranch:'main',fork:false,visibility:'public' as const},
    info:{default_branch:'main',full_name:upstream,private:false},branch:async()=>baseRevision,reader:repositoryReader(upstream,get),page,get};
  const head={...root,repo:{...root.repo,id:2,name:fork,fork:true},
    info:{...root.info,full_name:fork,source:{full_name:upstream}},branch:async()=>headRevision};
  const input={...h.draftFor('pull'),fork:{name:fork,id:''}};
  const compared=await compare(root,head,input);
  assert.equal(compared.result.headRepository,fork);
  assert.equal(compared.result.headRevision,headRevision);
  assert.match(compared.result.url,/Sender%3A/);
  const preview=await wire(input,async target=>target.name?head:{...root,actor:fixtureActor,grant:'synthetic',contributionPermission:()=>''},null);
  assert.equal(preview.plan.body.head,'Sender:'+fixtureHead);
  assert.match(preview.plan.restriction,/outside the current GitHub authorization/);
  assert.equal(h.mock.writes.length,0);
  await assert.rejects(()=>compare(root,{...head,info:{...head.info,source:{full_name:'Other/network'}}},input),/same fork network/);
});


test('synthetic beta requires exact grants and owners can invalidate publication at the write boundary',async t=>{
  let scope:PublicationTarget|undefined;
  let revision:string|null=null, checks=0, revokeOnCheck=Infinity;
  const operations:PublicationOperation[]=['issue','review','pull'];
  const h=await harness(t,{mode:'synthetic',revision:async(target,operation)=>{
    if(!scope||target.user!==scope.user||target.workspace!==scope.workspace||target.repository!==scope.repository||
      target.installation!==scope.installation||!operations.includes(operation))return null;
    if(operation==='issue'&&++checks>=revokeOnCheck)revision=null;
    return revision;
  }});
  scope={user:h.operator.user,workspace:h.operator.workspace,repository:fixtureRepositoryId,installation:installationId};
  h.mock.controls.form=false;
  const draft=await h.create(h.draftFor('issue'));
  await h.send(h.path+'/'+draft.id,h.member.cookie,undefined,'GET',404);
  await h.send(h.member.path+'/contributions/'+draft.id,h.member.cookie,undefined,'GET',404);
  const denied=await h.action(draft,'prepare');
  assert.match(denied.restriction,/publishing is disabled/);
  await h.action(draft,'publish',{preview:denied.id,approved:true},403);
  revision='global-1:grant-1';
  const preview=await h.action(draft,'prepare');
  revision=null;
  await h.action(draft,'publish',{preview:preview.id,approved:true},403);
  revision='global-1:grant-2';
  await h.action(draft,'publish',{preview:preview.id,approved:true},409);
  const renewed=await h.action(draft,'prepare');
  revokeOnCheck=checks+2; // One lookup plans the operation. The final one happens immediately before write transport.
  assert.equal((await h.action(draft,'publish',{preview:renewed.id,approved:true})).state,'rejected');
  assert.equal(h.mock.writes.length,0);
  revokeOnCheck=Infinity;
  revision='global-2:grant-3';
  const final=await h.action(draft,'prepare');
  assert.equal((await h.action(draft,'publish',{preview:final.id,approved:true})).state,'published');
  await h.action(draft,'publish',{preview:final.id,approved:true},409);
  assert.equal(h.mock.writes.length,1);

  const pull=await h.create(h.draftFor('pull'));
  const approved=await h.action(pull,'prepare',pins);
  h.mock.controls.head=otherRevision;
  await h.action(pull,'publish',{preview:approved.id,approved:true},409);
  h.mock.controls.head=headRevision;
  assert.equal((await h.action(pull,'publish',{preview:approved.id,approved:true})).state,'published');

  const comment={body:'This matches the stated profile label.',path:'label.js',line:1,side:'RIGHT',selected:true,...pins} as const;
  const review=await h.create({...h.draftFor('review'),body:'',comments:[comment],event:'INLINE'});
  const reviewPreview=await h.action(review,'prepare',pins);
  assert.equal((await h.action(review,'publish',{preview:reviewPreview.id,approved:true})).state,'published');
  const formal=await h.create({...h.draftFor('review'),comments:[comment],event:'REQUEST_CHANGES'});
  await h.action(formal,'prepare',pins,403);
  const authDraft=await h.create(h.draftFor('issue'));
  const authPreview=await h.action(authDraft,'prepare');
  h.sessionControl.active=false;
  await h.action(authDraft,'publish',{preview:authPreview.id,approved:true},401);
  assert.deepEqual(h.mock.writes.map(entry=>entry.path),['/issues','/pulls','/pulls/14/comments']);
});
