import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { request } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startServer } from './main.ts';

test('HTTPS evaluation requires a registration code and secure session cookies',async()=>{
  const origin='https://evaluation.example.test';
  await assert.rejects(startServer({origin,dbPath:':memory:',port:0,registrationCode:''}),/registration code/);
  const registrationCode=randomUUID();
  const service=await startServer({origin,dbPath:':memory:',port:0,registrationCode,engine:process.env.CS_TEST_SEMGREP??'semgrep'});
  try {
    const address=service.server.address();
    assert.ok(address&&typeof address!=='string');
    const base='http://127.0.0.1:'+address.port+'/api/academic/v1';
    const session=await (await fetch(base+'/session')).json() as {registration:string};
    assert.equal(session.registration,'invite');
    const post=(data:Record<string,unknown>)=>fetch(base+'/register',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)});
    const synthetic={name:'Synthetic Evaluator',username:'test-evaluator',email:'audit@example.test',password:randomUUID(),accepted:true};
    assert.equal((await post(synthetic)).status,403);
    const response=await post({...synthetic,registrationCode});
    assert.equal(response.status,201);
    assert.match(response.headers.get('set-cookie')??'',/HttpOnly; SameSite=Strict.*; Secure/);
    const cookie=response.headers.getSetCookie()[0]!.split(';')[0]!;
    const {workspaces}=await response.json() as {workspaces:{id:string}[]};
    const contributions=await fetch(base+'/workspaces/'+workspaces[0]!.id+'/contributions?kind=issue',{
      headers:{Cookie:cookie},
    });
    assert.equal(contributions.status,404);
    assert.match((await contributions.json()).error,/only on the local development instance/);
    assert.equal(service.engineReady,false,'The HTTPS package defaults to scanner-disabled.');
    const scan=await fetch(base+'/workspaces/'+workspaces[0]!.id+'/scans',{
      method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':randomUUID()},
      body:JSON.stringify({fixture:'flagged'}),
    });
    assert.equal(scan.status,503);
    assert.match((await scan.json()).error,/Pinned Semgrep is not available/);
  } finally {await service.close();}
});

test('hosted startup refuses the local GitHub publication configuration',async()=>{
  const origin='https://evaluation.example.test';
  let providerRequests=0;
  await assert.rejects(startServer({
    origin,dbPath:':memory:',port:0,registrationCode:randomUUID(),
    githubApp:{
      clientId:'synthetic-app',secret:'synthetic-test-secret',slug:'synthetic-app',key:Buffer.alloc(32),
      publishRepository:'synthetic/disposable',commitPublishing:true,contributions:true,
      transport:async()=>{providerRequests++;return new Response(null,{status:503});},
    },
  }),/publishing is available only on the approved localhost:5225 configuration/);
  assert.equal(providerRequests,0);
});

test('hosted health, CSP, trusted origin and chunked request limits are enforced',async t=>{
  const assets=await mkdtemp(join(tmpdir(),'cs-hosted-security-'));
  t.after(()=>rm(assets,{recursive:true,force:true}));
  await writeFile(join(assets,'index.html'),'<!doctype html><title>Evaluation test</title>');
  const origin='https://evaluation.example.test';
  const service=await startServer({origin,assets,dbPath:':memory:',port:0,registrationCode:randomUUID(),engine:process.env.CS_TEST_SEMGREP??'semgrep'});
  try {
    const address=service.server.address();
    assert.ok(address&&typeof address!=='string');
    const base='http://127.0.0.1:'+address.port;
    assert.deepEqual(await (await fetch(base+'/api/health')).json(),{status:'ok'});
    assert.deepEqual(await (await fetch(base+'/api/ready')).json(),{status:'ready'});
    const page=await fetch(base+'/app');
    assert.match(page.headers.get('content-security-policy')??'',/frame-ancestors 'none'/);
    assert.match(page.headers.get('strict-transport-security')??'',/max-age=31536000/);
    const path='/api/academic/v1/register';
    const wrongOrigin=await fetch(base+path,{method:'POST',headers:{Origin:'https://other.example.test','Content-Type':'application/json'},body:'{}'});
    assert.equal(wrongOrigin.status,403);
    assert.equal(wrongOrigin.headers.has('access-control-allow-origin'),false);
    const rejectOversize=await new Promise<{status?:number;connection?:string}>((resolve,reject)=>{
      const req=request(base+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'}},res=>{
        res.resume();
        resolve({status:res.statusCode,connection:res.headers.connection});
      });
      req.once('error',reject);
      req.write(Buffer.alloc(160*1024,32));
      req.end(Buffer.alloc(48*1024,32));
    });
    assert.deepEqual(rejectOversize,{status:413,connection:'close'});
  } finally {
    await service.close();
  }
});

test('the service bounds concurrent AI work without blocking deterministic guidance',{timeout:12_000},async()=>{
  const origin='http://127.0.0.1:5225';
  let entrants=0;
  let release!:()=>void;
  const providerWait=new Promise<void>(resolve=>{release=resolve;});
  const model='openai/gpt-oss-120b';
  const service=await startServer({origin,dbPath:':memory:',port:0,engine:process.env.CS_TEST_SEMGREP??'semgrep',
    detective:{provider:'groq',model,apiKey:'synthetic-test-credential',transport:async()=>{
      entrants++;
      await providerWait;
      return Response.json({model,choices:[{finish_reason:'stop',message:{content:'{"answer":"Use the supported safe operation.","edit":"none"}'}}]});
    }},
  });
  const pending:Promise<Response>[]=[];
  try {
    const address=service.server.address();
    assert.ok(address&&typeof address!=='string');
    const base='http://127.0.0.1:'+address.port+'/api/academic/v1';
    let cookie='';
    const send=(endpoint:string,data?:Record<string,unknown>)=>fetch(base+endpoint,{
      method:data?'POST':'GET',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':randomUUID()},
      ...(data?{body:JSON.stringify(data)}:{}),
    });
    const registration=await send('/register',{username:'ai-cap-test',email:'cap@example.test',password:randomUUID(),name:'Synthetic reviewer',accepted:true});
    assert.equal(registration.status,201);
    cookie=registration.headers.getSetCookie()[0]!.split(';')[0]!;
    const scope='/workspaces/'+(await registration.json()).workspaces[0].id;
    const scan=await send(scope+'/scans',{fixture:'flagged'});
    assert.equal(scan.status,202);
    const report=scope+'/scans/'+(await scan.json()).id;
    let findingId:string|undefined;
    for(let i=0;i<80&&!findingId;i++){
      const result=await (await send(report)).json();
      findingId=result.findings[0]?.id;
      if(!findingId)await delay(80);
    }
    assert.ok(findingId);
    const endpoint=scope+'/findings/'+findingId+'/detective';
    const question={topic:'correct',useProvider:true};
    for(let i=0;i<3;i++)pending.push(send(endpoint,question));
    for(let i=0;i<60&&entrants<3;i++)await delay(25);
    assert.equal(entrants,3);
    assert.equal((await send(endpoint,question)).status,429);
    assert.equal((await (await send(endpoint,{topic:'correct'})).json()).mode,'rules');
    assert.equal(entrants,3);
    release();
    assert.deepEqual((await Promise.all(pending)).map(response=>response.status),[200,200,200]);
  } finally {
    release();
    await Promise.allSettled(pending);
    await service.close();
  }
});
