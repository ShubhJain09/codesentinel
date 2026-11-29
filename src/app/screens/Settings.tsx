import { Info, LockSimple, Moon, Sun, UserCircle } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import { RULES, RULESET_VERSION } from '../../data/rules';
import { useStore } from '../../lib/store';
import { useFixtureWorkspace } from '../workspace/fixture';
import { EmptyState, KeyValue, PageHeader, ReviewLabel, ScanStatus, Severity } from '../workspace/ui';

const sections = [
  { id: 'general', label: 'General' }, { id: 'appearance', label: 'Appearance' }, { id: 'data', label: 'Data and storage' },
  { id: 'scanning', label: 'Scanning' }, { id: 'access', label: 'Access' },
] as const;

export function Settings() {
  const state = useStore();
  const { reports } = useFixtureWorkspace();
  const decisions = Object.keys(state.reviews).length;
  const local = reports.filter(report => report.scan.origin === 'local').length;

  return <div className="ws-page ws-settings-page">
    <PageHeader context="Sample workspace" title="Settings" description="Preferences for this browser and the fixed sample workspace configuration." />
    <div className="ws-settings-layout">
      <nav className="ws-settings-nav" aria-label="Settings sections">
        <ul>{sections.map(section => <li key={section.id}><a href={`#settings-${section.id}`}>{section.label}</a></li>)}</ul>
      </nav>
      <div className="ws-settings-body">
        <section className="ws-settings-section" id="settings-general" aria-labelledby="settings-general-title">
          <h2 id="settings-general-title">General</h2>
          <KeyValue className="ws-kv-settings" items={[
            { label: 'Workspace', value: 'Sample workspace' },
            { label: 'Data source', value: <>Bundled sample data · <Link to="/app/integrations">Integrations</Link></> },
          ]} />
        </section>

        <section className="ws-settings-section" id="settings-appearance" aria-labelledby="settings-appearance-title">
          <h2 id="settings-appearance-title">Appearance</h2>
          <p className="ws-muted">The workspace uses the dark appearance. Light appearance is planned.</p>
          <fieldset className="ws-theme-options">
            <legend className="visually-hidden">Theme</legend>
            {([['dark', 'Dark', Moon], ['light', 'Light', Sun]] as const).map(([value, label, Icon]) => <label key={value} className={`ws-theme-option ws-theme-${value}`}>
              <input type="radio" name="workspace-theme" checked={value === 'dark'} readOnly disabled />
              <span className="ws-theme-preview" aria-hidden="true"><span /><span /><span /></span>
              <span className="ws-theme-label"><Icon size={15} aria-hidden="true" />{label}</span>
            </label>)}
          </fieldset>
        </section>

        <section className="ws-settings-section" id="settings-data" aria-labelledby="settings-data-title">
          <h2 id="settings-data-title">Data and storage</h2>
          <KeyValue className="ws-kv-settings" items={[
            { label: 'Browser storage', value: state.storage === 'ok' ? 'Available' : 'Unavailable — changes last for this session only' },
            { label: 'Runs in this browser', value: local },
            { label: 'Findings with decisions', value: decisions },
            { label: 'Storage key', value: <span className="ws-mono">codesentinel.highlight.v1</span> },
          ]} />
          <p className="ws-inline-note"><Info size={15} aria-hidden="true" /><span>Decisions are keyed by the legacy sample fingerprint (rule, file and line text). Scanning the same pull request again shows the earlier decision on the new run’s findings.</span></p>
        </section>

        <section className="ws-settings-section" id="settings-scanning" aria-labelledby="settings-scanning-title">
          <h2 id="settings-scanning-title">Scanning</h2>
          <KeyValue className="ws-kv-settings" items={[
            { label: 'Engine', value: 'Highlight browser scanner' },
            { label: 'Ruleset', value: <><span className="ws-mono">{RULESET_VERSION}</span> · <Link to="/app/rules">{RULES.length} rules</Link></> },
            { label: 'Scope', value: 'Added lines in .js, .mjs, .cjs, .ts and .md files' },
          ]} />
          <p className="ws-muted ws-small">These are fixed for the sample. Rule sets and scan defaults need the workspace service.</p>
        </section>

        <section className="ws-settings-section" id="settings-access" aria-labelledby="settings-access-title">
          <h2 id="settings-access-title">Access</h2>
          <p className="ws-inline-note"><LockSimple size={15} aria-hidden="true" /><span>Sign-in, members and roles are not available in the sample workspace. Every decision is recorded as “You (this browser)”. <Link to="/app/members">View members</Link></span></p>
        </section>
      </div>
    </div>
  </div>;
}

export function Members() {
  return <div className="ws-page ws-narrow-page">
    <PageHeader context="Sample workspace" title="Members" description="People who can review findings in this workspace." />
    <div className="ws-table-frame">
      <table className="ws-dt" aria-label="Members">
        <thead><tr><th scope="col">Member</th><th scope="col">Access</th><th scope="col">Where</th></tr></thead>
        <tbody><tr>
          <th scope="row"><span className="ws-member"><UserCircle size={22} aria-hidden="true" />You (this browser)</span></th>
          <td>Local reviewer</td><td className="ws-muted">This browser only</td>
        </tr></tbody>
      </table>
    </div>
    <EmptyState icon={<LockSimple size={20} />} title="Inviting members needs sign-in">
      Shared workspaces, roles and invitations depend on the workspace service, which is not built yet.
    </EmptyState>
  </div>;
}

export function Help() {
  return <div className="ws-page ws-narrow-page ws-help-page">
    <PageHeader context="Sample workspace" title="Help" description="How the sample workspace works and what its states mean." />
    <section className="ws-section" aria-labelledby="help-flow">
      <div className="ws-section-head"><h2 id="help-flow">Review a pull request</h2></div>
      <ol className="ws-steps">
        <li><span className="ws-step-no">1</span><div><p className="ws-strong">Run a scan</p><p className="ws-muted">Pick a sample pull request on <Link to="/app/new-scan">New scan</Link>. The scanner checks its added lines.</p></div></li>
        <li><span className="ws-step-no">2</span><div><p className="ws-strong">Open a finding</p><p className="ws-muted">The report lists each match. A finding shows the flagged line in its diff, why it matters and an advisory correction.</p></div></li>
        <li><span className="ws-step-no">3</span><div><p className="ws-strong">Record a decision</p><p className="ws-muted">Choose a status and select Save decision. Accepted risk needs a written reason. Decisions are saved in this browser.</p></div></li>
      </ol>
    </section>
    <section className="ws-section" aria-labelledby="help-states">
      <div className="ws-section-head"><h2 id="help-states">What the states mean</h2></div>
      <div className="ws-glossary">
        <div><h3>Scan result</h3><dl>
          <div><dt><ScanStatus state="findings" layout="inline" /></dt><dd>One or more rules matched an added line.</dd></div>
          <div><dt><ScanStatus state="clean" layout="inline" /></dt><dd>Nothing matched in the checked scope. Not a security guarantee.</dd></div>
          <div><dt><ScanStatus state="failed" layout="inline" /></dt><dd>The run stopped before rules ran, for example on an unsupported file.</dd></div>
        </dl></div>
        <div><h3>Review decision</h3><dl>
          <div><dt><ReviewLabel status="open" /></dt><dd>Nobody has reviewed it yet.</dd></div>
          <div><dt><ReviewLabel status="in_review" /></dt><dd>Someone is looking into it.</dd></div>
          <div><dt><ReviewLabel status="resolved" /></dt><dd>Marked as handled. The code is not changed by this.</dd></div>
          <div><dt><ReviewLabel status="accepted_risk" /></dt><dd>Kept on purpose, with a written reason.</dd></div>
        </dl></div>
        <div><h3>Severity</h3><dl>
          {(['critical', 'high', 'medium', 'low'] as const).map(level => <div key={level}><dt><Severity severity={level} /></dt><dd>Set by the rule, never by the reviewer.</dd></div>)}
        </dl></div>
      </div>
    </section>
    <section className="ws-section" aria-labelledby="help-keys">
      <div className="ws-section-head"><h2 id="help-keys">Keyboard</h2></div>
      <dl className="ws-shortcuts">
        <div><dt><kbd>⌘</kbd> <kbd>K</kbd> or <kbd>Ctrl</kbd> <kbd>K</kbd></dt><dd>Open command search</dd></div>
        <div><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Move between tabs</dd></div>
        <div><dt><kbd>Esc</kbd></dt><dd>Close menus and the navigation drawer</dd></div>
      </dl>
    </section>
  </div>;
}
