import { ArrowUpRight, CaretDown } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { SeverityGlyph } from '../components/brand';
import { CodeText, Diff } from '../components/code';
import { getRule, SEVERITY_LABEL } from '../data/rules';
import type { Finding } from '../lib/scanner';
import { SAMPLE_PR, useReducedMotion } from '../lib/store';
import { finding, reportHref } from './investigation/story';

function SampleFinding({ item }: { item: Finding }) {
  const rule = getRule(item.ruleId);

  return (
    <article className="sample-finding">
      <header className="sample-finding__heading">
        <h3>{rule.name}</h3>
        <span className={`sample-finding__severity flag--${item.severity}`}>
          <SeverityGlyph severity={item.severity} /> {SEVERITY_LABEL[item.severity]}
        </span>
      </header>
      <p>{rule.impact}</p>
      <div className="sample-finding__actions">
        <details className="sample-finding__fix">
          <summary>Show how to fix it <CaretDown size={14} aria-hidden="true" /></summary>
          <div className="sample-finding__explanation">
            <p>{rule.remediation}</p>
            <dl>
              <div>
                <dt>Flagged example</dt>
                <dd><code translate="no"><CodeText text={rule.safer.before} mark={null} /></code></dd>
              </div>
              <div>
                <dt>Suggested fix</dt>
                <dd><code translate="no"><CodeText text={rule.safer.after} mark={null} /></code></dd>
              </div>
            </dl>
          </div>
        </details>
        <Link to={`${reportHref}/findings/${item.fingerprint}`}>Open the full finding <ArrowUpRight size={14} aria-hidden="true" /></Link>
      </div>
    </article>
  );
}

export function ReviewSample({ findings }: { findings: readonly Finding[] }) {
  const [active, setActive] = useState(finding?.filePath ?? SAMPLE_PR.files[0]?.path);
  const [fullDiff, setFullDiff] = useState(false);
  const reduced = useReducedMotion();
  const file = SAMPLE_PR.files.find(({ path }) => path === active);
  const matches = findings.filter(({ filePath }) => filePath === active);
  const showingExcerpt = matches.length > 0 && !fullDiff;
  const code = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const viewport = code.current;
    if (!viewport) return;
    const target = fullDiff ? findings.find(({ filePath }) => filePath === active) : undefined;
    const row = target ? viewport.querySelector<HTMLElement>(`[data-line="${target.line}"]`) : null;
    viewport.scrollTo({ top: row ? Math.max(0, row.offsetTop - 70) : 0, behavior: reduced ? 'auto' : 'smooth' });
  }, [active, findings, fullDiff, reduced]);

  const selectFile = (path: string) => {
    setActive(path);
    setFullDiff(false);
  };

  if (!file) return null;
  return (
    <div className="sample-desk">
      <div className="sample-desk__body">
        <div className="sample-desk__editor">
          <header className="sample-desk__filehead">
            <div className="sample-desk__picker">
              <label htmlFor="sample-file" className="visually-hidden">Changed file</label>
              <select id="sample-file" name="sample-file" translate="no" value={file.path} onChange={(event) => selectFile(event.currentTarget.value)}>
                {SAMPLE_PR.files.map(({ path }) => <option key={path} value={path}>{path}</option>)}
              </select>
              <CaretDown size={14} aria-hidden="true" />
            </div>
            {matches.length > 0 && (
              <button type="button" aria-expanded={fullDiff} aria-controls="sample-diff" onClick={() => setFullDiff((value) => !value)}>
                {fullDiff ? 'Show excerpt' : 'View full diff'}
              </button>
            )}
          </header>
          <div className="sample-desk__diff" id="sample-diff" ref={code} role="region" aria-label="Sample pull request diff" tabIndex={0}>
            <Diff
              key={file.path}
              file={file}
              findings={matches}
              allFindings={matches}
              around={showingExcerpt ? 1 : 0}
              sweep={!reduced}
            />
          </div>
        </div>
        <div className="sample-desk__readout">
          {matches.map((item) => <SampleFinding item={item} key={item.fingerprint} />)}
          {!matches.length && <p className="sample-desk__clean">No configured rule matched the lines added to this file.</p>}
        </div>
      </div>
    </div>
  );
}
