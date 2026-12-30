import { ScanNav } from './ScanWorkspace';
import { Check, Prohibit } from '@phosphor-icons/react';
import { Link, useSearchParams } from 'react-router-dom';
import { RULES, RULESET_VERSION, SEVERITY_ORDER, type Rule } from '../../data/rules';
import { redact } from '../../lib/scanner';
import { Syntax } from '../workspace/Evidence';
import { SeverityBars } from '../workspace/foundation';
import { findingHref, useFixtureWorkspace } from '../workspace/fixture';
import { EmptyState, KeyValue, SearchField } from '../workspace/ui';

/** Examples are shown with the rule's own match range; secret-like matches are masked exactly as evidence would be. */
function Example({ rule, line, flagged }: { rule: Rule; line: string; flagged: boolean }) {
  // Redacting rules mask secret-shaped values in every example, including ignored ones such as commented-out keys.
  const probe = line.replace(/^(\s*)(\/\/\s?|\*\s?)/, (_, lead: string, mark: string) => lead + ' '.repeat(mark.length));
  const secret = rule.redactMatch ? rule.test(flagged ? line : probe) : null;
  const range = flagged ? rule.test(line) : null;
  let text = line;
  let ranges = range ? [range] : [];
  if (secret) {
    const masked = redact(line.slice(secret.start, secret.end));
    text = line.slice(0, secret.start) + masked + line.slice(secret.end);
    ranges = range ? [{ start: secret.start, end: secret.start + masked.length }] : [];
  }
  return <li className={flagged ? 'ws-example-flagged' : 'ws-example-ignored'}>
    {flagged ? <Prohibit size={13} role="img" aria-label="Flagged" /> : <Check size={13} role="img" aria-label="Not flagged" />}
    <code><Syntax text={text} ranges={ranges} /></code>
  </li>;
}

export function Rules() {
  const [query, setQuery] = useSearchParams();
  const {findings}=useFixtureWorkspace();
  const rawSearch = query.get('q') ?? '';
  const search = rawSearch.trim().toLowerCase();
  const rules = [...RULES].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || a.id.localeCompare(b.id))
    .filter(rule => !search || `${rule.id} ${rule.name} ${rule.category} ${rule.cwe}`.toLowerCase().includes(search));
  const selected = RULES.find(rule => rule.id === query.get('rule'));
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(query);
    if (value) next.set(key, value);
    else next.delete(key);
    setQuery(next, { replace: true });
  };

  return <div className="cs-core-page ws-rules-page"><ScanNav />
    {!selected && <><div className="cs-core-heading"><div><h1>Security rules</h1>
      <p>{RULESET_VERSION} · {RULES.length} deterministic rules. Matches come from patterns on checked lines.</p></div></div>
      <div className="cs-core-toolbar"><SearchField label="Search rules" placeholder="Search rules…" value={query.get('q')??''} onChange={value=>update('q',value)} /></div>
      {rules.length ? <ul className="cs-core-rows" aria-label="Rule catalog">{rules.map(rule=><li key={rule.id} className="cs-core-row">
        <div><div className="cs-core-row-title"><Link to={rawSearch ? `?q=${encodeURIComponent(rawSearch)}&rule=${rule.id}` : `?rule=${rule.id}`}>{rule.name}</Link><code className="cs-core-tag">{rule.id}</code></div>
          <p>{rule.summary}</p><div className="cs-core-row-meta">{rule.category} · {rule.cwe}</div></div>
        <div className="cs-core-row-aside"><span className="cs-rule-severity"><SeverityBars severity={rule.severity} label /></span><small>{findings.filter(f=>f.rule.id===rule.id).length} matches in this workspace</small></div>
      </li>)}</ul> : <EmptyState compact title="No rules match." />}
    </>}
    <div className="cs-rule-detail">
      {selected && <article className="ws-detail" aria-labelledby="rule-title">
        <header className="ws-detail-head">
          <Link to={rawSearch ? `/app/rules?q=${encodeURIComponent(rawSearch)}` : '/app/rules'}>Security rules</Link><p className="ws-mono ws-muted">{selected.id}</p>
          <h1 id="rule-title">{selected.name}</h1>
          <p className="ws-muted">{selected.summary}</p>
          <div className="ws-chip-row"><span className="cs-rule-severity"><SeverityBars severity={selected.severity} label /></span><span className="ws-chip ws-mono">{selected.cwe}</span><span className="ws-chip">{selected.category}</span></div>
        </header>
        <section className="ws-detail-section" aria-labelledby="rule-matches"><h2 id="rule-matches">What it matches</h2><p>{selected.matches}</p></section>
        <section className="ws-detail-section" aria-labelledby="rule-examples"><h2 id="rule-examples">Examples</h2>
          <ul className="ws-examples" aria-label="Lines this rule flags">{selected.examples.flagged.map(line => <Example key={line} rule={selected} line={line} flagged />)}</ul>
          <ul className="ws-examples" aria-label="Lines this rule ignores">{selected.examples.ignored.map(line => <Example key={line} rule={selected} line={line} flagged={false} />)}</ul>
        </section>
        <section className="ws-detail-section" aria-labelledby="rule-why"><h2 id="rule-why">Why it matters</h2><p>{selected.why} {selected.impact}</p></section>
        <section className="ws-detail-section" aria-labelledby="rule-fix"><h2 id="rule-fix">Suggested correction <span className="ws-tag">Advisory</span></h2>
          <p>{selected.remediation}</p>
          <div className="ws-suggestion-block" role="region" tabIndex={0} aria-label="Before and after example">
            <div className="ws-sugg-del"><span aria-hidden="true">−</span><span className="visually-hidden">Before: </span><code><Syntax text={selected.safer.before} /></code></div>
            <div className="ws-sugg-add"><span aria-hidden="true">+</span><span className="visually-hidden">After: </span><code><Syntax text={selected.safer.after} /></code></div>
          </div>
        </section>
        <section className="ws-detail-section" aria-labelledby="rule-limits"><h2 id="rule-limits">Known limitations</h2>
          <ul className="ws-bullets">{selected.limitations.map(item => <li key={item}>{item}</li>)}</ul>
        </section>
        <KeyValue className="ws-kv-plain ws-detail-facts" items={[
          { label: 'Engine', value: 'Line pattern, added lines only' },
          { label: 'Redaction', value: selected.redactMatch ? 'Matched value is masked in evidence and copies' : 'Not required' },
        ]} />
        <section className="ws-detail-section" aria-labelledby="rule-workspace-matches"><h2 id="rule-workspace-matches">Matches in this workspace</h2>
          {findings.filter(f=>f.rule.id===selected.id).map(f=><p key={f.scanId+f.fingerprint}><Link to={findingHref(f.scanId,f.fingerprint)}>{f.path}:{f.line} · {f.scanId}</Link></p>)}
        </section>
      </article>}
    </div>
  </div>;
}
