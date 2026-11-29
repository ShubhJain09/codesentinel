import type { PullRequest } from '../../../src/data/fixtures';
import { getRule } from '../../../src/data/rules';
import { scanPullRequest } from '../../../src/lib/scanner';

export function inspectionSample(pullRequest: PullRequest) {
  const { outcome } = scanPullRequest(pullRequest);
  if (outcome.kind !== 'findings') return null;

  const finding = outcome.findings.find((candidate) => candidate.ruleId === 'CS-003');
  if (!finding) return null;
  const file = pullRequest.files.find(({ path }) => path === finding.filePath);
  const hunk = file?.hunks.find(({ lines }) => lines.some(({ newNo }) => newNo === finding.line));
  if (!hunk) return null;

  const lines = hunk.lines.filter((line) => line.newNo !== null);
  const matchIndex = lines.findIndex(({ newNo }) => newNo === finding.line);
  const excerpt = lines.slice(Math.max(0, matchIndex - 2), matchIndex + 2).map((line) => {
    const redacted = outcome.findings.find((candidate) =>
      candidate.filePath === finding.filePath &&
      candidate.line === line.newNo &&
      getRule(candidate.ruleId).redactMatch
    );
    return { ...line, text: redacted?.evidence ?? line.text };
  });

  return { finding, rule: getRule(finding.ruleId), excerpt };
}
