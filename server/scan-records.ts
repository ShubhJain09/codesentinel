import type { Finding, Scan, ScanContext, WorkingCopy } from '../shared/types.ts';
import { id, now, type DB } from './db.ts';
import { redact } from './scanner.ts';
import { check } from './security.ts';

export const scanFields = 'id,repositoryId,language,fileName,sha256,profile,state,outcome,filesChecked,findingsCount,rulesDigest,engineVersion,startedAt,finishedAt,failure,context,parentScanId,durationMs';
export type ScanRow = Omit<Scan,'context'> & {context:string|null};
export const fromRow = (row: ScanRow): Scan => ({...row,context:row.context ? JSON.parse(row.context) as ScanContext : null});
export const visibleRepository=(column:string)=>
  '(NOT EXISTS(SELECT 1 FROM github_app_repositories a WHERE a.repositoryId='+column+') OR '+column+' IN (SELECT value FROM json_each(?)))';

export function scanRecords(db:DB) {
  const recentScans = (workspaceId:string, limit:number, allowed:string, user:string, repository?:string, window:string[]=[]) => (db.prepare(
    'SELECT '+scanFields+' FROM scans WHERE workspaceId=? AND '+visibleRepository('scans.repositoryId')+
    ' AND (privateUserId IS NULL OR privateUserId=?)'+(repository?' AND repositoryId=?':'')+(window.length?' AND startedAt>=? AND startedAt<?':'')+' ORDER BY startedAt DESC,id DESC LIMIT ?')
    .all(workspaceId,allowed,user,...(repository?[repository]:[]),...window,limit) as ScanRow[]).map(fromRow);
  function scanRow(workspaceId: string, scanId: string) {
    const scan = db.prepare('SELECT ' + scanFields + ' FROM scans WHERE workspaceId=? AND id=?')
      .get(workspaceId, scanId) as ScanRow | undefined;
    check(scan, 404, 'Scan not found.');
    return fromRow(scan);
  }

  const scanSource=(workspaceId:string,scanId:string)=>String(db.prepare('SELECT source FROM scans WHERE workspaceId=? AND id=?')
    .get(workspaceId,scanId)!.source);
  const workingCopy=(scanId:string,userId:string)=>db.prepare('SELECT id,scanId,source,version,updatedAt FROM working_copies WHERE scanId=? AND userId=?')
    .get(scanId,userId) as WorkingCopy|undefined;
  function checkpoint(scanId:string,userId:string,source:string,current:WorkingCopy|undefined):WorkingCopy {
    const copy={id:current?.id??id(),scanId,source:redact(source),version:(current?.version??0)+1,updatedAt:now()};
    db.prepare([
      'INSERT INTO working_copies VALUES (?,?,?,?,?,?)',
      'ON CONFLICT(scanId,userId) DO UPDATE SET source=excluded.source,version=excluded.version,updatedAt=excluded.updatedAt',
    ].join(' ')).run(copy.id,copy.scanId,userId,copy.source,copy.version,copy.updatedAt);
    db.prepare('INSERT INTO checkpoint_versions VALUES (?,?,?,?)').run(copy.id,copy.version,copy.source,copy.updatedAt);
    db.prepare('DELETE FROM checkpoint_versions WHERE copyId=? AND version<=?').run(copy.id,copy.version-25);
    return copy;
  }
  function copyVersion(value:unknown) {
    check(typeof value==='number'&&Number.isSafeInteger(value)&&value>=0,400,'A working-copy version is required.');
    return value;
  }

  function scanDetail(workspaceId: string, scanId: string) {
    const scan = scanRow(workspaceId, scanId);
    const source=scanSource(workspaceId,scanId);
    const findings = db.prepare('SELECT id,ruleId,severity,fileName,line,evidence,message,guidance,status,reviewVersion,fingerprint FROM findings WHERE scanId=? ORDER BY line,ruleId,id')
      .all(scanId) as Finding[];
    return { scan, source, findings };
  }

  function findingRow(workspaceId: string, findingId: string) {
    const finding = db.prepare('SELECT f.* FROM findings f JOIN scans s ON s.id=f.scanId WHERE s.workspaceId=? AND f.id=?')
      .get(workspaceId, findingId) as (Finding & {scanId: string}) | undefined;
    check(finding, 404, 'Finding not found.');
    return finding;
  }

  return { recentScans, scanRow, scanSource, workingCopy, checkpoint, copyVersion, scanDetail, findingRow };
}
