import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const origin=process.env.CS_VERIFY_ORIGIN??'http://127.0.0.1:5212';
const name=process.env.CS_VERIFY_REPOSITORY??'ShubhJain09/codesentinel';
const number=Number(process.env.CS_VERIFY_PR??10);
const path=process.env.CS_VERIFY_FILE??'tests/browser/final-acceptance.pw.ts';
let cookie='';
async function api(path,{method='GET',data,key}={}) {
  const response=await fetch(origin+'/api/academic/v1'+path,{method,headers:{
    ...(cookie?{Cookie:cookie}:{}),...(method==='GET'?{}:{Origin:origin}),
    ...(data?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{}),
  },...(data?{body:JSON.stringify(data)}:{})});
  const result=await response.json();
  assert.ok(response.ok,method+' '+path+': '+(result.error??response.status));
  if(response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
  return result;
}
const account='github-smoke-'+randomUUID().slice(0,8);
const session=await api('/register',{method:'POST',data:{name:'Synthetic GitHub smoke',username:account,email:account+'@example.test',
  password:randomUUID(),accepted:true,registrationCode:process.env.CS_REGISTRATION_CODE}});
const workspace='/workspaces/'+session.workspaces[0].id;
assert.equal((await api(workspace+'/github')).state,'configured');
const {repository,verified}=await api(workspace+'/github/repositories',{method:'POST',data:{name}});
assert.equal(verified.name.toLowerCase(),name.toLowerCase());
assert.ok(verified.branches.length>0);
const selection=await api(workspace+'/github/repositories/'+repository.id+'/pulls/'+number);
const selected=selection.files.find(file=>file.path===path);
assert.ok(selected?.language,'The selected changed file must be supported.');
const started=await api(workspace+'/scans',{method:'POST',key:randomUUID(),data:{githubRepositoryId:repository.id,number,path,base:selection.baseRevision,head:selection.headRevision}});
for(let attempt=0;attempt<40;attempt++) {
  const {scan,findings}=await api(workspace+'/scans/'+started.id);
  if(scan.state==='scanning') { await new Promise(resolve=>setTimeout(resolve,300));continue; }
  assert.equal(scan.state,'completed',scan.failure);
  assert.equal(scan.engineVersion,'1.188.0');
  assert.equal(scan.filesChecked,1);
  assert.equal(scan.profile,'github-pr');
  assert.equal(scan.context.baseRevision,selection.baseRevision);
  assert.equal(scan.context.headRevision,selection.headRevision);
  assert.ok(findings.every(finding=>scan.context.addedLines.includes(finding.line)));
  console.log(JSON.stringify({repository:verified.name,defaultBranch:verified.defaultBranch,
    branchCount:verified.branches.length,openPullCount:verified.pulls.length,pull:number,path,
    base:selection.baseRevision,head:selection.headRevision,addedLines:scan.context.addedLines.length,
    engine:scan.engineVersion,state:scan.state,outcome:scan.outcome,findings:findings.length,filesChecked:scan.filesChecked,
    durationMs:scan.durationMs},null,2));
  break;
}
const ended=await api(workspace+'/scans/'+started.id);
assert.equal(ended.scan.state,'completed');
