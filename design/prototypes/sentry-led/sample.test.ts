import { describe, expect, it } from 'vitest';
import { PULL_REQUESTS } from '../../../src/data/fixtures';
import { scanPullRequest } from '../../../src/lib/scanner';
import { inspectionSample } from './sample';

describe('homepage inspection sample', () => {
  const pullRequest = PULL_REQUESTS[0]!;

  it('links the rendered excerpt to its actual scanner finding', () => {
    const sample = inspectionSample(pullRequest)!;
    const { outcome } = scanPullRequest(pullRequest);
    expect(outcome.kind === 'findings' && outcome.findings).toContainEqual(sample.finding);
    expect(sample.excerpt.find(({ newNo }) => newNo === sample.finding.line)?.text).toBe(sample.finding.evidence);
    expect(sample.rule.id).toBe(sample.finding.ruleId);
  });

  it('omits the illustration when the selected rule yields no finding', () => {
    expect(inspectionSample(PULL_REQUESTS[1]!)).toBeNull();
    expect(inspectionSample(PULL_REQUESTS[2]!)).toBeNull();
  });

  it('uses the scanner’s redacted evidence for a neighboring secret match', () => {
    const file = pullRequest.files.find(({ path }) => path === 'src/client/profile.js')!;
    const hunk = file.hunks[0]!;
    const lines = hunk.lines.map((line) => line.newNo === 6
      ? { ...line, kind: 'add' as const, text: '  const apiKey = "fixture_only_example";' }
      : line
    );
    const sample = inspectionSample({ ...pullRequest, files: [{ ...file, hunks: [{ ...hunk, lines }] }] })!;
    expect(sample.excerpt.find(({ newNo }) => newNo === 6)?.text).toContain('••••••');
    expect(sample.excerpt.find(({ newNo }) => newNo === 6)?.text).not.toContain('fixture_only_example');
  });
});
