import { CheckCircle, Circle, CircleHalf, ClockCounterClockwise, Prohibit, Scales } from '@phosphor-icons/react';
import { useId, useRef, useState } from 'react';
import { formatTime, STATUS_HINT, STATUS_LABEL, type ReviewEvent, type ReviewStatus } from '../../lib/store';
import { ReviewLabel } from './ui';

const choices: readonly ReviewStatus[] = ['open', 'in_review', 'resolved', 'accepted_risk'];

/**
 * `immediate` saves non-rationale statuses on selection (Phase 6C).
 * `local` is the Phase 6D.0 finding panel: choose a status, then update explicitly; still browser-local.
 * `explicit` is the future live contract mode with pending and conflict feedback.
 */
export function ReviewDecision({ status, onSave, mode, notice, pending = false, conflict, onRefresh, panel = false }: {
  status: ReviewStatus;
  onSave: (status: ReviewStatus, reason?: string) => void;
  mode: 'immediate' | 'explicit' | 'local';
  notice?: string;
  pending?: boolean;
  conflict?: string;
  onRefresh?: () => void;
  panel?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState<ReviewStatus>();
  const [reason, setReason] = useState('');
  const value = draft ?? status;
  const requiresReason = value === 'accepted_risk';
  const editing = mode !== 'immediate' || draft === 'accepted_risk';
  const trimmed = reason.trim();
  const length = mode === 'explicit' ? Array.from(trimmed).length : trimmed.length;
  const validReason = !requiresReason || (length >= 8 && (mode !== 'explicit' || length <= 1000));
  // Re-recording accepted risk with a new rationale is a real change; re-selecting any other current status is not.
  const changed = draft !== undefined && (draft !== status || draft === 'accepted_risk');
  const canSave = (mode === 'explicit' ? Boolean(draft) : changed) && !pending && validReason;

  function select(next: ReviewStatus) {
    if (mode === 'immediate' && next !== 'accepted_risk') {
      setDraft(undefined);
      setReason('');
      onSave(next);
      return;
    }
    setDraft(next);
  }

  const reset = () => { setDraft(undefined); setReason(''); };

  return (
    <section className={`ws-review${panel ? ' ws-panel ws-review-panel' : ''}`} id="review-decision" tabIndex={-1} aria-labelledby={`${id}-title`}>
      <div className={panel ? 'ws-panel-head' : undefined}>
        <h2 id={`${id}-title`}>{panel && <span className="ws-panel-icon" aria-hidden="true"><Scales size={16} /></span>}Review decision</h2>
      </div>
      {!panel && <p className="ws-muted">{mode === 'immediate' ? 'Status changes save locally.' : 'Record how this finding should be handled.'}</p>}
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        onSave(value, requiresReason ? trimmed : undefined);
        if (mode !== 'explicit') reset();
      }}>
        <fieldset className="ws-status-options" disabled={pending}>
          <legend className="visually-hidden">Decision status</legend>
          {choices.map(choice => <label key={choice}>
            <input type="radio" name={id} value={choice} checked={value === choice} onChange={() => select(choice)}
              aria-describedby={panel ? `${id}-${choice}-hint` : undefined} />
            {panel ? <span className="ws-choice">
              <span className="ws-choice-label">{STATUS_LABEL[choice]}{choice === status && <span className="ws-current">Current</span>}</span>
              <span className="ws-choice-hint" id={`${id}-${choice}-hint`}>{STATUS_HINT[choice]}</span>
            </span> : <ReviewLabel status={choice} />}
          </label>)}
        </fieldset>
        {editing && requiresReason && (
          <div className="ws-reason">
            <label htmlFor={`${id}-reason`}>Why is this risk acceptable?</label>
            <textarea id={`${id}-reason`} disabled={pending} rows={3} aria-describedby={`${id}-hint`}
              placeholder={panel ? 'Explain the compensating control or why the risk is acceptable…' : undefined}
              value={reason} onChange={event => setReason(event.currentTarget.value)} />
            <span id={`${id}-hint`} className="ws-muted">{mode === 'explicit' ? 'Required, 8–1,000 characters.' : 'Required, at least 8 characters.'}</span>
          </div>
        )}
        {conflict && <div className="ws-conflict" role="alert">
          <p>{conflict}</p>
          {onRefresh && <button type="button" className="ws-text-button" onClick={onRefresh}>Load current decision</button>}
        </div>}
        {editing && <div className="ws-review-actions">
          <button type="submit" className={`ws-button ws-primary ws-button-primary${panel ? ' ws-button-block' : ''}`} disabled={!canSave}>
            {pending ? 'Saving…' : mode === 'local' ? 'Update decision' : 'Save decision'}
          </button>
          {mode !== 'explicit' && draft !== undefined && <button type="button" className="ws-button ws-button-quiet ws-button-ghost" onClick={reset}>Cancel</button>}
        </div>}
      </form>
      <div className="ws-save-note" role="status">{draft === 'accepted_risk' && mode === 'immediate' ? '' : notice}</div>
      {panel && <p className="ws-panel-foot">Decisions are stored in this browser. They do not change the scan result, fix code or authorize a merge.</p>}
    </section>
  );
}

const eventIcon = { open: Circle, in_review: CircleHalf, resolved: CheckCircle, accepted_risk: Prohibit };

export function ReviewActivity({ history, reported, panel = false, limit }: {
  history: readonly ReviewEvent[];
  /** The immutable scan event that produced the finding, shown as the first entry when provided. */
  reported?: { scanId: string; at: string };
  panel?: boolean;
  limit?: number;
}) {
  const headingId = useId();
  const events = [...history].reverse();
  const shown = limit ? events.slice(0, limit) : events;
  return (
    <section className={`ws-activity${panel ? ' ws-panel ws-activity-panel' : ''}`} aria-labelledby={headingId}>
      <div className={panel ? 'ws-panel-head' : undefined}><h2 id={headingId}>{panel && <span className="ws-panel-icon" aria-hidden="true"><ClockCounterClockwise size={16} /></span>}Activity</h2>
        {panel && history.length > 0 && <span className="ws-muted ws-small">{history.length} {history.length === 1 ? 'decision' : 'decisions'}</span>}
      </div>
      {!panel && history.length === 0 ? <p className="ws-muted">No decisions recorded.</p> : (
        <ol className={panel ? 'ws-timeline' : undefined}>
          {shown.map((event, index) => {
            const Icon = eventIcon[event.status];
            return <li key={`${event.at}-${index}`} className={`ws-event-${event.status}`}>
              {panel && <span className="ws-timeline-dot" aria-hidden="true"><Icon size={12} weight="fill" /></span>}
              <div>
                {panel ? <p className="ws-event-title">Marked {STATUS_LABEL[event.status].toLowerCase()}</p> : <ReviewLabel status={event.status} />}
                <p className="ws-muted">{event.actor} · <time dateTime={event.at}>{formatTime(event.at)}</time></p>
                {event.reason && <p className="ws-review-reason">{event.reason}</p>}
              </div>
            </li>;
          })}
          {panel && limit && events.length > limit && <li className="ws-timeline-more"><span className="ws-muted">{events.length - limit} earlier {events.length - limit === 1 ? 'decision' : 'decisions'}</span></li>}
          {panel && reported && <li className="ws-event-reported">
            <span className="ws-timeline-dot" aria-hidden="true" />
            <div>
              <p className="ws-event-title">Reported by {reported.scanId}</p>
              <p className="ws-muted">Highlight browser scanner · <time dateTime={reported.at}>{formatTime(reported.at)}</time></p>
            </div>
          </li>}
        </ol>
      )}
      {panel && history.length === 0 && <p className="ws-muted ws-small">No review decisions yet.</p>}
    </section>
  );
}

/** Compact, docked presentation for the V2.1 investigation. */
export function DockedReviewDecision({ status, onSave, notice }: {
  status: ReviewStatus;
  onSave: (status: ReviewStatus, reason?: string) => void;
  notice: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<ReviewStatus>();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const value = draft ?? status;
  const trimmed = reason.trim();
  const requiresReason = value === 'accepted_risk';
  const changed = value !== status || (requiresReason && Boolean(trimmed));
  const hint = changed
    ? `Will change the decision from ${STATUS_LABEL[status]} to ${STATUS_LABEL[value]}. Saved in this browser.`
    : `Current: ${STATUS_LABEL[status]}. Decisions are local and grant no merge authorization.`;

  return <form className="cs-decision" aria-label="Review decision" onSubmit={event => {
    event.preventDefault();
    if (!changed) return;
    const length = Array.from(trimmed).length;
    const invalid = requiresReason && length < 8 ? 'Accepted risk needs a rationale of at least 8 characters.'
      : length > 1000 ? 'Keep the rationale to 1,000 characters or fewer.' : '';
    if (invalid) {
      setError(invalid);
      input.current?.focus();
      return;
    }
    onSave(value, trimmed || undefined);
    setDraft(undefined);
    setReason('');
  }}>
    <div className="cs-decision-controls">
      <span id={`${id}-legend`}>Decision</span>
      <fieldset aria-labelledby={`${id}-legend`}>
        {choices.map(choice => <label key={choice}>
          <input className="visually-hidden" type="radio" name={id} checked={value === choice}
            onChange={() => { setDraft(choice); setError(''); }} /><span>{STATUS_LABEL[choice]}</span>
        </label>)}
      </fieldset>
      <input ref={input} type="text" className="cs-input" aria-label={requiresReason ? 'Accepted risk rationale (required)' : 'Rationale or note (optional)'}
        placeholder={requiresReason ? 'Why is this risk acceptable?' : 'Rationale or note (optional)'}
        aria-required={requiresReason} aria-invalid={Boolean(error)} aria-describedby={`${id}-hint`}
        value={reason} onChange={event => { setReason(event.currentTarget.value); setError(''); }} />
      <button className="cs-button cs-button-primary" type="submit" disabled={!changed}>Save decision</button>
    </div>
    <p className="cs-decision-hint" id={`${id}-hint`} role="status">{error || (changed ? hint : notice || hint)}</p>
  </form>;
}
