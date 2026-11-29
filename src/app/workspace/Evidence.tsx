import { ArrowRight, CaretDown, CaretRight, Check, Copy, FileCode, TextAlignLeft } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Fragment, useState } from 'react';
import { tokenize } from '../../lib/highlight';
import type { DisplayHunk, DisplayLine, DisplayRange } from './fixture';

export function Syntax({ text, ranges = [] }: { text: string; ranges?: readonly DisplayRange[] }) {
  const tokens = tokenize(text);
  // Always preserve the full sanitized string, even if the lightweight tokenizer skips a character.
  const segments = tokens.map(t => t.text).join('') === text ? tokens : [{ kind: 'plain', text }];
  let offset = 0;
  return segments.map(({ kind, text: value }, index) => {
    const start = offset;
    const end = start + value.length;
    offset = end;
    const cuts = new Set([start, end]);
    for (const range of ranges) {
      if (range.start > start && range.start < end) cuts.add(range.start);
      if (range.end > start && range.end < end) cuts.add(range.end);
    }
    const positions = [...cuts].sort((a, b) => a - b);
    return <span className={`ws-token-${kind}`} key={index}>{positions.slice(0, -1).map((from, piece) => {
      const to = positions[piece + 1]!;
      const part = value.slice(from - start, to - start);
      return ranges.some(range => from >= range.start && to <= range.end)
        ? <mark key={from}>{part}</mark>
        : <Fragment key={from}>{part}</Fragment>;
    })}</span>;
  });
}

export function CopyButton({ text, label, iconOnly = false }: { text: string; label: string; iconOnly?: boolean }) {
  const [result, setResult] = useState<'copied' | 'blocked'>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('blocked');
    }
  };
  return <>
    <button type="button" className={iconOnly ? 'ws-icon-button ws-icon-button-small' : 'ws-button ws-button-quiet ws-button-small'}
      onClick={() => void copy()} aria-label={label} title={iconOnly ? label : undefined}>
      {result === 'copied' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {!iconOnly && (result === 'copied' ? 'Copied' : label)}
    </button>
    <span role="status" className="visually-hidden">
      {result === 'copied' ? 'Copied to clipboard.' : result === 'blocked' ? 'Clipboard unavailable. Select the displayed text to copy it.' : ''}
    </span>
  </>;
}

const anchor = (line: DisplayLine) => `evidence-${line.id}`;

export function EvidenceViewer({ path, hunks, selected, additions, deletions, onSelect, defaultExpanded = false, heading = 'Source evidence' }: {
  path: string;
  hunks: readonly DisplayHunk[];
  selected: string;
  additions?: number;
  deletions?: number;
  onSelect?: (id: string) => void;
  defaultExpanded?: boolean;
  heading?: string;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [wrap, setWrap] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches);
  const lines = hunks.flatMap(hunk => hunk.lines);
  const position = lines.findIndex(line => line.occurrences.some(entry => entry.id === selected));
  const active = lines[position];
  if (!active) return <section className="ws-empty"><h2>Evidence unavailable</h2><p>The selected line is unavailable in this snapshot.</p></section>;

  const start = Math.max(0, position - 3);
  const end = Math.min(lines.length, position + 4);
  const canExpand = start > 0 || end < lines.length;
  const visible = new Set((expanded ? lines : lines.slice(start, end)).map(line => line.id));
  const jump = () => {
    const row = document.getElementById(anchor(active));
    row?.scrollIntoView({ block: 'nearest' });
    row?.focus({ preventScroll: true });
  };

  return (
    <section className="ws-evidence" aria-label="Source evidence">
      <div className="ws-section-head ws-evidence-head">
        <h2>{heading}</h2>
        <button type="button" className="ws-text-button" onClick={jump}>Jump to line {active.newNo}</button>
      </div>
      <div className="ws-code-surface">
        <div className="ws-code-toolbar">
          <div className="ws-code-file">
            <span className="ws-mono ws-break">{path}</span>
            {additions !== undefined && deletions !== undefined && <span className="ws-code-stat ws-mono" aria-label={`${additions} added and ${deletions} deleted lines`}>
              <span className="ws-added">+{additions}</span> <span className="ws-deleted">−{deletions}</span>
            </span>}
          </div>
          <div className="ws-code-tools">
            <button type="button" className="ws-button ws-button-quiet ws-button-small" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
              <TextAlignLeft size={15} aria-hidden="true" /> Wrap lines
            </button>
            <CopyButton key={selected} text={active.displayText} label="Copy line" />
          </div>
        </div>
        {active.occurrences.length > 1 && onSelect && (
          <div className="ws-occurrences" role="group" aria-label="Findings on this line">
            {active.occurrences.map(entry => <button type="button" key={entry.id} className="ws-button ws-button-small"
              aria-pressed={selected === entry.id} onClick={() => onSelect(entry.id)}>{entry.title}</button>)}
          </div>
        )}
        <div className={`ws-code-scroll${wrap ? ' ws-code-wrap' : ''}`} role="region" tabIndex={0} aria-label={`Unified diff for ${path}`}>
          <div className="ws-diff" role="table" aria-label="Source changes">
            <div className="ws-code-row visually-hidden" role="row">
              <span role="columnheader">Old line</span><span role="columnheader">New line</span>
              <span role="columnheader">Change</span><span role="columnheader">Code</span>
            </div>
            {hunks.filter(hunk => hunk.lines.some(line => visible.has(line.id))).map(hunk => (
              <div role="rowgroup" key={hunk.lines[0]?.id}>
                <div className="ws-hunk" role="row"><span role="cell" aria-colspan={4}>{hunk.header}</span></div>
                {hunk.lines.filter(line => visible.has(line.id)).map(line => {
                  const selection = line.occurrences.find(entry => entry.id === selected);
                  return (
                    <div id={anchor(line)} role="row" tabIndex={selection ? -1 : undefined} key={line.id}
                      className={`ws-code-row ws-code-${line.kind}${selection ? ' ws-code-selected' : ''}`}>
                      <span role="cell" className="ws-line-number">{line.oldNo}</span>
                      <span role="cell" className="ws-line-number">{line.newNo}</span>
                      <span role="cell" className="ws-line-sign" aria-label={line.kind === 'add' ? 'Added' : line.kind === 'del' ? 'Removed' : 'Context'}>
                        {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}
                      </span>
                      <code role="cell"><Syntax text={line.displayText} ranges={selection?.ranges ?? []} /></code>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className="ws-code-footer">
          <span>{canExpand && !expanded ? 'Lines near the finding' : 'File changes'}</span>
          {canExpand && <button className="ws-text-button" type="button" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Show excerpt' : 'Show full diff'}
          </button>}
        </div>
      </div>
    </section>
  );
}

/**
 * The finding's primary evidence: a focused excerpt of the pinned diff around the flagged line.
 * Display, selection and copy all use the same sanitized projection as the full diff.
 */
export function SourceCard({ path, hunks, selected, additions, deletions, branch, note, action, context = 4 }: {
  path: string;
  hunks: readonly DisplayHunk[];
  selected: string;
  additions: number;
  deletions: number;
  branch: string;
  note: ReactNode;
  action?: ReactNode;
  context?: number;
}) {
  const [wrap, setWrap] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches);
  const lines = hunks.flatMap(hunk => hunk.lines);
  const position = lines.findIndex(line => line.occurrences.some(entry => entry.id === selected));
  const active = lines[position];
  if (!active) return <section className="ws-panel ws-empty-state"><h2>Evidence unavailable</h2><p>The selected line is unavailable in this snapshot.</p></section>;
  const shown = lines.slice(Math.max(0, position - context), Math.min(lines.length, position + context + 1));

  return (
    <section className="ws-code-card ws-source-card" aria-labelledby="source-card-title">
      <div className="ws-code-head">
        <h2 id="source-card-title" className="ws-code-path">
          <FileCode size={16} aria-hidden="true" />
          <span className="visually-hidden">Source evidence, </span><span className="ws-break">{path}</span>
        </h2>
        <div className="ws-code-tools">
          <span className="ws-code-meta"><span className="ws-branch">{branch}</span><DiffStat additions={additions} deletions={deletions} /></span>
          <button type="button" className="ws-icon-button ws-icon-button-small" aria-pressed={wrap} onClick={() => setWrap(!wrap)} aria-label="Wrap lines" data-tip="Wrap lines">
            <TextAlignLeft size={15} aria-hidden="true" />
          </button>
          <CopyButton key={selected} text={active.displayText} label="Copy flagged line" iconOnly />
        </div>
      </div>
      <div className={`ws-code-body${wrap ? ' ws-code-wrap' : ''}`} role="region" tabIndex={0} aria-label={`Excerpt of ${path} around line ${active.newNo}`}>
        <ol className="ws-code-lines ws-code-excerpt">
          {shown.map(line => {
            const selection = line.occurrences.find(entry => entry.id === selected);
            const number = line.newNo ?? line.oldNo;
            const change = line.kind === 'add' ? 'Added' : line.kind === 'del' ? 'Removed' : '';
            return <li key={line.id} id={`source-${line.id}`} className={`ws-line ws-line-${line.kind}${selection ? ' ws-line-selected' : ''}`}>
              <span className="ws-line-marker" aria-hidden="true">{selection && <CaretRight size={11} weight="bold" />}</span>
              <span className="ws-line-no">{number}</span>
              <span className="ws-line-sign" aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}</span>
              <code>
                <span className="visually-hidden">{selection ? `Flagged ${change.toLowerCase()} line ${number}: ` : change ? `${change} line ${number}: ` : `Line ${number}: `}</span>
                <Syntax text={line.displayText} ranges={selection?.ranges ?? []} />
              </code>
            </li>;
          })}
        </ol>
      </div>
      <div className="ws-code-foot">
        <p>{note}</p>
        {action}
      </div>
    </section>
  );
}

export function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  return <span className="ws-diffstat" aria-label={`${additions} added and ${deletions} removed lines`}>
    <span className="ws-added">+{additions}</span><span className="ws-deleted">−{deletions}</span>
  </span>;
}

/**
 * Unified diff for one changed file, GitHub-style: old and new line numbers, change sign, and an inline
 * annotation under each line that carries a finding. Text is the sanitized projection.
 */
export function DiffView({ path, status, additions, deletions, hunks, selected, findingHref, collapsible = false, defaultOpen = true, note, level = 3 }: {
  path: string;
  status?: string;
  additions: number;
  deletions: number;
  hunks: readonly DisplayHunk[];
  selected?: string | undefined;
  findingHref?: ((id: string) => string) | undefined;
  collapsible?: boolean;
  defaultOpen?: boolean;
  note?: ReactNode;
  /** Heading level for the file name, so it nests under whatever section contains the diff. */
  level?: 2 | 3;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const Heading = level === 2 ? 'h2' : 'h3';
  const [wrap, setWrap] = useState(false);
  const flagged = hunks.reduce((sum, hunk) => sum + hunk.lines.filter(line => line.occurrences.length).length, 0);
  const id = `diff-${path.replace(/[^a-z0-9]+/gi, '-')}`;
  const title = <><FileCode size={16} aria-hidden="true" /><span className="ws-break">{path}</span></>;
  return (
    <section className="ws-code-card ws-diff-card" aria-labelledby={`${id}-title`}>
      <div className="ws-code-head">
        <Heading id={`${id}-title`} className="ws-code-path">
          {collapsible ? <button type="button" className="ws-disclosure" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(!open)}>
            {open ? <CaretDown size={13} aria-hidden="true" /> : <CaretRight size={13} aria-hidden="true" />}{title}
          </button> : title}
        </Heading>
        <div className="ws-code-tools">
          {flagged > 0 && <span className="ws-flag-count">{flagged} flagged {flagged === 1 ? 'line' : 'lines'}</span>}
          {status === 'added' && <span className="ws-file-state">New file</span>}
          {status === 'binary' && <span className="ws-file-state">Binary</span>}
          {status !== 'binary' && <DiffStat additions={additions} deletions={deletions} />}
          {open && status !== 'binary' && <button type="button" className="ws-icon-button ws-icon-button-small" aria-pressed={wrap} onClick={() => setWrap(!wrap)} aria-label={`Wrap lines in ${path}`} data-tip="Wrap lines">
            <TextAlignLeft size={15} aria-hidden="true" />
          </button>}
        </div>
      </div>
      {open && <div id={`${id}-body`}>
        {status === 'binary' || hunks.length === 0
          ? <p className="ws-code-empty">{status === 'binary' ? 'Binary file. No text diff is available, and the scanner cannot check it.' : 'No text changes.'}</p>
          : <div className={`ws-code-body${wrap ? ' ws-code-wrap' : ''}`} role="region" tabIndex={0} aria-label={`Unified diff for ${path}`}>
            <table className="ws-diff-table">
              <caption className="visually-hidden">Changes to {path}</caption>
              <thead className="visually-hidden"><tr><th scope="col">Old line</th><th scope="col">New line</th><th scope="col">Change</th><th scope="col">Code</th></tr></thead>
              {hunks.map(hunk => <tbody key={hunk.lines[0]?.id ?? hunk.header}>
                <tr className="ws-hunk-row"><td colSpan={4}>{hunk.header}</td></tr>
                {hunk.lines.map(line => {
                  const isSelected = line.occurrences.some(entry => entry.id === selected);
                  const ranges = line.occurrences.find(entry => entry.id === selected)?.ranges ?? (selected ? [] : line.occurrences.flatMap(entry => entry.ranges));
                  return <Fragment key={line.id}>
                    <tr id={`diff-${line.id}`} className={`ws-line ws-line-${line.kind}${line.occurrences.length ? ' ws-line-flagged' : ''}${isSelected ? ' ws-line-selected' : ''}`}>
                      <td className="ws-line-no">{line.oldNo}</td>
                      <td className="ws-line-no">{line.newNo}</td>
                      <td className="ws-line-sign"><span aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}</span>{line.kind !== 'ctx' && <span className="visually-hidden">{line.kind === 'add' ? 'Added' : 'Removed'}</span>}</td>
                      <td><code><Syntax text={line.displayText} ranges={ranges} /></code></td>
                    </tr>
                    {line.occurrences.length > 0 && findingHref && <tr className={`ws-annotation-row${isSelected ? ' ws-annotation-selected' : ''}`}>
                      <td colSpan={2} /><td />
                      <td>{line.occurrences.map(entry => <span key={entry.id} className="ws-annotation">
                        <span className="ws-annotation-dot" aria-hidden="true" />
                        {entry.id === selected ? <span>{entry.title} <span className="ws-muted">· this finding</span></span>
                          : <Link to={findingHref(entry.id)}>{entry.title}<ArrowRight size={12} aria-hidden="true" /></Link>}
                      </span>)}</td>
                    </tr>}
                  </Fragment>;
                })}
              </tbody>)}
            </table>
          </div>}
        {note && <div className="ws-code-foot">{note}</div>}
      </div>}
    </section>
  );
}
