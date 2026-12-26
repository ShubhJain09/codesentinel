import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { startServer } from '../server/main.ts';

test('a saved run and checkpoint reopen after restarting the service',{timeout:45_000},async t=>{
  const folder=await mkdtemp(join(tmpdir(),'cs-studio-persistence-'));
  const origin='http://127.0.0.1:5225';
  const options={origin,port:0,dbPath:join(folder,'test.sqlite'),
    engine:process.env.CS_TEST_SEMGREP??'semgrep',studioSocket:process.env.CS_STUDIO_RUNNER_SOCKET,accountSecurity:{oauth:{}}};
  let app=await startServer(options);
  t.after(async()=>{await app.close();await rm(folder,{recursive:true,force:true});});
  let cookie='';
  const send=async (path:string,data?:unknown)=>{
    const address=app.server.address();
    assert.ok(address&&typeof address==='object');
    const response=await fetch('http://127.0.0.1:'+address.port+'/api/academic/v1'+path,{
      method:data===undefined?'GET':'POST',
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':randomUUID()},
      ...(data===undefined?{}:{body:JSON.stringify(data)}),
    });
    if(path==='/register')cookie=response.headers.getSetCookie()[0]!.split(';')[0]!;
    return {status:response.status,value:await response.json()};
  };
  const account=await send('/register',{email:'studio-persistence@example.test',username:'studio-persistence',
    name:'Synthetic reviewer',password:'only a synthetic integration password',accepted:true});
  assert.equal(account.status,201);
  const scope='/workspaces/'+account.value.workspaces[0].id;
  const created=await send(scope+'/scans',{language:'javascript',source:'console.log("original");'});
  assert.equal(created.status,202);
  const report=scope+'/scans/'+created.value.id;
  for(let retry=0;retry<60&&(await send(report)).value.scan.state==='scanning';retry++)await wait(200);
  assert.equal((await send(report)).value.scan.state,'completed');
  const copy=await send(report+'/copy',{source:'console.log("durable execution");',expectedVersion:0});
  assert.equal(copy.status,200);
  assert.equal((await send(report+'/executions',{action:'run',expectedVersion:0})).status,409);
  const run=await send(report+'/executions',{action:'run',expectedVersion:copy.value.version});
  assert.equal(run.status,202);
  const url=report+'/executions/'+run.value.id;
  for(let retry=0;retry<80&&(await send(url)).value.status==='running';retry++)await wait(150);
  const finished=await send(url);
  assert.equal(finished.value.status,'completed');assert.equal(finished.value.stdout,'durable execution\n');
  await app.close();
  app=await startServer(options);
  assert.deepEqual(await send(url),finished);
  assert.deepEqual(await send(report+'/copy'),copy);
});
