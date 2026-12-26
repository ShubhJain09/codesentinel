import { readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { spawn } from 'node:child_process';

const read=path=>readFileSync(path,'utf8').trim();
const env={PATH:'/usr/local/bin:/usr/bin:/bin',HOME:'/work',TMPDIR:'/work',LANG:'C.UTF-8',NO_COLOR:'1'};
function verified() {
  const status=read('/proc/self/status');
  const mounts=read('/proc/self/mountinfo').split('\n').map(line=>line.split(' '));
  const mount=(path)=>mounts.find(parts=>parts[4]===path);
  return process.getuid()===65532&&process.getgid()===65532
    &&/^NoNewPrivs:\s+1$/m.test(status)&&/^Seccomp:\s+2$/m.test(status)
    &&['Prm','Eff','Bnd'].every(name=>new RegExp('^Cap'+name+':\\s+0+$','m').test(status))
    &&read('/sys/fs/cgroup/memory.max')==='268435456'&&read('/sys/fs/cgroup/memory.swap.max')==='0'
    &&read('/sys/fs/cgroup/pids.max')==='32'&&read('/sys/fs/cgroup/cpu.max')==='50000 100000'
    &&Object.values(networkInterfaces()).flat().every(address=>address.internal)
    &&read('/proc/net/route').split('\n').length===1
    &&mount('/')?.[5].split(',').includes('ro')
    &&['rw','nosuid','nodev','noexec'].every(flag=>mount('/work')?.[5].split(',').includes(flag))
    &&mount('/work')?.join(' ').includes(' - tmpfs ')
    &&statfsSync('/work').bsize*statfsSync('/work').blocks===8388608;
}

const run=(bin,args)=>new Promise(resolve=>{
  const child=spawn(bin,args,{env,cwd:'/work',stdio:['ignore','inherit','inherit']});
  child.once('error',()=>resolve(125));
  child.once('exit',(code,signal)=>resolve(code??(signal==='SIGKILL'?137:128)));
});
async function main() {
  if (!verified()) { process.stderr.write('Runtime isolation verification failed.\n');return 125; }
  const [language,action]=process.argv.slice(2);
  if(language==='probe'&&action==='probe') {
    return (await run('python3',['--version']))||(await run('node',['--version']))
      ||(await run('node',['/opt/typescript/bin/tsc','--version']));
  }
  const extensions={python:'py',javascript:'mjs',typescript:'mts'};
  if (!Object.hasOwn(extensions,language)||!['run','check','test'].includes(action)||(language==='typescript'&&action==='test'))return 125;
  const pieces=[];
  let size=0;
  for await(const part of process.stdin) {
    size+=part.length;
    if(size>32768)return 125;
    pieces.push(part);
  }
  const file='/work/entry.'+extensions[language];
  writeFileSync(file,Buffer.concat(pieces),{mode:0o600,flag:'wx'});
  process.stdout.write('CS_STUDIO_VERIFIED\n');
  if(language==='python'){
    if(action==='test')return run('python3',['-I','-B','-m','unittest','discover','-s','/work','-p','entry.py']);
    if(action==='check')return run('python3',['-I','-m','py_compile',file]);
    return run('python3',['-I','-u','-B',file]);
  }
  if(language==='javascript'){
    return run('node',[...({run:[],test:['--test','--test-concurrency=1'],check:['--check']}[action]),file]);
  }
  const code=await run('node',['/opt/typescript/bin/tsc','--strict','--skipLibCheck','--target','ES2022','--module','NodeNext',
    '--pretty','false',...(action==='check'?['--noEmit']:['--outDir','/work/out']),file]);
  return code||action==='check'?code:run('node',['/work/out/entry.mjs']);
}
const watchdog=setTimeout(()=>process.exit(124),12_000).unref();
try {process.exitCode=await main();} catch {process.exitCode=125;}
finally {clearTimeout(watchdog);}
