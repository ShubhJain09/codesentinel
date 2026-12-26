import type { DashboardOverview, Overview, OverviewRepository, Severity } from '../shared/types.ts';
import type { DB } from './db.ts';
import { fromRow, scanFields, visibleRepository, type ScanRow, type scanRecords } from './scan-records.ts';
import { check } from './security.ts';

const uniqueFindingCount = "COUNT(DISTINCT CASE WHEN f.fingerprint IS NULL OR (s.repositoryId IS NULL AND s.context IS NULL AND s.profile='uploaded')"+
  " THEN f.id ELSE json_array(COALESCE(json_extract(s.context,'$.repository'),s.repositoryId,s.profile),f.fingerprint) END)";
export const dateWindow=(days:number)=>{
  const day=86_400_000;
  const today=Math.floor(Date.now()/day)*day;
  return [new Date(today-(days-1)*day).toISOString(),new Date(today+day).toISOString()];
};

export function workspaceInsights(db:DB, recentScans:ReturnType<typeof scanRecords>['recentScans']) {
  function overview(workspaceId: string,allowed:string,user:string): Overview {
    const visibility=visibleRepository('s.repositoryId')+' AND (s.privateUserId IS NULL OR s.privateUserId=?)';
    const summary = db.prepare([
      'SELECT COUNT(*) AS scans,',
      "COUNT(CASE WHEN state='completed' THEN 1 END) AS completed,",
      "COUNT(CASE WHEN state IN ('failed','timed_out') THEN 1 END) AS failed",
      'FROM scans s WHERE workspaceId=? AND '+visibility,
    ].join(' ')).get(workspaceId,allowed,user) as Pick<Overview, 'scans' | 'completed' | 'failed'>;
    const findings = db.prepare([
      'SELECT COUNT(*) AS findings,',
      "COUNT(CASE WHEN f.status IN ('open','in_review') THEN 1 END) AS open",
      'FROM findings f JOIN scans s ON s.id=f.scanId WHERE s.workspaceId=? AND '+visibility,
    ].join(' ')).get(workspaceId,allowed,user) as Pick<Overview, 'findings' | 'open'>;
    const severity: Record<Severity,number>={critical:0,high:0,medium:0,low:0,info:0};
    for(const item of db.prepare('SELECT f.severity,COUNT(*) AS total FROM findings f JOIN scans s ON s.id=f.scanId WHERE s.workspaceId=? AND '+visibility+' GROUP BY f.severity').all(workspaceId,allowed,user)) {
      if(Object.hasOwn(severity,String(item.severity))) severity[item.severity as Severity]=Number(item.total);
    }
    const unique = Number(db.prepare([
      'SELECT '+uniqueFindingCount+' AS total',
      'FROM findings f JOIN scans s ON s.id=f.scanId WHERE s.workspaceId=? AND '+visibility,
    ].join(' ')).get(workspaceId,allowed,user)?.total);
    return {...summary,...findings,severity,unique,recent:recentScans(workspaceId,8,allowed,user)};
  }

  function dashboard(
    workspaceId: string, allowed: string, user: string, range: number, repositoryId: string | null,
  ): DashboardOverview {
    const dayMs = 86_400_000;
    const window=dateWindow(range);
    const first=Date.parse(window[0]!);
    const scope = [
      's.workspaceId=?', visibleRepository('s.repositoryId'), '(s.privateUserId IS NULL OR s.privateUserId=?)',
      's.startedAt>=? AND s.startedAt<?',
      ...(repositoryId ? ['s.repositoryId=?'] : []),
    ].join(' AND ');
    const params = [
      workspaceId, allowed, user, ...window,
      ...(repositoryId ? [repositoryId] : []),
    ];
    const visibleRepos = 'r.workspaceId=? AND '+visibleRepository('r.id');
    const repositoryCount = Number(db.prepare('SELECT COUNT(*) AS total FROM repositories r WHERE '+visibleRepos).get(workspaceId,allowed)?.total);
    const selected = db.prepare('SELECT r.id,r.name,r.kind FROM repositories r WHERE '+visibleRepos+
      (repositoryId?' AND r.id=?':'')+' ORDER BY r.name LIMIT 3').all(workspaceId,allowed,...(repositoryId?[repositoryId]:[])) as Omit<OverviewRepository,'latest'>[];
    if(repositoryId) check(selected.length===1,404,'Repository not found in this workspace.');

    const rollup = db.prepare([
      'SELECT COUNT(*) AS scans, COUNT(DISTINCT CASE',
      "WHEN s.state='completed' AND s.filesChecked>0 AND s.profile IN ('github-pr','sample-pr')",
      "THEN json_array(s.profile,json_extract(s.context,'$.repository'),json_extract(s.context,'$.number')) END) AS scannedPulls",
      'FROM scans s WHERE '+scope,
    ].join(' ')).get(...params) as Pick<DashboardOverview,'scans'|'scannedPulls'>;
    const buckets = db.prepare([
      "SELECT substr(s.startedAt,1,10) AS date,COUNT(*) AS started,COUNT(CASE WHEN s.state='completed' THEN 1 END) AS completed",
      'FROM scans s WHERE '+scope+' GROUP BY substr(s.startedAt,1,10)',
    ].join(' ')).all(...params) as DashboardOverview['days'];
    const byDate = new Map(buckets.map(item=>[item.date,item]));
    const days = Array.from({length:range},(_,i)=>{
      const date=new Date(first+i*dayMs).toISOString().slice(0,10);
      return byDate.get(date) ?? {date,started:0,completed:0};
    });

    const scanFindings=' FROM findings f JOIN scans s ON s.id=f.scanId WHERE '+scope;
    const needsReview="f.status IN ('open','in_review')";
    const counts = db.prepare('SELECT f.severity,COUNT(*) AS total,COUNT(CASE WHEN '+needsReview+' THEN 1 END) AS awaiting'+
      scanFindings+' GROUP BY f.severity').all(...params) as {severity:Severity;total:number;awaiting:number}[];
    const pendingSeverity: Record<Severity,number> = {critical:0,high:0,medium:0,low:0,info:0};
    for (const row of counts) if (Object.hasOwn(pendingSeverity,row.severity)) pendingSeverity[row.severity]=row.awaiting;
    const nextFinding = db.prepare('SELECT f.id,f.scanId,f.fileName'+scanFindings+
      " ORDER BY CASE WHEN "+needsReview+" THEN 0 ELSE 1 END, CASE f.severity"+
      " WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,"+
      ' s.startedAt DESC,f.line,f.id LIMIT 1').get(...params) as DashboardOverview['nextFinding']|undefined;
    const activityRows = (condition = '') => (db.prepare('SELECT '+scanFields+' FROM scans s WHERE '+scope+condition+
      ' ORDER BY s.startedAt DESC,s.id DESC LIMIT 6').all(...params) as ScanRow[]).map(fromRow);
    const latestRepositoryScan = db.prepare('SELECT '+scanFields+' FROM scans s WHERE s.workspaceId=? AND s.repositoryId=? AND '+
      visibleRepository('s.repositoryId')+' AND (s.privateUserId IS NULL OR s.privateUserId=?) ORDER BY s.startedAt DESC,s.id DESC LIMIT 1');
    return {
      ...rollup,days,repositoryCount,
      unique:Number(db.prepare('SELECT '+uniqueFindingCount+' AS total'+scanFindings).get(...params)?.total),
      findings:counts.reduce((total,row)=>total+row.total,0),
      awaiting:counts.reduce((total,row)=>total+row.awaiting,0),
      pendingSeverity,nextFinding:nextFinding??null,
      repositories:selected.map(repository=>{
        const latest=latestRepositoryScan.get(workspaceId,repository.id,allowed,user) as ScanRow|undefined;
        return {...repository,latest:latest?fromRow(latest):null};
      }),
      activity:{
        all:activityRows(),
        findings:activityRows(" AND s.outcome='findings'"),
        failed:activityRows(" AND s.state IN ('failed','timed_out')"),
      },
    };
  }

  return { overview, dashboard };
}
