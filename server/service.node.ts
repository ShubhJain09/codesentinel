import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { startServer } from './main.ts';
import { redact, validSource } from './scanner.ts';
import { parseProfile } from './accounts.ts';
import type { AcademicSession, Finding, Scan, ScanDetail, Workspace, WorkingCopy } from '../shared/types.ts';

const fakePassword = 'sample-only-password-for-test';
const configuredEngine = process.env.CS_TEST_SEMGREP ?? process.env.CS_SEMGREP ?? 'semgrep';

test('source bounds, line-preserving redaction and private date validation', () => {
  assert.equal(validSource('\u0000'), false);
  assert.equal(validSource('x'.repeat(32769)), false);
  assert.equal(validSource('\n'.repeat(800)+'x'), false);
  assert.equal(redact('password = "fixture-only"\nprint("ready")'), 'password = "[REDACTED]"\nprint("ready")');
  assert.equal(redact('{"password": "fixture-escaped\\\"rest"}'), '{"password": "[REDACTED]"}');
  const profile={name:'Test Name',username:'test-name'};
  assert.throws(()=>parseProfile({...profile,birthDate:'2001-02-30'}));
  assert.equal(parseProfile(profile).birthDate,'');
  assert.equal(parseProfile({...profile,birthDate:'2000-08-01'}).birthDate,'2000-08-01');
});

test('connected HTTP workflow persists and isolates Semgrep reports, decisions, tenants and sessions', {timeout:90_000}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cs-service-test-'));
  const dbPath = join(directory, 'sample.sqlite');
  const origin = 'http://127.0.0.1:5188';
  let app: Awaited<ReturnType<typeof startServer>> | undefined;
  let root = '';
  const connect = async () => {
    app = await startServer({dbPath, origin, port:0, engine:configuredEngine});
    const address = app.server.address();
    assert.ok(address && typeof address !== 'string');
    root = 'http://127.0.0.1:'+address.port+'/api/academic/v1';
    assert.equal(app.engineReady, true, 'Install and select Semgrep 1.188.0 before running this integration test.');
  };
  async function api<T>(path: string, {
    method='GET', session='', data, sameOrigin=true, scanKey,
  }: {method?: string; session?: string; data?: unknown; sameOrigin?:boolean;scanKey?:string} = {}) {
    const headers: Record<string,string> = {};
    if (method !== 'GET') headers.Origin = sameOrigin ? origin : 'https://different.example.test';
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (session) headers.Cookie = session;
    if (scanKey) headers['Idempotency-Key'] = scanKey;
    const res = await fetch(root+path, {method, headers, ...(data===undefined?{}:{body:JSON.stringify(data)})});
    return {status:res.status, cookie:res.headers.get('set-cookie') ?? '', value:await res.json() as T};
  }
  const account = (username:string, email=username+'@example.test') => ({
    email, username, name:'Synthetic '+username, password:fakePassword, birthDate:'2000-08-01', accepted:true,
  });
  const makeScan = async (w:string, session:string, data:unknown) => {
    const scanKey=crypto.randomUUID();
    const created=await api<Scan>(w+'/scans',{method:'POST',session,data,scanKey});
    assert.equal(created.status,202,JSON.stringify(created.value));
    const repeat=await api<Scan>(w+'/scans',{method:'POST',session,data,scanKey});
    assert.equal(repeat.value.id,created.value.id);
    const changed=await api(w+'/scans',{method:'POST',session,data:{fixture:'safe',repositoryId:created.value.repositoryId || undefined},scanKey});
    if ((data as {fixture?:string}).fixture !== 'safe') assert.equal(changed.status,409);
    for (let retry=0;retry<40;retry++) {
      const report = await api<ScanDetail>(w+'/scans/'+created.value.id,{session});
      assert.equal(report.status,200);
      if(report.value.scan.state!=='scanning') return report.value;
      await delay(300);
    }
    throw new Error('Scan never completed');
  };
  try {
    await connect();
    assert.equal((await api('/workspaces/live_forbidden/overview')).status,401);
    assert.equal((await api('/register',{method:'POST',data:account('untrusted'),sameOrigin:false})).status,403);
    const owner = await api<AcademicSession>('/register',{method:'POST',data:account('test-owner')});
    assert.equal(owner.status,201);
    assert.match(owner.cookie,/HttpOnly.*SameSite=Strict/);
    const session=owner.cookie.split(';')[0]!;
    const personal=owner.value.workspaces[0]!;
    const pw='/workspaces/'+personal.id;
    assert.equal((await api('/register',{method:'POST',data:account('test-owner','another@example.test')})).status,409);
    assert.equal((await api('/register',{method:'POST',data:account('duplicate','TEST-OWNER@example.test')})).status,409);
    assert.equal((await api('/login',{method:'POST',data:{email:'test-owner@example.test',password:'not-valid'}})).status,401);
    const anon = await fetch(root.replace('/academic/v1','/v1')+'/session').then(res=>res.json());
    assert.equal(anon.data.state,'anonymous');
    const v1 = await fetch(root.replace('/academic/v1','/v1')+'/session',{headers:{Cookie:session}}).then(res=>res.json());
    assert.equal(v1.data.state,'authenticated');
    const other = await api<AcademicSession>('/register',{method:'POST',data:account('test-member')});
    assert.equal(other.status,201);
    const memberToken=other.cookie.split(';')[0]!;
    assert.equal((await api(pw+'/overview',{session:memberToken})).status,404);
    const organization=await api<{workspace:Workspace}>('/workspaces',{method:'POST',session,data:{name:'Fixture Team'}});
    assert.equal(organization.status,201);
    const ow='/workspaces/'+organization.value.workspace.id;
    assert.equal((await api(ow+'/members',{method:'POST',session,data:{username:'test-member'}})).status,201);
    assert.equal((await api(ow+'/admin',{session:memberToken})).status,403);
    assert.equal((await api(ow+'/repositories',{method:'POST',session:memberToken,data:{name:'demo'}})).status,403);
    assert.equal((await api(ow+'/members/'+owner.value.account!.id,{method:'PATCH',session,data:{role:'member'}})).status,409);
    assert.equal((await api(ow+'/members/'+other.value.account!.id,{method:'PATCH',session,data:{role:'admin'}})).status,200);
    assert.equal((await api(ow+'/admin',{session:memberToken})).status,200);
    const provisioned=await api<{id:string;temporaryPassword:string}>(ow+'/managed-accounts',{method:'POST',session,data:{name:'Managed fixture',username:'managed-fixture',email:'managed-fixture@example.test'}});
    assert.equal(provisioned.status,201);
    const id=provisioned.value.id;
    const temp=provisioned.value.temporaryPassword;
    const signIn=(password:string)=>api<AcademicSession>('/login',{method:'POST',data:{email:'managed-fixture@example.test',password}});
    const initial=await signIn(temp);
    const initialToken=initial.cookie.split(';')[0]!;
    assert.equal(initial.value.account?.mustChange,true);
    assert.deepEqual(initial.value.workspaces,[]);
    assert.equal((await api(ow+'/overview',{session:initialToken})).status,403);
    const changed=await api('/password',{method:'POST',session:initialToken,data:{previous:temp,password:fakePassword,accepted:true}});
    assert.equal(changed.status,200);
    const userToken=changed.cookie.split(';')[0]!;
    assert.equal((await api(ow+'/overview',{session:userToken})).status,200);
    assert.equal((await api(ow+'/overview',{session:initialToken})).status,401);
    assert.equal((await api(ow+'/managed-accounts/'+id,{method:'PATCH',session:memberToken,data:{action:'disable'}})).status,403);
    assert.equal((await api(ow+'/managed-accounts/'+other.value.account!.id,{method:'PATCH',session,data:{action:'reset'}})).status,404);
    assert.equal((await api(ow+'/managed-accounts/'+id,{method:'PATCH',session,data:{action:'disable'}})).status,200);
    assert.equal((await api(ow+'/overview',{session:userToken})).status,401);
    assert.equal((await signIn(fakePassword)).status,401);
    assert.equal((await api(ow+'/managed-accounts/'+id,{method:'PATCH',session,data:{action:'enable'}})).status,200);
    const reset=await api<{temporaryPassword:string}>(ow+'/managed-accounts/'+id,{method:'PATCH',session,data:{action:'reset'}});
    assert.equal(reset.status,200);
    assert.equal((await signIn(fakePassword)).status,401);
    const afterReset=await signIn(reset.value.temporaryPassword);
    assert.equal(afterReset.value.account?.mustChange,true);
    const audit=await api<{action:string}[]>(ow+'/audit',{session});
    assert.ok(audit.value.some(event=>event.action==='account.reset'));
    assert.ok(audit.value.some(event=>event.action==='account.password-change'));
    assert.ok(!JSON.stringify(audit.value).includes(temp));
    const profile=await api<AcademicSession>('/profile',{method:'PATCH',session,data:{name:'Synthetic owner',username:'test-owner',
      bio:'Academic fixture maintainer',github:'fixture-owner',avatar:'https://avatars.githubusercontent.com/u/123?v=4',birthDate:'2000-08-01'}});
    assert.equal(profile.value.account?.birthDate,'2000-08-01');
    assert.equal(profile.value.account?.bio,'Academic fixture maintainer');
    const roster=await api<Record<string,unknown>[]>(ow+'/members',{session:memberToken});
    assert.ok(roster.value.every(member=>!Object.hasOwn(member,'birthDate')&&!Object.hasOwn(member,'email')));
    const repository=await api<{id:string}>(pw+'/repositories',{method:'POST',session,data:{name:'fixtures/example'}});
    assert.equal(repository.status,201);
    assert.equal((await api(ow+'/scans',{method:'POST',session,data:{fixture:'safe',repositoryId:repository.value.id},scanKey:crypto.randomUUID()})).status,404);

    const match=await makeScan(pw,session,{fixture:'flagged',repositoryId:repository.value.id});
    assert.equal(match.scan.outcome,'findings');
    assert.equal(match.scan.engineVersion,'1.188.0');
    assert.equal(match.scan.filesChecked,1);
    assert.ok(match.scan.finishedAt && match.scan.finishedAt>=match.scan.startedAt);
    assert.equal(match.scan.sha256,createHash('sha256').update(match.source).digest('hex'));
    const selected=match.findings[0]!;
    assert.equal(selected.ruleId,'codesentinel.python.dynamic-eval');
    assert.equal(selected.evidence,match.source.split('\n')[selected.line-1]);
    assert.equal((await api(ow+'/scans/'+match.scan.id,{session:memberToken})).status,404);
    const detail=pw+'/findings/'+selected.id;
    assert.equal((await api(detail+'/reviews',{method:'POST',session,data:{status:'accepted_risk',expectedVersion:0,rationale:'short'}})).status,400);
    assert.equal((await api(detail+'/reviews',{method:'POST',session,data:{status:'accepted_risk',expectedVersion:0,rationale:'Synthetic acceptance test'}})).status,201);
    assert.equal((await api(detail+'/reviews',{method:'POST',session,data:{status:'resolved',expectedVersion:0}})).status,409);
    const detection=await api<{mode:string;answer:string}>(detail+'/detective',{method:'POST',session,data:{topic:'correct'}});
    assert.equal(detection.value.mode,'rules');
    assert.ok(detection.value.answer.includes('operation map'));

    const safe = await makeScan(pw,session,{fixture:'safe'});
    assert.equal(safe.scan.outcome,'no_match');
    assert.equal(safe.scan.filesChecked,1);
    const copy=await api<WorkingCopy>(pw+'/scans/'+match.scan.id+'/copy',{method:'POST',session,data:{expectedVersion:0,source:safe.source}});
    assert.equal(copy.value.version,1);
    const rescan = await makeScan(pw,session,{copyId:copy.value.id});
    assert.equal(rescan.scan.outcome,'no_match');
    assert.equal(rescan.scan.profile,'working-copy');

    const comparison=await api<{resolved:Finding[]}>(pw+'/scans/'+match.scan.id+'/compare/'+rescan.scan.id,{session});
    assert.equal(comparison.status,200);
    assert.equal(comparison.value.resolved[0]?.id,selected.id);
    const copyPath=pw+'/scans/'+match.scan.id+'/copy';
    const version2=await api<WorkingCopy>(copyPath,{method:'POST',session,data:{expectedVersion:1,source:safe.source+'\n# Revision two'}});
    assert.equal(version2.value.version,2);
    assert.equal((await api<{source:string}>(copyPath+'/versions/1',{session})).value.source,safe.source);
    assert.equal((await api(copyPath+'/versions/1',{session:memberToken})).status,404);

    const js = await makeScan(pw,session,{language:'javascript',source:'export function display(element, value) { element.innerHTML = value; }'});
    assert.equal(js.scan.outcome,'findings');
    assert.equal(js.findings[0]?.ruleId,'CS-003');

    await app!.close();
    app=undefined;
    const db = new DatabaseSync(dbPath);
    assert.equal(db.prepare('SELECT count(*) AS n FROM users WHERE password=?').get(fakePassword)?.n,0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM sessions WHERE token=?').get(session.split('=')[1]!)?.n,0);
    db.close();
    await connect();
    const restored=await api<{scans:number;findings:number;open:number}>(pw+'/overview',{session});
    assert.equal(restored.value.scans,4);
    assert.equal(restored.value.findings,match.findings.length+js.findings.length);
    assert.equal(restored.value.open,restored.value.findings-1);
    const review = await api<Finding>(detail,{session});
    assert.equal(review.value.status,'accepted_risk');
    assert.equal(review.value.reviewVersion,1);
    assert.equal((await api<WorkingCopy>(pw+'/scans/'+match.scan.id+'/copy',{session})).value.source,safe.source+'\n# Revision two');
    const curated=await makeScan(pw,session,{pullId:'profile-summary',path:'src/profile.js'});
    const curatedFinding=curated.findings.find(item=>item.ruleId==='CS-003');
    assert.ok(curatedFinding);
    const detective=await api<{proposal?:import('../shared/types.ts').StudioProposal}>(
      pw+'/findings/'+curatedFinding.id+'/detective',{method:'POST',session,data:{topic:'correct'}});
    const bound=detective.value.proposal;
    assert.ok(bound);
    const approval=pw+'/findings/'+curatedFinding.id+'/proposal';
    assert.equal((await api(approval,{method:'POST',session:memberToken,data:{proposal:bound,expectedVersion:0}})).status,404);
    assert.equal((await api(approval,{method:'POST',session,data:{proposal:{...bound,sourceRevision:'wrong'},expectedVersion:0}})).status,400);
    assert.equal((await api(approval,{method:'POST',session,data:{proposal:{...bound,after:'  card.dataset.state = "changed";'},expectedVersion:0}})).status,400);
    const accepted=await api<WorkingCopy>(approval,{method:'POST',session,data:{proposal:bound,expectedVersion:0}});
    assert.equal(accepted.status,200);
    assert.equal(accepted.value.version,2);
    const before=await api<{source:string}>(pw+'/scans/'+curated.scan.id+'/copy/versions/1',{session});
    assert.equal(before.value.source,curated.source);
    assert.match(accepted.value.source,/card\.textContent/);
    assert.equal((await api(approval,{method:'POST',session,data:{proposal:bound,expectedVersion:0}})).status,409);
    const verified=await makeScan(pw,session,{copyId:accepted.value.id});
    assert.equal(verified.scan.outcome,'no_match');
    assert.equal((await api<ScanDetail>(pw+'/scans/'+curated.scan.id,{session})).value.findings[0]?.id,curatedFinding.id);
    assert.equal((await api('/logout',{method:'POST',session})).status,200);
    assert.equal((await api(pw+'/overview',{session})).status,401);
    assert.equal((await api('/login',{method:'POST',data:{email:'test-owner@example.test',password:fakePassword}})).status,200);
  } finally {
    if (app) await app.close();
    await rm(directory,{recursive:true,force:true});
  }
});
