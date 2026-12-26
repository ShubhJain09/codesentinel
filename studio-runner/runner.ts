import { spawn } from 'node:child_process';
import { createHash,randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdtempSync, rmdirSync } from 'node:fs';
import { createServer, get } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname,isAbsolute,join } from 'node:path';
import { executionActions,executionLanguages,runnerProtocol,type ExecutionRequest,type ExecutionResult } from '../shared/execution.ts';

const image=process.env.CS_STUDIO_IMAGE_ID??'';
const socket=process.env.CS_STUDIO_RUNNER_SOCKET??'';
const docker=process.env.CS_STUDIO_DOCKER_BIN??'/usr/local/bin/docker';
const childEnv={PATH:'/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin',HOME:process.env.HOME??'',LANG:'C.UTF-8'};
const marker='CS_STUDIO_VERIFIED\n';
const label='app.codesentinel.studio-local='+createHash('sha256').update(socket).digest('hex').slice(0,16);
const namePattern=/^cs-studio-[0-9a-f-]{36}$/;
let engine='';
let engineSocket='';
let cleanConfig='';
let ready=false;
let busy=false;
let stop:AbortController|undefined;
let jobId:string|undefined;
let active:Promise<ExecutionResult>|undefined;

type Interrupt='cancelled'|'timed_out'|'output_limit';
type Command={code:number|null;out:string;err:string;interrupted?:Interrupt};
function command(args:string[],{input='',ms=8_000,limit=16_384,signal,cleanup}:{input?:string;ms?:number;limit?:number;signal?:AbortSignal;cleanup?:()=>Promise<void>}={}):Promise<Command>{
  return new Promise(resolve=>{
    const child=spawn(docker,[...(engine?['--config',cleanConfig,'--host',engine]:[]),...args],{env:childEnv,stdio:['pipe','pipe','pipe']});
    const out:Buffer[]=[],err:Buffer[]=[];
    let size=0,interrupt:Interrupt|undefined;
    let stopped:Promise<void>|undefined;
    function end(reason:Interrupt){
      if(interrupt)return;
      interrupt=reason;
      if(cleanup)stopped=cleanup().catch(()=>{ready=false;});
      child.kill('SIGKILL');
    }
    function collect(chunks:Buffer[],data:Buffer){
      const space=Math.max(0,limit-size);
      if(space)chunks.push(data.subarray(0,space));
      size+=data.length;
      if(size>limit)end('output_limit');
    }
    const deadline=setTimeout(()=>end('timed_out'),ms);
    const abort=()=>end('cancelled');
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted)abort();
    child.stdout.on('data',data=>collect(out,data));
    child.stderr.on('data',data=>collect(err,data));
    child.on('error',()=>{});
    child.stdin.on('error',()=>{});
    child.once('close',code=>{
      clearTimeout(deadline);
      signal?.removeEventListener('abort',abort);
      void Promise.resolve(stopped).then(()=>resolve({code,out:Buffer.concat(out).toString('utf8'),err:Buffer.concat(err).toString('utf8'),
        ...(interrupt?{interrupted:interrupt}:{})}));
    });
    child.stdin.end(input);
  });
}
function engineReachable() {
  return new Promise<boolean>(resolve=>{
    const req=get({socketPath:engineSocket,path:'/_ping',agent:false,signal:AbortSignal.timeout(600)},res=>{
      res.resume();
      resolve(res.statusCode===200);
    });
    req.once('error',()=>resolve(false));
  });
}

async function required(args:string[]) {
  const result=await command(args);
  if(result.code!==0||result.interrupted)throw new Error('Docker isolation command failed.');
  return result.out.trim();
}
async function remove(name:string) {
  await command(['rm','--force',name]);
  const names=await required(['ps','--all','--filter','name=^/'+name+'$','--format','{{.Names}}']);
  if(names)throw new Error('Container cleanup could not be verified.');
}
function verifyContainer(json:string,name:string) {
  const row=JSON.parse(json);
  const cfg=row.HostConfig;
  const tmpfs=cfg.Tmpfs?.['/work']??'';
  if(row.Name!=='/'+name||row.Image!==image||row.Config.User!=='65532:65532'||cfg.NetworkMode!=='none'
    ||!cfg.ReadonlyRootfs||cfg.Privileged||cfg.Binds?.length||cfg.VolumesFrom?.length||cfg.Devices?.length||cfg.DeviceRequests?.length||cfg.PortBindings&&Object.keys(cfg.PortBindings).length
    ||row.Mounts.some((mount:{Type:string;Destination:string})=>mount.Type!=='tmpfs'||mount.Destination!=='/work')
    ||cfg.PidMode==='host'||cfg.IpcMode!=='none'||cfg.CgroupnsMode!=='private'||cfg.Init!==true||!cfg.CapDrop?.includes('ALL')||cfg.CapAdd?.length
    ||cfg.SecurityOpt?.length!==1||!cfg.SecurityOpt[0].startsWith('no-new-privileges')
    ||cfg.Memory!==268435456||cfg.MemorySwap!==268435456||cfg.NanoCpus!==500000000||cfg.PidsLimit!==32
    ||row.Config.Env.some((value:string)=>!['PATH','LANG','GPG_KEY','PYTHON_VERSION','PYTHON_SHA256'].includes(value.split('=')[0]!))
    ||cfg.LogConfig.Type!=='none'||!cfg.Ulimits?.some((limit:{Name:string;Soft:number;Hard:number})=>limit.Name==='nofile'&&limit.Soft===128&&limit.Hard===128)||!['noexec','nosuid','nodev','size=8388608','uid=65532','gid=65532','mode=0700'].every(flag=>tmpfs.split(',').includes(flag)))throw new Error('Required container controls unavailable.');
}
// Run each supported job in a separate, restricted container with bounded time and output.
async function execute(input:ExecutionRequest|'probe',signal?:AbortSignal):Promise<ExecutionResult> {
  const name='cs-studio-'+randomUUID();
  const started=performance.now();
  const probe=input==='probe';
  let result:ExecutionResult;
  const unavailable=():ExecutionResult=>({status:'unavailable',exitCode:null,stdout:'',stderr:'The local runner could not verify or maintain its isolation.',durationMs:Math.round(performance.now()-started),truncated:false});
  try {
    await required(['create','--pull=never','--name',name,'--label',label,'--interactive','--init',
      '--user','65532:65532','--network','none','--ipc','none','--cgroupns','private','--read-only','--cap-drop','ALL',
      '--security-opt','no-new-privileges=true','--memory','268435456','--memory-swap','268435456','--cpus','0.5','--pids-limit','32',
      '--ulimit','nofile=128:128','--log-driver','none','--tmpfs','/work:rw,noexec,nosuid,nodev,size=8388608,uid=65532,gid=65532,mode=0700',
      image,probe?'probe':input.language,probe?'probe':input.action]);
    const inspect=await required(['inspect','--format','{{json .}}',name]);
    verifyContainer(inspect,name);
    const process=signal?.aborted?{code:null,out:'',err:'',interrupted:'cancelled' as const}:
      await command(['start','--attach','--interactive',name],
        {input:probe?'':input.source,signal,ms:10_000,limit:12_288,cleanup:()=>remove(name)});
    if(probe){
      const versions=process.out.trim().split(/\r?\n/);
      if(process.code!==0||versions.length!==3||versions[0]!=='Python 3.12.16'||versions[1]!=='v24.23.0'||versions[2]!=='Version 5.9.3')
        throw new Error('In-container isolation or runtime version verification failed.');
    } else if(!process.interrupted&&!process.out.startsWith(marker))throw new Error('Runtime isolation acknowledgement missing.');
    const state=process.interrupted?null:JSON.parse(await required(['inspect','--format','{{json .State}}',name]));
    if(state?.Running||state?.Error)throw new Error('The runtime did not report a completed process.');
    const exitCode=state?.ExitCode??null;
    const status=process.interrupted??(exitCode===0?'completed':'failed');
    result={status,exitCode,stdout:probe?process.out:process.out.replace(/^CS_STUDIO_VERIFIED\n/,''),stderr:process.err,
      durationMs:Math.round(performance.now()-started),truncated:status==='output_limit'};
  } catch(error) {
    if(probe)console.error(error instanceof Error?error.message:'Runner probe failed.');
    ready=false;result=unavailable();
  }
  try {await remove(name);} catch {ready=false;result=unavailable();}
  return result;
}

async function start() {
  if(!/^sha256:[0-9a-f]{64}$/.test(image)||!isAbsolute(docker)||!isAbsolute(socket))throw new Error('Set an absolute socket and Docker path and an immutable local image ID.');
  const parent=lstatSync(dirname(socket));
  if(!parent.isDirectory()||parent.uid!==process.getuid?.()||(parent.mode&0o077)!==0)throw new Error('Runner socket requires an operator-owned private directory.');
  engine=await required(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
  if(!/^unix:\/\/\/[^\n]+$/.test(engine))throw new Error('Only a local Unix Docker endpoint is allowed.');
  engineSocket=fileURLToPath(engine.replace(/^unix:/,'file:'));
  cleanConfig=mkdtempSync(join(dirname(socket),'docker-config-'));
  const constraints=JSON.parse(await required(['info','--format','{{json .}}']));
  if(constraints.OSType!=='linux'||constraints.CgroupVersion!=='2'||!constraints.SecurityOptions?.some((value:string)=>value==='name=seccomp,profile=builtin'))
    throw new Error('Linux cgroup v2 and Docker built-in seccomp are required.');
  const server=createServer({maxHeaderSize:4096,requestTimeout:4000,headersTimeout:4000},async(req,res)=>{
    const send=(status:number,data:unknown)=>{
      if(!res.destroyed)res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));
    };
    if(req.method==='GET'&&req.url==='/capability')return send(200,{protocol:runnerProtocol,ready:ready&&await engineReachable(),busy});
    const cancel=/^\/cancel\/(live_[0-9a-f-]{36})$/.exec(req.url??'');
    if(req.method==='POST'&&cancel){
      if(cancel[1]!==jobId||!active)return send(404,{});
      stop?.abort();
      return send(200,await active);
    }
    const match=/^\/execute\/(live_[0-9a-f-]{36})$/.exec(req.url??'');
    if(req.method!=='POST'||!match||req.headers['content-type']!=='application/json')return send(404,{});
    if(!ready||busy)return send(ready?429:503,{});
    busy=true;
    try {
      const chunks:Buffer[]=[];
      let size=0;
      for await(const chunk of req) {
        size+=chunk.length;
        if(size>200_000)return send(413,{});
        chunks.push(chunk);
      }
      const input=JSON.parse(Buffer.concat(chunks).toString('utf8')) as ExecutionRequest;
      if(!input||Object.keys(input).length!==3||!executionActions.includes(input.action)||!executionLanguages.includes(input.language)
        ||(input.language==='typescript'&&input.action==='test')||typeof input.source!=='string'||!input.source.trim()
        ||Buffer.byteLength(input.source)>32768||input.source.includes('\0'))return send(400,{});
      const control=new AbortController();
      stop=control;jobId=match[1];
      res.once('close',()=>control.abort());
      active=execute(input,stop.signal);
      send(200,await active);
    } catch {send(400,{});}
    finally {active=undefined;stop=undefined;jobId=undefined;busy=false;}
  });
  process.umask(0o077);
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(socket,resolve);});
  chmodSync(socket,0o600);
  const abandoned=await required(['ps','--all','--filter','label='+label,'--format','{{.Names}}']);
  for(const name of abandoned.split('\n').filter(Boolean)){
    if(!namePattern.test(name))throw new Error('Unexpected local runner container.');
    await remove(name);
  }
  const shutdown=async()=>{
    ready=false;stop?.abort();
    await active;
    server.close(()=>{try{rmdirSync(cleanConfig);}catch{/* Preserve a nonempty operator directory. */}});
  };
  process.once('SIGTERM',()=>void shutdown());
  process.once('SIGINT',()=>void shutdown());
  const probe=await execute('probe');
  ready=probe.status==='completed';
  console.log(ready?'Studio runner ready (Python 3.12.16, Node 24.23.0, TypeScript 5.9.3).':'Studio runner disabled. Verify the Docker isolation controls.');
}
await start();
