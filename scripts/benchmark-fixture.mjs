import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { arch, cpus, release, totalmem, type } from 'node:os';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';

const baselineRevision = '1cd684660478134502fc3824b9598332e80ba988';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const inputs = ['src/lib/scanner.ts','src/data/rules.ts','src/data/fixtures.ts','package-lock.json'];
const pinned = Object.fromEntries(inputs.map(name => [name,hash(execFileSync('git',['show',baselineRevision+':'+name]))]));
for (const name of inputs.slice(0,3)) assert.equal(hash(readFileSync(name)),pinned[name],name+' differs from approved baseline');
const manifest = {
  baseline:baselineRevision,
  command:'npm run benchmark:fixture',
  caseNames:['demo-auth-service #12','billing-api #7','docs-site #3 (unsupported, outside timed workload)'],
  pinned,
  installedLock:hash(readFileSync('package-lock.json')),
  scope:'.js, .mjs, .cjs, .ts and .md added text lines only',
  exampleScope:'Each configured positive and negative rule example, with a whitespace-edge repeat of each example',
  workload:'One complete pass = positive and negative fixture scans. One warm-up, ten timed passes. Monotonic scan invocation through validated and redacted output.',
  thresholdMs:30000,
  expected:[
    'CS-004 src/db/users.js:18','CS-001 src/config/payments.js:4','CS-002 src/lib/pricing.js:23',
    'CS-003 src/client/profile.js:7','CS-005 src/server/session.js:26',
  ],
  host:{cpu:cpus()[0]?.model,logicalCores:cpus().length,ramBytes:totalmem(),os:type(),osRelease:release(),
    osBuild:process.platform==='darwin'?execFileSync('sw_vers',['-buildVersion'],{encoding:'utf8'}).trim():release(),arch:arch(),node:process.version},
};
const runner=await createServer({server:{middlewareMode:true,ws:false}, configFile:false});
try {
  const {scanPullRequest,isScannable}=await runner.ssrLoadModule('/src/lib/scanner.ts');
  const {findPullRequest}=await runner.ssrLoadModule('/src/data/fixtures.ts');
  const {RULES,RULESET_VERSION}=await runner.ssrLoadModule('/src/data/rules.ts');
  const positive=findPullRequest('demo-auth-service',12);
  const negative=findPullRequest('billing-api',7);
  const unsupported=findPullRequest('docs-site',3);
  assert.ok(positive&&negative&&unsupported);
  const workload=[positive,negative,unsupported].map(pr=>({
    pr:pr.repo+' #'+pr.number,files:pr.files.length, bodyBytes:Buffer.byteLength(JSON.stringify(pr)),
    filesInScope:pr.files.every(isScannable)?pr.files.length:0,
    addedLinesInScope:pr.files.every(isScannable)?pr.files.flatMap(f=>f.hunks.flatMap(h=>h.lines.filter(l=>l.kind==='add'&&l.newNo!==null))).length:0,
    filesMetadata:pr.files.map(file=>({path:file.path,bytes:Buffer.byteLength(JSON.stringify(file))})),
  }));
  const cases=RULES.flatMap(rule=>[['flagged',true],['ignored',false]].flatMap(([label,expected])=>
    rule.examples[label].flatMap(line=>[line,'  '+line+'  '].map(input=>({rule,input,expected})))));
  const expectation={positive:cases.filter(c=>c.expected).length,negative:cases.filter(c=>!c.expected).length};
  console.log(JSON.stringify({manifest,RULESET_VERSION,workload,expectation},null,2));
  const baseline=scanPullRequest(positive);
  assert.equal(baseline.outcome.kind,'findings');
  assert.deepEqual(baseline.outcome.findings.map(f=>f.ruleId+' '+f.filePath+':'+f.line),manifest.expected);
  const negativeBaseline=scanPullRequest(negative);
  assert.equal(negativeBaseline.outcome.kind,'clean');
  const bad=scanPullRequest(unsupported);
  assert.equal(bad.outcome.kind,'failed');assert.equal(bad.filesScanned,0);
  const outcomes={TP:0,FN:0,FP:0,TN:0};
  for (const c of cases) {
    const matched=!!c.rule.test(c.input);
    outcomes[c.expected?(matched?'TP':'FN'):(matched?'FP':'TN')]++;
  }
  const utcStart=new Date().toISOString();
  const passes=[];
  for(let index=0;index<10;index++){
    const positiveStarted=new Date().toISOString();
    const start=performance.now();
    const a=scanPullRequest(positive);
    const split=performance.now();
    const boundary=new Date().toISOString();
    const b=scanPullRequest(negative);
    const end=performance.now();
    const negativeFinished=new Date().toISOString();
    assert.deepEqual(a,baseline);
    assert.deepEqual(b,negativeBaseline);
    passes.push({positiveStarted,positiveFinished:boundary,negativeStarted:boundary,negativeFinished,
      positiveMs:split-start,negativeMs:end-split,totalMs:end-start});
  }
  const sorted=passes.map(p=>p.totalMs).sort((a,b)=>a-b);
  const report={utcStart,utcEnd:new Date().toISOString(),passes,medianMs:(sorted[4]+sorted[5])/2,maxMs:sorted.at(-1),
    positivesInSample:baseline.outcome.findings.length,scopeChecked:[baseline.filesScanned,scanPullRequest(negative).filesScanned],
    linesChecked:[baseline.linesScanned,scanPullRequest(negative).linesScanned],outcomes,unsupported:{execution:'failed',filesChecked:bad.filesScanned}};
  console.log(JSON.stringify(report,null,2));
  assert.equal(outcomes.FN,0);
  assert.equal(outcomes.FP,0);
  assert.ok(report.maxMs<manifest.thresholdMs);
} finally { await runner.close(); }
