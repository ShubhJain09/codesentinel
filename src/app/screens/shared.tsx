import { GitPullRequest } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import { findingHref, pullHref, scanHref, type FixtureFinding, type FixtureReport, type FixtureRepository } from '../workspace/fixture';
import { findingRowId, ReviewLabel, ScanStatus, scanState, Severity, SeverityCounts, Time, type QueueTrail } from '../workspace/ui';
import { countBySeverity } from '../workspace/fixture';

/** One row composition for every finding list: severity, title, location, repository, review state, detection time. */
export function FindingTable({ findings, label, reports, repository = true, detected = true, search, onOpen }: {
  findings: readonly FixtureFinding[];
  label: string;
  reports: readonly FixtureReport[];
  repository?: boolean;
  detected?: boolean;
  /** When set, rows carry a queue trail so the finding can return focus to this list. */
  search?: string;
  onOpen?: (trail: QueueTrail) => void;
}) {
  const startedAt = new Map(reports.map(report => [report.scan.id, report.scan.startedAt]));
  return <div className="ws-table-frame">
    <table className="ws-dt ws-finding-table" aria-label={label}>
      <thead><tr>
        <th scope="col">Finding</th>
        {repository && <th scope="col">Repository</th>}
        <th scope="col">Severity</th>
        <th scope="col">Review</th>
        {detected && <th scope="col">Detected</th>}
      </tr></thead>
      <tbody>{findings.map(finding => {
        const id = findingRowId(finding);
        const trail = search === undefined ? undefined : { queueSearch: search, queueFocus: id };
        const time = startedAt.get(finding.scanId);
        return <tr key={id}>
          <th scope="row">
            <Link id={id} className="ws-row-title" to={findingHref(finding.scanId, finding.fingerprint)} state={trail} onClick={() => trail && onOpen?.(trail)}>{finding.rule.name}</Link>
            <span className="ws-row-meta ws-meta-gap"><span className="ws-mono">{finding.rule.id}</span><span className="ws-mono ws-break">{finding.path}:{finding.line}</span></span>
          </th>
          {repository && <td><span className="ws-row-primary">{finding.repo}</span><span className="ws-row-meta">PR #{finding.prNumber} · <span className="ws-mono">{finding.scanId}</span></span></td>}
          <td><Severity severity={finding.severity} /></td>
          <td><ReviewLabel status={finding.review.status} /></td>
          {detected && <td className="ws-cell-time">{time && <Time iso={time} />}</td>}
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

/** Scan rows separate execution/outcome (status) from what was found (severity counts) and when. */
export function ScanTable({ reports, label, repository = true }: { reports: readonly FixtureReport[]; label: string; repository?: boolean }) {
  return <div className="ws-table-frame">
    <table className="ws-dt ws-scan-table" aria-label={label}>
      <thead><tr>
        <th scope="col">Scan</th>
        <th scope="col">Pull request</th>
        <th scope="col">Result</th>
        <th scope="col">Findings</th>
        <th scope="col">Started</th>
      </tr></thead>
      <tbody>{reports.map(report => <tr key={report.scan.id}>
        <th scope="row">
          <Link className="ws-row-title ws-mono" to={scanHref(report.scan.id)}>{report.scan.id}</Link>
          <span className="ws-row-meta">{report.scan.origin === 'sample' ? 'Sample record' : 'Run in this browser'}</span>
        </th>
        <td>
          <span className="ws-row-primary ws-clamp">{report.pr.title}</span>
          <span className="ws-row-meta">{repository && <>{report.pr.repo} · </>}PR #{report.pr.number}</span>
        </td>
        <td><ScanStatus state={scanState(report)} label={report.outcome.kind === 'findings' ? 'Findings' : undefined}
          detail={report.outcome.kind === 'failed' ? 'Stopped before rules ran' : `${report.coverage.linesScanned} lines checked`} /></td>
        <td><SeverityCounts counts={countBySeverity(report.findings)} empty={report.outcome.kind === 'failed' ? 'Not produced' : 'None'} /></td>
        <td className="ws-cell-time"><Time iso={report.scan.startedAt} /></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function PullList({ pulls }: { pulls: readonly { repo: string; pr: FixtureRepository['pulls'][number] }[] }) {
  return <ul className="ws-list">{pulls.map(({ repo, pr }) => <li key={`${repo}-${pr.number}`}>
    <Link className="ws-list-link" to={pullHref(repo, pr.number)}>
      <GitPullRequest size={16} aria-hidden="true" className="ws-list-icon" />
      <span className="ws-list-main">
        <span className="ws-list-title">{pr.title}</span>
        <span className="ws-row-meta">{repo} #{pr.number} · {pr.author}</span>
      </span>
      <span className="ws-list-side">{pr.latest
        ? <ScanStatus state={scanState(pr.latest)} label={pr.latest.outcome.kind === 'findings' ? `${pr.latest.findings.length} findings` : undefined} />
        : <ScanStatus state="unscanned" />}</span>
    </Link>
  </li>)}</ul>;
}

export const severityCountsOf = (findings: readonly FixtureFinding[]) => countBySeverity(findings);
