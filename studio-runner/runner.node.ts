import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash,randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { studioRunner } from '../server/studio-client.ts';
import type { ExecutionRequest } from '../shared/execution.ts';

const path=process.env.CS_STUDIO_RUNNER_SOCKET;
const runner=studioRunner(path,'127.0.0.1','http://127.0.0.1:5225');
const id=()=> 'live_'+randomUUID();
const run=(language:ExecutionRequest['language'],action:ExecutionRequest['action'],source:string)=>runner!.execute(id(),{language,action,source});
const docker=process.env.CS_STUDIO_DOCKER_BIN??'/usr/local/bin/docker';
const label='app.codesentinel.studio-local='+createHash('sha256').update(path??'').digest('hex').slice(0,16);
const containers=(all=false)=>execFileSync(docker,['ps',...(all?['--all']:[]),'--filter','label='+label,'--format','{{.Names}}'],{encoding:'utf8'}).trim();

test('pinned Python, JavaScript, TypeScript, syntax checks, test pass/fail and process diagnostics',{timeout:40_000},async()=>{
  assert.ok(runner&&(await runner.capability()).ready,'Start the verified local runner before this test.');
  const py=await run('python','run','import sys\nprint("python stdout")\nprint("python stderr",file=sys.stderr)\nsys.exit(7)\n');
  assert.equal(py.status,'failed');assert.equal(py.exitCode,7);
  assert.equal(py.stdout,'python stdout\n');assert.equal(py.stderr,'python stderr\n');assert.ok(py.durationMs>0);
  const js=await run('javascript','run','console.log("javascript stdout");\n');
  assert.equal(js.exitCode,0);assert.match(js.stdout,/javascript stdout/);
  const ts=await run('typescript','run','const amount: number = 3; console.log(amount * 7);\n');
  assert.equal(ts.exitCode,0);assert.equal(ts.stdout,'21\n');
  const tsError=await run('typescript','check','const amount: number = "text";\n');
  assert.equal(tsError.exitCode,2);
  assert.match(tsError.stdout+tsError.stderr,/error TS2322/);
  const syntax=await run('javascript','check','const missing = ;\n');
  assert.equal(syntax.exitCode,1);assert.match(syntax.stderr,/SyntaxError/);
  const pass=await run('python','test','import unittest\nclass Sample(unittest.TestCase):\n def test_equal(self): self.assertEqual(3, 3)\n');
  assert.equal(pass.exitCode,0);assert.match(pass.stderr,/Ran 1 test/);
  const fail=await run('javascript','test','import test from "node:test"; import assert from "node:assert/strict"; test("sample",()=>assert.equal(3, 4));\n');
  assert.equal(fail.exitCode,1);assert.match(fail.stdout,/AssertionError/);assert.match(fail.stdout,/fail 1/);
  const jsPass=await run('javascript','test','import test from "node:test"; test("example",()=>{});');
  assert.equal(jsPass.exitCode,0);assert.match(jsPass.stdout,/pass 1/);
  const pyFail=await run('python','test','import unittest\nclass Sample(unittest.TestCase):\n def test_bad(self): self.assertEqual(1, 2)\n');
  assert.equal(pyFail.exitCode,1);assert.match(pyFail.stderr,/FAILED \(failures=1\)/);
  assert.equal(containers(true),'');
});

test('kernel confinement, output cap, deadline, cancellation and fresh files per job',{timeout:55_000},async()=>{
  assert.ok(runner&&(await runner.capability()).ready);
  const controls=await run('python','run',[
    'import errno, os, pathlib, socket',
    'assert os.getuid() == 65532',
    'assert set(os.environ) == {"HOME","PATH","LANG","TMPDIR","NO_COLOR"}',
    'assert not pathlib.Path("/var/run/docker.sock").exists()',
    'assert not pathlib.Path("/app").exists()',
    'for name, limit in {"cpu.max":"50000 100000","pids.max":"32","memory.max":"268435456","memory.swap.max":"0"}.items():',
    ' assert pathlib.Path("/sys/fs/cgroup",name).read_text().strip()==limit',
    'try: pathlib.Path("/outside.txt").write_text("test")',
    'except OSError as exc: assert exc.errno in (errno.EROFS,errno.EACCES)',
    'else: raise AssertionError("root write allowed")',
    'try: socket.create_connection(("192.0.2.1",9),timeout=0.4)',
    'except OSError as exc: assert exc.errno in (errno.ENETUNREACH,errno.EHOSTUNREACH)',
    'else: raise AssertionError("egress unexpectedly available")',
    'pathlib.Path("isolated-marker").write_text("test data")',
    'try:',
    ' with open("bounded-write","wb") as output:',
    '  for index in range(9): output.write(b"x" * 1048576)',
    'except OSError as exc: assert exc.errno == errno.ENOSPC',
    'else: raise AssertionError("tmpfs limit missing")',
    'print("verified current kernel limits and no credentials")',
  ].join('\n'));
  assert.equal(controls.exitCode,0,controls.stderr);
  assert.match(controls.stdout,/verified current kernel/);
  assert.equal((await run('python','run','from pathlib import Path\nassert not Path("isolated-marker").exists()\n')).exitCode,0);
  const bounded=await run('javascript','run','console.log("z".repeat(20000));\n');
  assert.equal(bounded.status,'output_limit');assert.equal(bounded.truncated,true);
  assert.ok(Buffer.byteLength(bounded.stdout+bounded.stderr)<=12288);
  const timeout=await run('javascript','run','setTimeout(()=>console.log("late"),60000);\n');
  assert.equal(timeout.status,'timed_out');assert.equal(timeout.exitCode,null);
  const job=id();
  const promise=runner!.execute(job,{language:'javascript',action:'run',source:'setTimeout(()=>console.log("late"),60000);'});
  for(let attempt=0;attempt<30&&!containers();attempt++)await wait(75);
  assert.ok(containers(),'job container started before Stop');
  const cancelled=await runner!.cancel(job);
  assert.equal(cancelled.status,'cancelled');
  assert.equal((await promise).status,'cancelled');
  assert.equal(containers(true),'');
});
