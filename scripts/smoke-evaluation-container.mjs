import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const name='codesentinel-eval-check-'+randomUUID().slice(0,8);
const volume=name+'-data';
const origin='https://evaluation.example.test';
const port=Number(process.env.CS_SMOKE_PORT??5213);
const base='http://127.0.0.1:'+port;
const image=process.env.CS_EVALUATION_IMAGE??'codesentinel:phase8c-eval';
const registrationCode=randomUUID();
function docker(args,options={}) { return execFileSync('docker',args,{encoding:'utf8',...options}).trim(); }
let cookie='';
async function api(path,method='GET',data,key) {
  const response=await fetch(base+'/api/academic/v1'+path,{method,headers:{
    ...(cookie?{Cookie:cookie}:{}),...(method==='GET'?{}:{Origin:origin}),
    ...(data?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{}),
  },...(data?{body:JSON.stringify(data)}:{})});
  if (response.headers.has('set-cookie')) {
    const setCookie=response.headers.get('set-cookie');
    assert.match(setCookie,/HttpOnly; SameSite=Strict.*; Secure/);
    cookie=setCookie.split(';')[0];
  }
  return {status:response.status,value:await response.json()};
}
async function ready() {
  for (let attempt=0;attempt<32;attempt++) {
    try { if((await fetch(base+'/api/ready',{signal:AbortSignal.timeout(1500)})).ok)return; }
    catch { /* The local runtime is still starting. */ }
    await delay(500);
  }
  throw new Error('The local container did not start with the pinned scanner.');
}
let started=false;
try {
  docker([
    'run','-d','--name',name,'--read-only','--tmpfs','/tmp:size=64m','--cap-drop','ALL','--security-opt','no-new-privileges',
    '-p','127.0.0.1:'+port+':5188','--mount','type=volume,source='+volume+',target=/data',
    '-e','CS_PUBLIC_ORIGIN='+origin,'-e','CS_SCANNER_DISABLED=0','-e','CS_REGISTRATION_CODE',image,
  ],{env:{...process.env,CS_REGISTRATION_CODE:registrationCode}});
  started=true;
  await ready();
  const manifest=docker(['exec',name,'cat','/app/SHA256SUMS']);
  const publicFiles=manifest.split('\n').filter(line=>line.includes('  dist/'));
  assert.ok(publicFiles.some(line=>line.endsWith('  dist/index.html')));
  for(const entry of publicFiles) {
    const [expected,path]=entry.split('  dist/');
    const response=await fetch(base+'/'+path.split('/').map(encodeURIComponent).join('/'));
    assert.equal(response.status,200,path);
    assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),expected,path);
    if(path.includes('third-party-licenses/'))assert.match(response.headers.get('content-type')??'',/^text\/plain/);
  }
  const licenseCount=publicFiles.filter(line=>line.includes('  dist/third-party-licenses/')).length;
  assert.ok(licenseCount>=59);
  assert.deepEqual(await (await fetch(base+'/api/health')).json(),{status:'ok'});
  assert.equal(docker(['exec','-e','HOME=/tmp',name,'/opt/semgrep/bin/semgrep','--version']),'1.188.0');
  assert.equal((await fetch(base+'/server/main.ts')).status,404);
  assert.equal((await fetch(base+'/.local/academic.sqlite')).status,404);
  assert.equal((await fetch(base+'/app/findings')).status,200);
  assert.equal((await api('/workspaces/live_abcd/overview')).status,401);
  assert.equal((await api('/session')).value.registration,'invite');

  const user={name:'Synthetic container reviewer',username:'container-review',email:'container-review@example.test',password:randomUUID(),accepted:true};
  assert.equal((await api('/register','POST',user)).status,403);
  const registered=await api('/register','POST',{...user,registrationCode});
  assert.equal(registered.status,201,registered.value.error);
  const workspace='/workspaces/'+registered.value.workspaces[0].id;
  const scan=await api(workspace+'/scans','POST',{fixture:'flagged'},randomUUID());
  assert.equal(scan.status,202,scan.value.error);
  const report=workspace+'/scans/'+scan.value.id;
  let run;
  for(let attempt=0;attempt<40;attempt++) {
    run=(await api(report)).value;
    if(run.scan.state!=='scanning')break;
    await delay(300);
  }
  assert.equal(run.scan.state,'completed',run.scan.failure);
  assert.equal(run.scan.engineVersion,'1.188.0');
  assert.equal(run.findings.length,1);

  docker(['restart',name]);
  await ready();
  assert.equal((await api(report)).value.findings[0].id,run.findings[0].id);
  const runtime=docker(['exec',name,'node','--version'])+' / '+docker(['exec',name,'python3','--version']);
  assert.notEqual(docker(['exec',name,'id','-u']),'0');
  assert.ok(docker(['exec',name,'cat','/app/deploy/semgrep/LICENSE']).includes('GNU LESSER GENERAL PUBLIC LICENSE'));
  assert.ok(docker(['exec',name,'cat','/app/deploy/semgrep/COPYRIGHT']).length>20);
  assert.ok(docker(['exec',name,'cat','/usr/local/share/codesentinel/semgrep-runtime-packages.txt']).includes('semgrep==1.188.0'));
  console.log(JSON.stringify({runtime,publicFiles:publicFiles.length,licenseCount,run:run.scan.state,
    findings:run.findings.length,engine:run.scan.engineVersion,inviteGate:true,secureCookie:true,persistedAfterRestart:true,nonRoot:true},null,2));
} finally {
  if(started)docker(['rm','-f',name]);
  try {docker(['volume','rm',volume],{stdio:['ignore','pipe','ignore']});}catch {/* A failed container launch may not have created it. */}
}
