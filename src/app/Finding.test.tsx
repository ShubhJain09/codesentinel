import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RULES } from '../data/rules';
import { Finding } from './Finding';

const rule = RULES[0] as (typeof RULES)[number];
const flagged = { id: 'fp-1', title: 'Hardcoded secret', ranges: [{ start: 0, end: 4 }] };
const diffLines = [
  { id: 'h0-l0', kind: 'ctx', oldNo: 1, newNo: 1, displayText: 'const a = 1;', occurrences: [] },
  { id: 'h0-l1', kind: 'del', oldNo: 2, newNo: null, displayText: 'const b = 0;', occurrences: [] },
  { id: 'h0-l2', kind: 'add', oldNo: null, newNo: 2, displayText: 'const b = 2;', occurrences: [flagged] },
];

const finding = {
  fingerprint: 'fp-1', scanId: 'scan-1', ruleId: rule.id, path: 'src/a.ts', line: 2, repo: 'alpha',
  severity: 'high', evidence: 'const b = 2;', evidenceRange: { start: 0, end: 4 }, filePath: 'src/a.ts',
  rule,
  review: { status: 'open', history: [] },
};

const entry = {
  finding,
  selected: diffLines[2],
  hunks: [{ header: '@@ -1,2 +1,2 @@', lines: diffLines }],
  file: { path: 'src/a.ts', additions: 1, deletions: 1 },
  report: {
    scan: { id: 'scan-1', startedAt: '2026-01-01T00:00:00.000Z' }, pr: { repo: 'alpha', branch: 'main', number: 1 }, coverage: [], findings: [finding],
    outcome: { kind: 'findings' },
  },
};

const workspace = {
  findings: [finding],
  getFinding: (scanId: string, fp: string) => (scanId === 'scan-1' && fp === 'fp-1' ? entry : undefined),
  saveReview: vi.fn(),
};

vi.mock('./workspace/fixture', async importOriginal => ({
  ...(await importOriginal<typeof import('./workspace/fixture')>()),
  useFixtureWorkspace: () => workspace,
}));

describe('finding diff screen reader labels', () => {
  it('names the change kind and both line numbers for each diff row', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/app/scans/scan-1/findings/fp-1?tab=diff']}>
        <Routes><Route path="/app/scans/:scanId/findings/:fp" element={<Finding />} /></Routes>
      </MemoryRouter>,
    );
    expect(markup).toContain('Context line, old line 1, new line 1');
    expect(markup).toContain('Removed line, old line 2');
    expect(markup).toContain('Added line, new line 2');
  });
});
