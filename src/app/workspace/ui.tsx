import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  ArrowRight, CaretDown, CaretRight, ChartPieSlice, CheckCircle, Circle, CircleDashed, CircleHalf, CircleNotch, Clock, DotsThree, ListChecks, MagnifyingGlass,
  MinusCircle, Prohibit, Timer, WarningCircle, XCircle,
} from '@phosphor-icons/react';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { SEVERITY_LABEL, SEVERITY_ORDER, type Severity as SeverityLevel } from '../../data/rules';
import { formatTime, STATUS_LABEL, type ReviewStatus } from '../../lib/store';
import type { FixtureReport, SeverityCounts } from './fixture';

/* ---------- Page structure ---------- */

export function PageHeader({ crumbs, context, title, description, action, meta, children }: {
  crumbs?: ReactNode;
  /** Quiet workspace or parent label above the title. */
  context?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  meta?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="ws-page-header">
      {crumbs}
      {context && <p className="ws-page-context">{context}</p>}
      <div className="ws-title-row"><h1>{title}</h1>{action && <div className="ws-title-actions">{action}</div>}</div>
      {description && <p className="ws-description">{description}</p>}
      {meta && <div className="ws-header-meta">{meta}</div>}
      {children}
    </header>
  );
}

export function NotFound({ title = 'Page unavailable', description = 'This workspace page could not be found.' }: {
  title?: string;
  description?: string;
}) {
  return <div className="ws-page"><PageHeader title={title} description={description} />
    <div className="ws-inline-actions"><Link className="ws-button" to="/app">Overview</Link><Link className="ws-button" to="/app/scans">Scans</Link></div></div>;
}

export function Breadcrumbs({ items }: { items: readonly { label: ReactNode; to?: string; mono?: boolean }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="ws-breadcrumbs">
      {items.map(({ label, to, mono }, index) => (
        <span key={index}>
          {index > 0 && <CaretRight size={11} aria-hidden="true" />}
          {to ? <Link to={to} className={mono ? 'ws-mono' : undefined}>{label}</Link>
            : <span aria-current="page" className={mono ? 'ws-mono' : undefined}>{label}</span>}
        </span>
      ))}
    </nav>
  );
}

/** A titled surface. Titles are real headings so panels appear in the document outline. */
export function Panel({ title, icon, action, className = '', children, id, level = 2, flush = false }: {
  title: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
  id: string;
  level?: 2 | 3;
  /** Flush panels drop the header rule for content that brings its own separators. */
  flush?: boolean;
}) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <section className={`ws-panel ${flush ? 'ws-panel-flush ' : ''}${className}`} aria-labelledby={id}>
      <div className="ws-panel-head">
        <Heading id={id}>{icon && <span className="ws-panel-icon" aria-hidden="true">{icon}</span>}{title}</Heading>
        {action}
      </div>
      {children}
    </section>
  );
}

/** An unboxed section: heading, optional action and a hairline. Used where a card would only add noise. */
export function Section({ title, id, action, children, className = '', count }: {
  title: ReactNode; id: string; action?: ReactNode; children: ReactNode; className?: string; count?: number;
}) {
  return <section className={`ws-section ${className}`} aria-labelledby={id}>
    <div className="ws-section-head">
      <h2 id={id}>{title}{count !== undefined && <span className="ws-count">{count}</span>}</h2>
      {action}
    </div>
    {children}
  </section>;
}

export function PanelLink({ to, children, state }: { to: string; children: ReactNode; state?: unknown }) {
  return <Link className="ws-panel-link" to={to} state={state}>{children}<ArrowRight size={13} aria-hidden="true" /></Link>;
}

export function EmptyState({ icon, title, children, action, compact = false }: {
  icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode; compact?: boolean;
}) {
  return <div className={`ws-empty-state${compact ? ' ws-empty-compact' : ''}`}>
    {icon && <span className="ws-empty-icon" aria-hidden="true">{icon}</span>}
    <p className="ws-empty-title">{title}</p>
    {children && <p className="ws-empty-body">{children}</p>}
    {action}
  </div>;
}

/* ---------- Severity ---------- */

const severityGlyph: Record<SeverityLevel, ReactNode> = {
  critical: <path d="M6 .9 11.1 6 6 11.1.9 6Z" fill="currentColor" />,
  high: <path d="M6 1.4 11.2 10.3H.8Z" fill="currentColor" />,
  medium: <circle cx="6" cy="6" r="4.2" fill="currentColor" />,
  low: <circle cx="6" cy="6" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.6" />,
  info: <circle cx="6" cy="6" r="2" fill="currentColor" />,
};

export function SeverityIcon({ severity, size = 10 }: { severity: SeverityLevel; size?: number }) {
  return <svg className={`ws-sev-icon ws-sev-${severity}`} width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">{severityGlyph[severity]}</svg>;
}

/**
 * Severity is always a shape plus a word. `compact` sits in tables and lists without a container;
 * `emphasized` adds a faint tint for headers and key context.
 */
export function Severity({ severity, variant = 'compact' }: { severity: SeverityLevel; variant?: 'compact' | 'emphasized' }) {
  return <span className={`ws-severity ws-severity-${variant} ws-sev-${severity}`}>
    <SeverityIcon severity={severity} />{SEVERITY_LABEL[severity]}
  </span>;
}

/** Phase 6C name, kept for the contract labs. */
export const SeverityLabel = ({ severity }: { severity: SeverityLevel }) => <Severity severity={severity} />;

/** Total plus a shape-and-count per present severity. One line; the accessible name spells everything out. */
export function SeverityCounts({ counts, empty = '—', total = true }: { counts: SeverityCounts; empty?: ReactNode; total?: boolean }) {
  const present = SEVERITY_ORDER.filter(severity => counts[severity] > 0);
  if (!present.length) return <span className="ws-muted ws-sev-empty">{empty}</span>;
  const sum = present.reduce((value, severity) => value + counts[severity], 0);
  const spoken = `${sum} ${sum === 1 ? 'finding' : 'findings'}: ${present.map(severity => `${counts[severity]} ${SEVERITY_LABEL[severity].toLowerCase()}`).join(', ')}`;
  return <span className="ws-sev-counts" role="img" aria-label={spoken} data-tip={spoken}>
    {total && <span className="ws-sev-total">{sum}</span>}
    {present.map(severity => <span key={severity} className={`ws-sev-count ws-sev-${severity}`}><SeverityIcon severity={severity} />{counts[severity]}</span>)}
  </span>;
}

/* ---------- Scan status: execution, outcome and coverage ---------- */

/**
 * `findings`, `clean` and `failed` occur in fixture runs. `queued`, `running`, `partial`, `unsupported` and `timed_out`
 * are defined by the Phase 6B contract and are rendered only by the isolated component gallery until a live service supplies them.
 */
export type ScanState = 'findings' | 'clean' | 'failed' | 'queued' | 'running' | 'partial' | 'unsupported' | 'timed_out' | 'unscanned' | 'covered';

const scanStateCopy: Record<ScanState, string> = {
  findings: 'Findings', clean: 'No rule matched', failed: 'Failed', queued: 'Queued', running: 'Scanning',
  partial: 'Partial coverage', unsupported: 'Unsupported scope', timed_out: 'Timed out', unscanned: 'Not scanned', covered: 'Checked',
};
const scanStateIcon = {
  findings: WarningCircle, clean: CheckCircle, failed: XCircle, queued: Clock, running: CircleNotch,
  partial: ChartPieSlice, unsupported: MinusCircle, timed_out: Timer, unscanned: CircleDashed, covered: ListChecks,
};

export function ScanStatus({ state, label, time, detail, layout = 'stacked' }: {
  state: ScanState;
  label?: string | undefined;
  time?: string | undefined;
  detail?: ReactNode;
  layout?: 'stacked' | 'inline';
}) {
  const Icon = scanStateIcon[state];
  return <span className={`ws-scan-status ws-scan-${state} ws-scan-${layout}`}>
    <Icon size={15} weight="regular" aria-hidden="true" className="ws-scan-icon" />
    <span className="ws-scan-text">
      <span className="ws-scan-label">{label ?? scanStateCopy[state]}</span>
      {(time || detail) && <span className="ws-scan-meta">{detail}{detail && time && ' · '}{time && <time dateTime={time}>{formatTime(time)}</time>}</span>}
    </span>
  </span>;
}

export const scanState = (report: FixtureReport): ScanState => report.outcome.kind;

export function reportLabel(report: FixtureReport) {
  switch (report.outcome.kind) {
    case 'clean': return 'No rule matched';
    case 'failed': return 'Failed';
    case 'findings': return `${report.findings.length} ${report.findings.length === 1 ? 'finding' : 'findings'}`;
  }
}
export const reportOutcomeLabel = reportLabel;

/** Execution is reported separately from outcome; every fixture run that reports an outcome has completed. */
export const executionLabel = (report: FixtureReport) => report.outcome.kind === 'failed' ? 'Failed before rules ran' : 'Completed';

/* ---------- Review state (human decision, distinct from scan status) ---------- */

const statusIcon = { open: Circle, in_review: CircleHalf, resolved: CheckCircle, accepted_risk: Prohibit };
export function ReviewLabel({ status, emphasized = false }: { status: ReviewStatus; emphasized?: boolean }) {
  const Icon = statusIcon[status];
  return <span className={`ws-status ws-status-${status}${emphasized ? ' ws-status-emphasized' : ''}`}>
    <Icon size={13} weight={status === 'in_review' ? 'fill' : 'regular'} aria-hidden="true" />{STATUS_LABEL[status]}
  </span>;
}

export const pendingReview = (status: ReviewStatus) => status === 'open' || status === 'in_review';

/** Phase 6C report banner, kept for the contract lab. */
export function ReportSummary({ status, title, detail, meta }: {
  status: string; title: string; detail: string; meta?: ReactNode;
}) {
  return <div className="ws-report-banner">
    <div><span className={`ws-execution${status === 'Failed' || status === 'Timed out' ? ' ws-execution-failed' : ''}`}>{status}</span>
      <h2>{title}</h2><p>{detail}</p>
    </div>
    {meta && <span className="ws-muted ws-report-date">{meta}</span>}
  </div>;
}

/* ---------- Queue return trail ---------- */

export type QueueTrail = { queueSearch: string; queueFocus: string };

export function queueTrail(state: unknown): QueueTrail | undefined {
  if (!state || typeof state !== 'object' || !('queueSearch' in state) || !('queueFocus' in state)
    || typeof state.queueSearch !== 'string' || typeof state.queueFocus !== 'string'
    || (state.queueSearch && !state.queueSearch.startsWith('?'))) return undefined;
  return { queueSearch: state.queueSearch, queueFocus: state.queueFocus };
}

export const findingRowId = (finding: { scanId: string; fingerprint: string }) => `finding-${finding.scanId}-${finding.fingerprint}`;

/* ---------- Controls ---------- */

export function Tabs<T extends string>({ label, tabs, value, onChange, idBase }: {
  label: string;
  tabs: readonly { id: T; label: string; icon?: ReactNode; count?: number }[];
  value: T;
  onChange: (id: T) => void;
  idBase: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (event: KeyboardEvent, index: number) => {
    const last = tabs.length - 1;
    const next = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1;
    if (next < 0) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(tabs[next]!.id);
  };
  return <div className="ws-tabs" role="tablist" aria-label={label}>
    {tabs.map((tab, index) => <button key={tab.id} ref={node => { refs.current[index] = node; }} type="button" role="tab"
      id={`${idBase}-tab-${tab.id}`} aria-controls={`${idBase}-panel-${tab.id}`} aria-selected={value === tab.id}
      tabIndex={value === tab.id ? 0 : -1} onClick={() => onChange(tab.id)} onKeyDown={event => onKey(event, index)}>
      {tab.icon && <span className="ws-tab-icon" aria-hidden="true">{tab.icon}</span>}{tab.label}
      {tab.count !== undefined && <span className="ws-count">{tab.count}</span>}
    </button>)}
  </div>;
}

export function SearchField({ label, value, onChange, placeholder, inputRef, className = '' }: {
  label: string; value: string; onChange: (value: string) => void; placeholder: string;
  inputRef?: React.Ref<HTMLInputElement>; className?: string;
}) {
  return <label className={`ws-field ws-search-field ${className}`}>
    <span className="visually-hidden">{label}</span>
    <MagnifyingGlass size={15} aria-hidden="true" />
    <input ref={inputRef} type="search" placeholder={placeholder} value={value} onChange={event => onChange(event.currentTarget.value)} />
  </label>;
}

export function SelectField({ label, value, onChange, options, allLabel }: {
  label: string; value: string; onChange: (value: string) => void;
  options: readonly { value: string; label: string }[]; allLabel: string;
}) {
  return <label className={`ws-field ws-select-field${value ? ' ws-field-active' : ''}`}>
    <span className="visually-hidden">{label}</span>
    <select value={value} onChange={event => onChange(event.currentTarget.value)}>
      <option value="">{allLabel}</option>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
    <CaretDown size={12} aria-hidden="true" />
  </label>;
}

export function OverflowMenu({ label, children }: { label: string; children: ReactNode }) {
  return <Menu.Root modal={false}>
    <Menu.Trigger asChild><button type="button" className="ws-icon-button ws-overflow" aria-label={label}><DotsThree size={18} weight="bold" aria-hidden="true" /></button></Menu.Trigger>
    <Menu.Portal><Menu.Content className="ws-menu ws-portal" align="end" sideOffset={6} collisionPadding={12}>{children}</Menu.Content></Menu.Portal>
  </Menu.Root>;
}

export function MenuLink({ to, children, icon }: { to: string; children: ReactNode; icon?: ReactNode }) {
  return <Menu.Item asChild><Link to={to} className="ws-menu-item">{icon}{children}</Link></Menu.Item>;
}

export function MenuAction({ onSelect, children, icon }: { onSelect: () => void; children: ReactNode; icon?: ReactNode }) {
  return <Menu.Item className="ws-menu-item" onSelect={onSelect}>{icon}{children}</Menu.Item>;
}

export function KeyValue({ items, className = '' }: { items: readonly ({ label: ReactNode; value: ReactNode; icon?: ReactNode } | false | undefined)[]; className?: string }) {
  return <dl className={`ws-kv ${className}`}>
    {items.filter(Boolean).map((item, index) => item && <div key={index}>
      <dt>{item.icon}{item.label}</dt><dd>{item.value}</dd>
    </div>)}
  </dl>;
}

export function Time({ iso }: { iso: string }) {
  return <time dateTime={iso}>{formatTime(iso)}</time>;
}
