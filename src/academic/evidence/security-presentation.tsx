import { Link } from 'react-router-dom';
import { SeverityBars } from '../../app/workspace/foundation';
import { ScanStatus, Time, type ScanState } from '../../app/workspace/ui';
import { lookupRule } from '../../../shared/rules';
import type { FindingListItem, ReviewStatus, Scan, Severity } from '../../../shared/types';

export const severityLabels: Record<Severity,string> = {critical:'Critical',high:'High',medium:'Medium',low:'Low',info:'Informational'};
export const scanProfileLabel: Record<Scan['profile'],string> = {
  'sample-pr':'Curated sample PR · selected added lines','github-pr':'Verified GitHub PR · selected added lines',
  'github-branch':'GitHub branch · pinned whole file','pre-push':'Local Git review · selected added lines',
  uploaded:'Pasted source · whole file',fixture:'Local Python fixture · whole file','working-copy':'Studio checkpoint · whole file',
};
export const reviewLabels: Record<ReviewStatus, string> = {
  open:'Open', in_review:'In review', resolved:'Resolved', false_positive:'False positive', accepted_risk:'Accepted risk',
};

export const scanLink=(id:string)=>'/app/scans/'+id;
export const findingLink=(scanId:string,findingId:string)=>scanLink(scanId)+'/findings/'+findingId;
export const durationLabel=(scan:Scan)=>scan.durationMs==null?'—':scan.durationMs<1000?scan.durationMs+' ms':(scan.durationMs/1000).toFixed(2)+' s';
export const executionLabel=(scan:Scan)=>({scanning:'Running',completed:'Completed',failed:'Failed',timed_out:'Timed out'})[scan.state];

export function outcomeLabel(scan:Scan) {
  if(scan.state==='scanning') return 'Scanning';
  if(scan.state==='timed_out') return 'Timed out';
  if(scan.state==='failed') return 'Failed to scan';
  if(!scan.filesChecked) return 'No files checked';
  return scan.outcome==='findings'?scan.findingsCount+(scan.findingsCount===1?' finding':' findings'):'No rule matched';
}

export function scanState(scan:Scan):ScanState {
  if(scan.state==='scanning') return 'running';
  if(scan.state==='failed'||scan.state==='timed_out') return scan.state;
  if(!scan.filesChecked) return 'unscanned';
  return scan.outcome==='findings'?'findings':'clean';
}

export function scanReference(scan:Scan) {
  if(!scan.context) return 'Whole file';
  if('number' in scan.context) return 'PR #'+scan.context.number;
  return scan.context.headRef;
}

export function RecordedFindings({findings,label='Findings',back}:{
  findings:FindingListItem[];label?:string;back?:string|undefined;
}) {
  return <div className="ws-table-frame"><table className="ws-dt cs-connected-findings-table" aria-label={label}>
    <thead><tr><th scope="col">Finding</th><th scope="col">Severity</th><th scope="col">Repository</th>
      <th scope="col">Revision</th><th scope="col">Review</th></tr></thead>
    <tbody>{findings.map(f=><tr key={f.id}>
      <th scope="row"><Link id={'finding-row-'+f.id} to={findingLink(f.scanId,f.id)}
        state={back?{findingReturn:back,focusId:'finding-row-'+f.id}:undefined}>
        <strong>{f.ruleId}</strong> · {lookupRule(f.ruleId)?.name??f.message}</Link>
        <span className="ws-row-meta ws-mono ws-break">{f.fileName}:{f.line}</span>
      </th>
      <td><SeverityBars severity={f.severity} label /></td>
      <td>{f.repositoryName??'—'}</td>
      <td>{f.revision?<code title={f.revision}>{f.revision.slice(0,12)}</code>:'—'}</td>
      <td><span className="cs-review-label" data-review={f.status}>{reviewLabels[f.status]}</span></td>
    </tr>)}</tbody>
  </table></div>;
}

export function RecordedScans({scans,repositories,label='Scan history'}:{
  scans:Scan[];repositories:ReadonlyMap<string,string>;label?:string;
}) {
  return <div className="ws-table-frame"><table className="ws-dt cs-connected-scans-table" aria-label={label}>
    <thead><tr><th scope="col">Scan</th><th scope="col">Execution</th><th scope="col">Outcome</th><th scope="col">Coverage</th>
      <th scope="col">Revision</th><th scope="col">Duration</th><th scope="col">Started</th></tr></thead>
    <tbody>{scans.map(scan=><tr key={scan.id}>
      <th scope="row"><Link to={scanLink(scan.id)}><code>{scan.fileName}</code></Link>
        <span className="ws-row-meta">{scan.context?.repository??(scan.repositoryId?repositories.get(scan.repositoryId):undefined)??scanProfileLabel[scan.profile]}
          {scan.context&&' · '+scanReference(scan)}</span></th>
      <td>{executionLabel(scan)}</td><td><ScanStatus state={scanState(scan)} label={outcomeLabel(scan)} layout="inline" /></td>
      <td>{scan.filesChecked} {scan.filesChecked===1?'file':'files'}</td>
      <td data-field="revision">{scan.context?.headRevision?<code title={scan.context.headRevision}>{scan.context.headRevision.slice(0,12)}</code>:
        <code title={scan.sha256}>{scan.sha256.slice(0,12)}</code>}</td>
      <td data-field="duration">{durationLabel(scan)}</td><td><Time iso={scan.startedAt}/></td>
    </tr>)}</tbody>
  </table></div>;
}
