import { digest, id, now, transaction, type DB } from './db.ts';
import { sampleInput } from './pulls.ts';
import { languages, redact, runScanner, ScanFailure, SEMGREP_VERSION, validSource } from './scanner.ts';
import { check, type limiter } from './security.ts';
import type { scanRecords } from './scan-records.ts';
import type { Language, ScanContext, Scan } from '../shared/types.ts';

export function createScanJobs({db, engine, engineReady, fixtures, rates, scanRow}: {
  db:DB; engine:string; engineReady:boolean;
  fixtures:{flagged:string; safe:string; rulesDigest:string};
  rates:ReturnType<typeof limiter>; scanRow:ReturnType<typeof scanRecords>['scanRow'];
}) {
  const active = new Set<Promise<void>>();
  async function finishScan(scanId: string, language: Language|null, source: string, fileName: string, context: ScanContext|null) {
    const start = performance.now();
    const elapsed = () => Math.ceil(performance.now()-start);
    try {
      if (!language) throw new ScanFailure('Unsupported changed file. No analysis rules were run.');
      const findings = await runScanner(engine, language, source, fileName, context?.origin==='github-branch'?undefined:context?.addedLines);
      transaction(db, () => {
        const insert = db.prepare('INSERT INTO findings (id,scanId,ruleId,severity,fileName,line,evidence,message,guidance,fingerprint) VALUES (?,?,?,?,?,?,?,?,?,?)');
        for (const f of findings) insert.run(f.id, scanId, f.ruleId, f.severity, f.fileName, f.line, f.evidence, f.message, f.guidance,f.fingerprint ?? null);
        db.prepare("UPDATE scans SET state='completed',outcome=?,filesChecked=1,findingsCount=?,finishedAt=?,durationMs=? WHERE id=?")
          .run(findings.length ? 'findings' : 'no_match', findings.length, now(), elapsed(), scanId);
      });
    } catch (error) {
      const timedOut = error instanceof ScanFailure && error.timedOut;
      const message = error instanceof ScanFailure ? error.message : 'The service could not publish the scan report.';
      db.prepare('UPDATE scans SET state=?,failure=?,finishedAt=?,durationMs=? WHERE id=?').run(timedOut ? 'timed_out' : 'failed', message, now(),elapsed(),scanId);
    }
  }

  function startScan(workspaceId: string, actorId: string, data:Record<string,unknown>, scanKey:string,
    imported?:{repositoryId:string|null;language:Language;source:string;context:ScanContext}) {
    let language = data.language as Language|null;
    let context:ScanContext|null=null;
    let parentScanId:string|null=null;
    let privateUserId:string|null=null;
    let source = data.source;
    let profile: Scan['profile'] = 'uploaded';
    let fileName = language ? 'source.' + languages[language] : 'source';
    let repositoryId: string | null = typeof data.repositoryId === 'string' ? data.repositoryId : null;
    if(imported) {
      ({context,source,language,repositoryId}=imported);
      fileName=context.path;profile=context.origin==='github-branch'?'github-branch':context.origin==='pre-push'?'pre-push':'github-pr';
      if(context.origin==='pre-push')privateUserId=actorId;
    } else if (data.pullId !== undefined) {
      const input=sampleInput(data.pullId,data.path);
      check(input,400,'Select a curated pull request and one of its changed files.');
      ({source,language,context}=input);
      profile='sample-pr';fileName=context.path;repositoryId=null;
    } else if (data.fixture === 'flagged' || data.fixture === 'safe') {
      source = fixtures[data.fixture]; language = 'python'; profile = 'fixture'; fileName = data.fixture + '.py';
    } else if (typeof data.copyId === 'string') {
      const copy = db.prepare('SELECT c.source,s.language,s.fileName,s.repositoryId,s.privateUserId,c.scanId FROM working_copies c JOIN scans s ON s.id=c.scanId WHERE c.id=? AND c.userId=? AND s.workspaceId=?')
        .get(data.copyId, actorId, workspaceId) as {source: string; language: Language; fileName: string; repositoryId: string | null;privateUserId:string|null;scanId:string} | undefined;
      check(copy, 404, 'Working copy not found.');
      ({ source, language, fileName, repositoryId, privateUserId } = copy);
      profile = 'working-copy';
      parentScanId=copy.scanId;
    }
    check((context && language===null) || (typeof language==='string' && Object.hasOwn(languages,language)),400,'Select a supported source language.');
    check(validSource(source), 400, 'Provide supported source within 32 KiB and 800 lines.');
    if (repositoryId) check(db.prepare('SELECT id FROM repositories WHERE workspaceId=? AND id=?').get(workspaceId, repositoryId), 404, 'Repository not found.');
    const sha = digest(source);
    const requestHash = digest(JSON.stringify(context || parentScanId ? [language,fileName,profile,repositoryId,sha,context,parentScanId] : [language,fileName,profile,repositoryId,sha]));
    const previous = db.prepare('SELECT id,requestHash FROM scans WHERE workspaceId=? AND actorId=? AND scanKey=?').get(workspaceId, actorId, scanKey);
    if (previous) {
      check(previous.requestHash === requestHash, 409, 'This scan key already identifies another input.');
      return scanRow(workspaceId, String(previous.id));
    }
    check(engineReady, 503, 'Pinned Semgrep is not available. Check the server configuration.');
    check(active.size < 2, 429, 'Both scan slots are in use. Try again shortly.');
    rates('scan:' + actorId, 18, 60_000);
    const scanId = id();
    db.prepare([
      'INSERT INTO scans (id,workspaceId,repositoryId,actorId,scanKey,requestHash,language,fileName,sha256,profile,state,outcome,',
      'filesChecked,findingsCount,rulesDigest,engineVersion,startedAt,finishedAt,failure,source,context,parentScanId,privateUserId)',
      "VALUES (?,?,?,?,?,?,?,?,?,?,'scanning',NULL,0,0,?,?,?,NULL,NULL,?,?,?,?)",
    ].join(' ')).run(scanId, workspaceId, repositoryId, actorId, scanKey, requestHash, language ?? 'unsupported', fileName, sha, profile,
      fixtures.rulesDigest, SEMGREP_VERSION, now(), redact(source),context ? JSON.stringify(context) : null,parentScanId,privateUserId);
    const job = finishScan(scanId, language, source, fileName, context);
    active.add(job);
    void job.catch(() => console.error('Scan publication did not complete.'))
      .finally(() => active.delete(job));
    return scanRow(workspaceId, scanId);
  }

  return {startScan, drain: () => Promise.allSettled(active)};
}
