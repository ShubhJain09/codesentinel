import { describe, expect, it } from 'vitest';
import { findPullRequest } from '../../data/fixtures';
import { scanPullRequest } from '../../lib/scanner';
import { countBySeverity, fixtureWorkspaceFor, projectDiff } from './fixture';

const pr = findPullRequest('demo-auth-service', 12)!;
const outcome = scanPullRequest(pr).outcome;
if (outcome.kind !== 'findings') throw new Error('Expected fixture findings');
const findings = outcome.findings;

describe('workspace display projection', () => {
  it('uses the scanner’s exact redacted evidence and range for the selected line', () => {
    const secret = findings.find(finding => finding.ruleId === 'CS-001')!;
    const file = pr.files.find(item => item.path === secret.filePath)!;
    const source = file.hunks.flatMap(hunk => hunk.lines).find(line => line.newNo === secret.line)!;
    const displayed = projectDiff(file, findings).flatMap(hunk => hunk.lines).find(line => line.newNo === secret.line)!;
    expect(displayed.displayText).toBe(secret.evidence);
    expect(displayed.displayText).not.toContain(source.text.slice(secret.range.start, secret.range.end));
    expect(displayed.occurrences[0]?.ranges).toEqual([secret.evidenceRange]);
  });

  it('masks known secret patterns in shown context and deleted lines independently of scan outcome', () => {
    const secret = findings.find(finding => finding.ruleId === 'CS-001')!;
    const file = pr.files.find(item => item.path === secret.filePath)!;
    const source = file.hunks.flatMap(hunk => hunk.lines).find(line => line.newNo === secret.line)!;
    const hunks = [{ header: '@@ -1,2 +1 @@', lines: [
      { ...source, kind: 'ctx' as const, oldNo: 1, newNo: 1 },
      { ...source, kind: 'del' as const, oldNo: 2, newNo: null },
    ] }];
    const lines = projectDiff({ ...file, hunks }, []).flatMap(hunk => hunk.lines);
    expect(lines.map(line => line.displayText)).toEqual([secret.evidence, secret.evidence]);
    expect(lines.every(line => line.occurrences.length === 0)).toBe(true);
  });

  it('keeps occurrences separately addressable when their projected line is shared', () => {
    const finding = findings.find(item => item.ruleId === 'CS-003')!;
    const file = pr.files.find(item => item.path === finding.filePath)!;
    const lines = projectDiff(file, [finding, { ...finding, fingerprint: 'fixture-sibling' }]).flatMap(hunk => hunk.lines);
    expect(lines.find(line => line.newNo === finding.line)?.occurrences.map(item => item.id))
      .toEqual([finding.fingerprint, 'fixture-sibling']);
  });
});

describe('workspace summaries', () => {
  const empty = { reviews: {}, scans: [], storage: 'ok' as const };
  const byName = (workspace: ReturnType<typeof fixtureWorkspaceFor>) =>
    Object.fromEntries(workspace.repositories.map(repository => [repository.name, repository]));

  it('derives each repository outcome and severity mix from its latest sample run', () => {
    const repositories = byName(fixtureWorkspaceFor(empty));
    expect(repositories['demo-auth-service']?.outcome).toBe('findings');
    expect(repositories['demo-auth-service']?.latest?.scan.id).toBe('scan-0003');
    expect(repositories['demo-auth-service']?.severity).toEqual({ critical: 1, high: 2, medium: 1, low: 1, info: 0 });
    expect(repositories['billing-api']?.outcome).toBe('clean');
    expect(repositories['docs-site']?.outcome).toBe('failed');
    expect(Object.values(repositories['docs-site']!.severity).every(count => count === 0)).toBe(true);
  });

  it('replaces rather than adds to a pull request result when it is scanned again', () => {
    const repeat = { id: 'scan-0004', repo: 'demo-auth-service', pr: 12, startedAt: '2026-11-01T08:00:00Z', origin: 'local' as const };
    const workspace = fixtureWorkspaceFor({ ...empty, scans: [repeat] });
    const repository = byName(workspace)['demo-auth-service']!;
    expect(repository.latest?.scan.id).toBe('scan-0004');
    expect(repository.pulls[0]?.latest?.scan.id).toBe('scan-0004');
    expect(repository.severity.high).toBe(2);
    expect(workspace.findings).toHaveLength(10);
  });

  it('counts severities without inventing categories', () => {
    expect(countBySeverity([{ severity: 'high' }, { severity: 'high' }, { severity: 'low' }]))
      .toEqual({ critical: 0, high: 2, medium: 0, low: 1, info: 0 });
  });
});

describe('pull request and coverage projections', () => {
  const empty = { reviews: {}, scans: [], storage: 'ok' as const };

  it('redacts every changed file and anchors findings only for a scanned pull request', () => {
    const workspace = fixtureWorkspaceFor(empty);
    const pull = workspace.getPull('demo-auth-service', 12)!;
    const text = pull.files.flatMap(file => file.hunks.flatMap(hunk => hunk.lines.map(line => line.displayText))).join('\n');
    expect(text).not.toContain('7d1e5c90a4b84f2e9c3a');
    expect(pull.latest?.scan.id).toBe('scan-0003');
    expect(pull.files.flatMap(file => file.hunks.flatMap(hunk => hunk.lines)).filter(line => line.occurrences.length)).toHaveLength(5);
    expect(workspace.getPull('demo-auth-service', 99)).toBeUndefined();
  });

  it('reports per-file eligibility and marks nothing checked when a run fails', () => {
    const reports = fixtureWorkspaceFor(empty).reports;
    const failed = reports.find(report => report.scan.id === 'scan-0001')!;
    expect(failed.files.find(file => file.path === 'assets/architecture.bin')?.eligible).toBe(false);
    expect(failed.files.every(file => !file.checked)).toBe(true);
    const complete = reports.find(report => report.scan.id === 'scan-0003')!;
    expect(complete.files.every(file => file.checked && file.eligible)).toBe(true);
    expect(complete.files.reduce((sum, file) => sum + file.findings, 0)).toBe(5);
  });
});
