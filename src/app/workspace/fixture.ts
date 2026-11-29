import { useMemo } from 'react';
import { activeWorkspace, savePreference, useDemo } from '../demo/state';
import { useAuth } from '../demo/auth';
import { PULL_REQUESTS, REPOSITORIES, findPullRequest, type FileDiff } from '../../data/fixtures';
import { RULES, SEVERITY_ORDER, getRule, type Severity } from '../../data/rules';
import { isScannable, redact, type Finding } from '../../lib/scanner';
import { allScans, prOf, recordScan, resultFor, reviewOf, setReview, useStore, type ScanRecord } from '../../lib/store';

export type DisplayRange = Readonly<{ start: number; end: number }>;
export interface DisplayLine {
  id: string;
  kind: 'add' | 'del' | 'ctx';
  oldNo: number | null;
  newNo: number | null;
  displayText: string;
  occurrences: readonly { id: string; title: string; ranges: readonly DisplayRange[] }[];
}

const redactionRule = RULES.find(rule => rule.redactMatch);

export function projectDiff(file: FileDiff, findings: readonly Finding[]) {
  const byLine = new Map<number, Finding[]>();
  for (const finding of findings) {
    if (finding.filePath !== file.path) continue;
    const entries = byLine.get(finding.line) ?? [];
    entries.push(finding);
    byLine.set(finding.line, entries);
  }

  return file.hunks.map((hunk, hunkIndex) => ({
    header: hunk.header,
    lines: hunk.lines.map((line, lineIndex): DisplayLine => {
      // Mask configured secrets in every displayed line, including unchanged and removed context.
      const secret = redactionRule?.test(line.text);
      const masked = secret ? redact(line.text.slice(secret.start, secret.end)) : '';
      const displayText = secret ? line.text.slice(0, secret.start) + masked + line.text.slice(secret.end) : line.text;
      const shift = secret ? masked.length - (secret.end - secret.start) : 0;
      const matches = line.kind === 'add' && line.newNo !== null ? byLine.get(line.newNo) ?? [] : [];
      const occurrences = matches.map((finding) => {
        let range: DisplayRange | undefined;
        if (finding.evidence === displayText) range = finding.evidenceRange;
        else if (secret && finding.range.start >= secret.end) {
          range = { start: finding.range.start + shift, end: finding.range.end + shift };
        } else if (secret && finding.range.end <= secret.start) range = finding.range;
        return { id: finding.fingerprint, title: getRule(finding.ruleId).name, ranges: range ? [range] : [] };
      });
      return {
        id: `h${hunkIndex}-l${lineIndex}`, kind: line.kind, oldNo: line.oldNo, newNo: line.newNo,
        displayText, occurrences,
      };
    }),
  }));
}

export type DisplayHunk = ReturnType<typeof projectDiff>[number];

export const repoHref = (repo: string) => `/app/repositories/${encodeURIComponent(repo)}`;
export const pullHref = (repo: string, number: number) => `${repoHref(repo)}/pulls/${number}`;
export const scanHref = (id: string) => `/app/scans/${id}`;
export const findingHref = (scanId: string, fingerprint: string) => `${scanHref(scanId)}/findings/${fingerprint}`;

function summarize(scan: ScanRecord, state: ReturnType<typeof useStore>, actorFor?: (fp: string, index: number)=>string|undefined) {
  const pr = prOf(scan);
  const { outcome, filesScanned, linesScanned, rulesetVersion } = resultFor(pr);
  const { title, number, repo, branch, base, author, summary } = pr;
  const reviewFor=(fingerprint:string)=>{
    const review=reviewOf(state,fingerprint);
    if (!actorFor) return review;
    return {...review, history:review.history.map((event,index)=>{
      const actor=actorFor(fingerprint,index);
      return actor ? {...event,actor} : event;
    })};
  };
  const findings = outcome.kind === 'findings' ? outcome.findings.map((f) => ({
    fingerprint: f.fingerprint, severity: f.severity, path: f.filePath, line: f.line,
    rule: getRule(f.ruleId), review: reviewFor(f.fingerprint), scanId: scan.id, repo, prNumber: number,
  })) : [];
  const checked = outcome.kind !== 'failed';
  const files = pr.files.map(file => ({
    path: file.path, status: file.status, additions: file.additions, deletions: file.deletions,
    eligible: isScannable(file), checked,
    findings: findings.filter(finding => finding.path === file.path).length,
  }));
  return {
    scan, pr: { title, number, repo, branch, base, author, summary }, findings, files,
    coverage: { filesScanned, linesScanned, rulesetVersion, filesChanged: pr.files.length },
    outcome: outcome.kind === 'failed' ? { kind: outcome.kind, reason: outcome.reason } : { kind: outcome.kind },
  };
}

export type FixtureReport = ReturnType<typeof summarize>;
export type FixtureFinding = FixtureReport['findings'][number];

export type SeverityCounts = Record<Severity, number>;

export function countBySeverity(findings: readonly { severity: Severity }[]): SeverityCounts {
  const counts = Object.fromEntries(SEVERITY_ORDER.map(severity => [severity, 0])) as SeverityCounts;
  for (const { severity } of findings) counts[severity]++;
  return counts;
}

export type RepositoryOutcome = FixtureReport['outcome']['kind'] | 'unscanned';

/**
 * Latest run per pull request, newest first. Repository findings are the sum of those latest runs,
 * so a repeat scan replaces, rather than adds to, the earlier result for the same pull request.
 */
function latestRuns(reports: readonly FixtureReport[], repo: string) {
  const seen = new Set<number>();
  return reports.filter(report => report.pr.repo === repo && !seen.has(report.pr.number) && seen.add(report.pr.number));
}

function fixtureWorkspace(state: ReturnType<typeof useStore>, names?: readonly string[], attribution?: { name:string; values:Record<string,boolean|string> }) {
  const available = (name: string) => !names || names.includes(name);
  const key=(fingerprint:string,index:number)=>`review-actor:${fingerprint}:${index}`;
  const actorFor=attribution ? (fp:string,index:number)=>{
    const actor=attribution.values[key(fp,index)];
    return typeof actor==='string'?actor:undefined;
  } : undefined;
  const reports = allScans(state).filter(scan=>available(scan.repo)).map(scan => summarize(scan, state, actorFor));
  const repositories = REPOSITORIES.filter(repo=>available(repo.name)).map(repo => {
    const latest = latestRuns(reports, repo.name);
    const outcome: RepositoryOutcome = latest[0]?.outcome.kind ?? 'unscanned';
    return {
      ...repo,
      pulls: PULL_REQUESTS.filter(pr => pr.repo === repo.name).map(({ title, number, branch, base, author, summary, files }) => ({
        title, number, branch, base, author, summary,
        files: files.map(({ path, status, additions, deletions }) => ({ path, status, additions, deletions })),
        latest: latest.find(report => report.pr.number === number),
      })),
      latest: latest[0],
      outcome,
      severity: countBySeverity(latest.flatMap(report => report.findings)),
    };
  });
  const findings = reports.flatMap(report => report.findings);
  const startScan = (repo: string, number: number) => {
    const pr = available(repo) ? findPullRequest(repo, number) : undefined;
    return pr ? recordScan(pr) : undefined;
  };
  const getFinding = (scanId: string, fingerprint: string) => {
    const report = reports.find(({ scan }) => scan.id === scanId);
    const finding = report?.findings.find(entry => entry.fingerprint === fingerprint);
    if (!report || !finding) return undefined;
    const pr = prOf(report.scan);
    const result = resultFor(pr);
    const file = pr.files.find(item => item.path === finding.path);
    if (!file || result.outcome.kind !== 'findings') return undefined;
    const hunks = projectDiff(file, result.outcome.findings);
    const selected = hunks.flatMap(hunk => hunk.lines).find(line => line.occurrences.some(entry => entry.id === fingerprint));
    if (!selected) return undefined;
    return { report, finding, file: { path: file.path, additions: file.additions, deletions: file.deletions }, hunks, selected };
  };

  /** Changed files for a sample PR. Display text is always redacted; finding anchors appear only once the PR has a run. */
  const getPull = (repo: string, number: number) => {
    const pr = available(repo) ? findPullRequest(repo, number) : undefined;
    if (!pr) return undefined;
    const latest = reports.find(report => report.pr.repo === repo && report.pr.number === number);
    const result = resultFor(pr);
    const anchors = latest && result.outcome.kind === 'findings' ? result.outcome.findings : [];
    const runs = reports.filter(report => report.pr.repo === repo && report.pr.number === number);
    return {
      pr: { title: pr.title, number: pr.number, repo: pr.repo, branch: pr.branch, base: pr.base, author: pr.author, summary: pr.summary },
      latest, runs,
      files: pr.files.map(file => ({
        path: file.path, status: file.status, additions: file.additions, deletions: file.deletions, eligible: isScannable(file),
        hunks: projectDiff(file, anchors),
      })),
    };
  };

  const saveReview: typeof setReview = attribution ? (fingerprint,status,reason)=>{
    const index=reviewOf(state,fingerprint).history.length;
    const saved=setReview(fingerprint,status,reason);
    savePreference(key(fingerprint,index),attribution.name);
    return saved;
  } : setReview;
  return { source: 'fixture' as const, repositories, reports, findings, startScan, getFinding, getPull, saveReview, storage: state.storage };
}

export type FixtureRepository = ReturnType<typeof fixtureWorkspace>['repositories'][number];

/** Exposed for tests: the adapter over an explicit store snapshot. */
export const fixtureWorkspaceFor = fixtureWorkspace;

/** The local store publishes a synchronous snapshot. Route views never fetch or run the scanner directly. */
export function useFixtureWorkspace() {
  const state = useStore();
  const demo=useDemo();
  const {sample}=useAuth();
  const names=activeWorkspace(demo).repos;
  const showIdentity=sample || demo.signedIn;
  return useMemo(() => fixtureWorkspace(state, names, showIdentity?{name:demo.profile.name,values:demo.prefs}:undefined),
    [state,names,demo.profile.name,demo.prefs,showIdentity]);
}

export type FixturePull = NonNullable<ReturnType<ReturnType<typeof fixtureWorkspace>['getPull']>>;
