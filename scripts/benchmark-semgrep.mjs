import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { cpus, arch, platform, release, totalmem } from 'node:os';
import { digest } from '../server/db.ts';
import { probeScanner, readFixtures, runScanner, SEMGREP_VERSION, languages } from '../server/scanner.ts';
import { ruleSetVersion } from '../shared/rules.ts';

const binary = process.env.CS_SEMGREP || 'semgrep';
const source = await readFile(new URL('../server/fixtures/semgrep-corpus.json',import.meta.url),'utf8');
const corpus=JSON.parse(source);
const {rulesDigest}=await readFixtures();
const workload = {
  language:'javascript', path:'larger-profile.js', addedLines:[420],
  source:Array.from({length:419},(_,i)=>'const fixture'+i+' = '+i+';').join('\n')+'\ncard.innerHTML = summary;\n',
  expected:['CS-003:420'],
};
const repetitions=3;
console.log(JSON.stringify({
  engine:SEMGREP_VERSION,rules:ruleSetVersion,rulesDigest,corpusDigest:'sha256:'+digest(source),repetitions,
  command:'CS_SEMGREP=<pinned-binary> node scripts/benchmark-semgrep.mjs',
  host:{node:process.version,os:platform(),release:release(),arch:arch(),cpu:cpus()[0]?.model,cores:cpus().length,ramBytes:totalmem()},
  scope:'synthetic local files; each timed run includes temporary staging, Semgrep process startup, parsing, redaction and result normalization',
  cases:corpus.map(({id,rule,language,expect,addedLines})=>({id,rule,language,expect,addedLines})),
  larger:{bytes:Buffer.byteLength(workload.source),lines:420,scope:'added line 420',sha256:digest(workload.source),thresholdMs:30000,expected:workload.expected},
},null,2));
assert.ok(await probeScanner(binary),'Select the pinned Semgrep binary');
const shape = findings=>findings.map(({ruleId,line,severity})=>({ruleId,line,severity}));
const report=[];
const definitions={TP:0,TN:0,FP:0,FN:0};
const exactFailures=[];
for (const c of corpus) {
  const file = 'fixture.'+languages[c.language];
  const samples=[];
  for(let n=0;n<repetitions;n++) {
    const start=performance.now();
    const actual=shape(await runScanner(binary,c.language,c.source,file,c.addedLines));
    samples.push({ms:performance.now()-start,actual});
  }
  const actual=samples[0].actual;
  const applicable=actual.filter(f=>f.ruleId===c.rule).map(f=>f.line);
  const expectedPositive=c.expect.length>0;
  const matched=applicable.length>0;
  definitions[expectedPositive?(matched?'TP':'FN'):(matched?'FP':'TN')]++;
  if(JSON.stringify(applicable)!==JSON.stringify(c.expect)||actual.length!==applicable.length) {
    exactFailures.push({case:c.id,expected:c.expect,actual});
  }
  if(!samples.every(s=>JSON.stringify(s.actual)===JSON.stringify(actual))) exactFailures.push({case:c.id,repeatable:false});
  report.push({id:c.id,samples});
}
const larger=[];
for(let n=0;n<repetitions;n++){
 const start=performance.now();
 const actual=(await runScanner(binary,workload.language,workload.source,workload.path,workload.addedLines)).map(f=>f.ruleId+':'+f.line);
 larger.push({ms:performance.now()-start,actual});
 if(JSON.stringify(actual)!==JSON.stringify(workload.expected)) exactFailures.push({workload:n,actual,expected:workload.expected});
}
const measure=report.flatMap(x=>x.samples.map(s=>s.ms)).sort((a,b)=>a-b);
const positives=definitions.TP+definitions.FN,negatives=definitions.TN+definitions.FP;
console.log(JSON.stringify({utcFinished:new Date().toISOString(),counts:definitions,
 falseNegativeRate:definitions.FN/positives,positiveCases:positives,falsePositiveRate:definitions.FP/negatives,negativeCases:negatives,
 medianMs:(measure[Math.floor((measure.length-1)/2)]+measure[Math.ceil((measure.length-1)/2)])/2,maxMs:measure.at(-1),
 exactFailures,larger,report},null,2));
assert.deepEqual(exactFailures,[]);
assert.ok(larger.every(x=>x.ms<30_000));
