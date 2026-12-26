import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { digest, id } from './db.ts';
import { ruleCatalog } from '../shared/rules.ts';
import type { Finding, Language } from '../shared/types.ts';

const run = promisify(execFile);
const rules = new URL('./rules/academic.yml', import.meta.url);
export const SEMGREP_VERSION = '1.188.0';
export const languages: Record<Language, string> = { python: 'py', javascript: 'js', typescript: 'ts' };
export const MAX_SOURCE_BYTES = 32 * 1024;
export const MAX_LINES = 800;

const assignedCredential = /(["']?\b[\w-]*(?:secret|token|password|passwd|api[_-]?key|access[_-]?key|authorization)[\w-]*["']?\s*[:=]\s*)(["'\x60])(?:\\[^\r\n]|(?!\2)[^\r\n])*\2/gi;
const tokenLike = /\b(?:gh[pousr]_[A-Za-z0-9_]{15,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|sk_(?:live|test)_[A-Za-z0-9]{8,}|sk-(?:proj-)?[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g;

export function redact(text: string) {
  return text.replace(assignedCredential, (_match, prefix: string, quote: string) => prefix + quote + '[REDACTED]' + quote)
    .replace(tokenLike, '[REDACTED]').replace(/\bBearer\s+[A-Za-z0-9._~+/-]{10,}/gi, 'Bearer [REDACTED]')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, block =>
      block.split('\n').map(() => '# [REDACTED]').join('\n'));
}

export function validSource(source: unknown): source is string {
  return typeof source === 'string' && !!source.trim() && Buffer.byteLength(source) <= MAX_SOURCE_BYTES
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(source) && source.split('\n').length <= MAX_LINES;
}

type SemgrepResult = {check_id?: unknown; path?: unknown; start?: {line?: unknown}; end?: {line?: unknown}};
export class ScanFailure extends Error {
  readonly timedOut: boolean;
  constructor(message: string, timedOut = false) { super(message); this.timedOut = timedOut; }
}

async function execute(directory: string, command: string, args: string[], timeout: number) {
  return run(command, args, {
    cwd: directory, timeout, maxBuffer: 2 * 1024 * 1024, killSignal: 'SIGKILL',
    env: {
      HOME: directory,
      XDG_CONFIG_HOME: directory,
      TMPDIR: directory,
      PATH: [process.env.PATH || '/usr/bin:/bin'].join(delimiter),
      LANG: 'en_US.UTF-8',
      SEMGREP_SEND_METRICS: 'off',
      SEMGREP_ENABLE_VERSION_CHECK: '0',
    },
  });
}

export async function readFixtures() {
  const [flagged, safe, ruleContent] = await Promise.all([
    readFile(new URL('./fixtures/flagged.py', import.meta.url), 'utf8'),
    readFile(new URL('./fixtures/safe.py', import.meta.url), 'utf8'),
    readFile(rules, 'utf8'),
  ]);
  return { flagged, safe, rulesDigest: 'sha256:' + digest(ruleContent) };
}

export async function probeScanner(command: string) {
  const directory = await mkdtemp(join(tmpdir(), 'codesentinel-engine-'));
  try {
    const version = (await execute(directory, command, ['--version'], 5000)).stdout.trim();
    return version === SEMGREP_VERSION;
  } catch { return false; }
  finally { await rm(directory, { recursive: true, force: true }); }
}

// Run pinned Semgrep rules on a temporary file and turn valid matches into redacted findings.
export async function runScanner(command: string, language: Language, source: string, fileName: string, addedLines?: readonly number[]) {
  if (!validSource(source)) throw new ScanFailure('Source exceeds the supported input profile.');
  const directory = await mkdtemp(join(tmpdir(), 'codesentinel-scan-'));
  const target = 'source.' + languages[language];
  try {
    await writeFile(join(directory, target), source, { mode: 0o600 });
    const { stdout } = await execute(directory, command, [
      'scan', '--json', '--quiet', '--strict', '--config', fileURLToPath(rules),
      '--no-rewrite-rule-ids', '--disable-version-check', '--metrics=off', '--no-git-ignore',
      '--jobs', '1', '--timeout', '5', '--max-target-bytes', String(MAX_SOURCE_BYTES), target,
    ], 15_000);
    const report = JSON.parse(stdout) as {results?: SemgrepResult[]; errors?: unknown[]; paths?: {scanned?: string[]}};
    if (!Array.isArray(report.errors) || report.errors.length || !Array.isArray(report.results)
        || report.results.length > 250 || !report.paths?.scanned?.some(path => path === target || path === './' + target)) {
      throw new ScanFailure('Semgrep could not check the complete supported file. Check the syntax and input scope.');
    }
    const lines = redact(source).split('\n');
    const selected = addedLines ? new Set(addedLines) : null;
    const findings: Finding[] = [];
    for (const match of report.results) {
      const first = match.start?.line;
      const last = match.end?.line;
      const ruleId = match.check_id;
      const rule = typeof ruleId === 'string' && Object.hasOwn(ruleCatalog,ruleId) ? ruleCatalog[ruleId] : undefined;
      if (!rule || typeof ruleId !== 'string' || typeof first !== 'number' || typeof last !== 'number'
          || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first || last > lines.length
          || ![target, './' + target].includes(String(match.path))) {
        throw new ScanFailure('Semgrep returned evidence outside the supported file or rule catalog.');
      }
      let line = first;
      while (selected && line <= last && !selected.has(line)) line++;
      if (line > last) continue;
      const rawAnchor = lines[line - 1]!;
      const evidence = ruleId === 'CS-001' ? '[Credential-like assignment redacted]' : rawAnchor.slice(0, 320);
      findings.push({
        id:id(), ruleId, severity:rule.severity, fileName, line, evidence, message:rule.impact,
        guidance:rule.guidance, status:'open', reviewVersion:0,
        fingerprint:digest(JSON.stringify([ruleId,fileName,rawAnchor.trim().replace(/\s+/g,' ')])),
      });
    }
    return findings.sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  } catch (error) {
    if (error instanceof ScanFailure) throw error;
    const processError = error as { killed?: boolean; code?: string };
    if (processError.killed) throw new ScanFailure('Semgrep exceeded the scan runtime limit.', true);
    if (processError.code === 'ENOENT') throw new ScanFailure('Semgrep is unavailable on this service.');
    throw new ScanFailure('Semgrep could not complete this scan. Check source syntax or scanner availability.');
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}
