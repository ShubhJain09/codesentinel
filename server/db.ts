import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AcademicAccount, Role, Workspace } from '../shared/types.ts';

export const id = () => 'live_' + randomUUID();
export const now = () => new Date().toISOString();
export const digest = (input: string | Buffer) => createHash('sha256').update(input).digest('hex');

// Open the SQLite workspace store and prepare its schema before handling requests.
export function openDatabase(filename: string) {
  if (filename !== ':memory:') mkdirSync(dirname(resolve(filename)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  if (filename !== ':memory:') chmodSync(filename, 0o600);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;');
  const current = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (current > 10) throw new Error('This database requires a newer service.');
  if (current === 0) {
    db.exec([
      'BEGIN IMMEDIATE;',
      'CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password TEXT NOT NULL, acceptedAt TEXT NOT NULL) STRICT;',
      'CREATE TABLE sessions (token TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL) STRICT;',
      "CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('personal','organization'))) STRICT;",
      "CREATE TABLE memberships (workspaceId TEXT NOT NULL REFERENCES workspaces(id), userId TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL CHECK(role IN ('owner','admin','member')), PRIMARY KEY(workspaceId,userId)) STRICT;",
      'CREATE TABLE repositories (id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL COLLATE NOCASE, kind TEXT NOT NULL, UNIQUE(workspaceId,name), UNIQUE(workspaceId,id)) STRICT;',
      'CREATE TABLE scans (id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL REFERENCES workspaces(id), repositoryId TEXT, actorId TEXT NOT NULL REFERENCES users(id), scanKey TEXT NOT NULL, requestHash TEXT NOT NULL, language TEXT NOT NULL, fileName TEXT NOT NULL, sha256 TEXT NOT NULL, profile TEXT NOT NULL, state TEXT NOT NULL, outcome TEXT, filesChecked INTEGER NOT NULL, findingsCount INTEGER NOT NULL, rulesDigest TEXT NOT NULL, engineVersion TEXT NOT NULL, startedAt TEXT NOT NULL, finishedAt TEXT, failure TEXT, source TEXT NOT NULL, UNIQUE(workspaceId,actorId,scanKey), FOREIGN KEY(workspaceId,repositoryId) REFERENCES repositories(workspaceId,id)) STRICT;',
      "CREATE TABLE findings (id TEXT PRIMARY KEY, scanId TEXT NOT NULL REFERENCES scans(id), ruleId TEXT NOT NULL, severity TEXT NOT NULL, fileName TEXT NOT NULL, line INTEGER NOT NULL, evidence TEXT NOT NULL, message TEXT NOT NULL, guidance TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', reviewVersion INTEGER NOT NULL DEFAULT 0) STRICT;",
      'CREATE TABLE reviews (findingId TEXT NOT NULL REFERENCES findings(id), version INTEGER NOT NULL, userId TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL, rationale TEXT NOT NULL, createdAt TEXT NOT NULL, PRIMARY KEY(findingId,version)) STRICT;',
      'CREATE TABLE working_copies (id TEXT PRIMARY KEY, scanId TEXT NOT NULL REFERENCES scans(id), userId TEXT NOT NULL REFERENCES users(id), source TEXT NOT NULL, version INTEGER NOT NULL, updatedAt TEXT NOT NULL, UNIQUE(scanId,userId)) STRICT;',
      'CREATE INDEX membership_user ON memberships(userId);',
      'CREATE INDEX scans_workspace_time ON scans(workspaceId,startedAt DESC);',
      'CREATE INDEX scan_findings ON findings(scanId);',
      'PRAGMA user_version=1;',
      'COMMIT;',
    ].join('\n'));
  }
  if (current < 2) {
    transaction(db, () => db.exec([
      'ALTER TABLE scans ADD COLUMN context TEXT;',
      'ALTER TABLE scans ADD COLUMN parentScanId TEXT REFERENCES scans(id);',
      'ALTER TABLE scans ADD COLUMN durationMs INTEGER;',
      'ALTER TABLE findings ADD COLUMN fingerprint TEXT;',
      'CREATE INDEX findings_fingerprint ON findings(fingerprint);',
      'PRAGMA user_version=2;',
    ].join('\n')));
  }
  if (current < 3) {
    transaction(db, () => db.exec([
      "ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE users ADD COLUMN github TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE users ADD COLUMN birthDate TEXT NOT NULL DEFAULT '';",
      'ALTER TABLE users ADD COLUMN mustChange INTEGER NOT NULL DEFAULT 0 CHECK (mustChange IN (0,1));',
      'ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1));',
      'ALTER TABLE users ADD COLUMN managedBy TEXT REFERENCES workspaces(id);',
      'CREATE TABLE privileged_audit (id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL REFERENCES workspaces(id), actorId TEXT NOT NULL REFERENCES users(id), subjectId TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL, at TEXT NOT NULL) STRICT;',
      'CREATE INDEX privileged_audit_workspace ON privileged_audit(workspaceId,at DESC);',
      'PRAGMA user_version=3;',
    ].join('\n')));
  }
  if (current < 4) {
    transaction(db, () => db.exec([
      'CREATE TABLE checkpoint_versions (copyId TEXT NOT NULL REFERENCES working_copies(id) ON DELETE CASCADE, version INTEGER NOT NULL, source TEXT NOT NULL, updatedAt TEXT NOT NULL, PRIMARY KEY(copyId,version)) STRICT;',
      'INSERT INTO checkpoint_versions SELECT id,version,source,updatedAt FROM working_copies;',
      'PRAGMA user_version=4;',
    ].join('\n')));
  }
  if(current<5) {
    transaction(db,()=>db.exec([
      'ALTER TABLE users ADD COLUMN emailVerifiedAt TEXT;',
      'ALTER TABLE users ADD COLUMN emailRequired INTEGER NOT NULL DEFAULT 0;',
      'ALTER TABLE users ADD COLUMN totpSecret TEXT;',
      'ALTER TABLE users ADD COLUMN totpLast INTEGER NOT NULL DEFAULT -1;',
      'ALTER TABLE sessions ADD COLUMN id TEXT;',
      'ALTER TABLE sessions ADD COLUMN created INTEGER;',
      'ALTER TABLE sessions ADD COLUMN reauth INTEGER NOT NULL DEFAULT 0;',
      "UPDATE sessions SET id=lower(hex(randomblob(16))), created=expires-43200000;",
      'CREATE UNIQUE INDEX sessions_public_id ON sessions(id);',
      'CREATE INDEX sessions_user_idx ON sessions(userId);',
      'CREATE TABLE oauth_identities (provider TEXT NOT NULL, subject TEXT NOT NULL, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(provider,subject), UNIQUE(userId,provider)) STRICT;',
      'CREATE TABLE auth_tokens (token TEXT PRIMARY KEY, kind TEXT NOT NULL, userId TEXT REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL, data TEXT NOT NULL) STRICT;',
      'CREATE INDEX auth_tokens_user_idx ON auth_tokens(userId,kind);',
      'CREATE TABLE recovery_codes (userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, code TEXT NOT NULL, PRIMARY KEY(userId,code)) STRICT;',
      'CREATE TABLE account_events (id INTEGER PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, action TEXT NOT NULL, at TEXT NOT NULL) STRICT;',
      'CREATE INDEX account_events_user_idx ON account_events(userId,id DESC);',
      'CREATE TABLE policy_acceptances (userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, terms TEXT NOT NULL, privacy TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(userId,terms,privacy)) STRICT;',
      "INSERT INTO policy_acceptances SELECT id,'legacy-unversioned','legacy-unversioned',acceptedAt FROM users WHERE acceptedAt<>'';",
      'PRAGMA user_version=5;',
    ].join('\n')));
  }
  if(current<6) {
    transaction(db,()=>db.exec([
      'CREATE TABLE studio_executions (id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL REFERENCES workspaces(id), userId TEXT NOT NULL REFERENCES users(id), scanId TEXT NOT NULL REFERENCES scans(id), version INTEGER NOT NULL, sourceHash TEXT NOT NULL, language TEXT NOT NULL, action TEXT NOT NULL, status TEXT NOT NULL, startedAt TEXT NOT NULL, finishedAt TEXT, exitCode INTEGER, durationMs INTEGER, stdout TEXT NOT NULL DEFAULT \'\', stderr TEXT NOT NULL DEFAULT \'\', truncated INTEGER NOT NULL DEFAULT 0, proposalId TEXT, proposalSource TEXT) STRICT;',
      'CREATE INDEX studio_execution_scope ON studio_executions(workspaceId,userId,scanId,startedAt DESC);',
      'PRAGMA user_version=6;',
    ].join('\n')));
  }
  if(current<7) {
    transaction(db,()=>db.exec([
      "ALTER TABLE users ADD COLUMN onboardingRequired INTEGER NOT NULL DEFAULT 0 CHECK(onboardingRequired IN(0,1));",
      "ALTER TABLE users ADD COLUMN profileCompletedAt TEXT;",
      "ALTER TABLE users ADD COLUMN phone TEXT;",
      "ALTER TABLE users ADD COLUMN phoneVerifiedAt TEXT;",
      "CREATE TABLE email_codes (userId TEXT REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('verify','reset')), email TEXT NOT NULL, proof TEXT NOT NULL, expires INTEGER NOT NULL, sentAt INTEGER NOT NULL, attempts INTEGER NOT NULL, PRIMARY KEY(userId,kind)) STRICT;",
      "CREATE TABLE phone_challenges (userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, phone TEXT NOT NULL, nonce TEXT NOT NULL, providerId TEXT, mode TEXT NOT NULL, expires INTEGER NOT NULL, sentAt INTEGER NOT NULL, attempts INTEGER NOT NULL) STRICT;",
      "CREATE TABLE phone_requests (userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, phoneHash TEXT NOT NULL, at INTEGER NOT NULL) STRICT;",
      "CREATE INDEX phone_requests_time ON phone_requests(at);",
      "PRAGMA user_version=7;",
    ].join('\n')));
  }
  if(current<8) {
    transaction(db,()=>db.exec([
      'CREATE TABLE github_app_grants (workspaceId TEXT NOT NULL, userId TEXT NOT NULL, generation TEXT NOT NULL, sealed TEXT, login TEXT NOT NULL, PRIMARY KEY(workspaceId,userId), FOREIGN KEY(workspaceId,userId) REFERENCES memberships(workspaceId,userId) ON DELETE CASCADE) STRICT;',
      'CREATE TABLE github_app_flows (stateHash TEXT PRIMARY KEY, userId TEXT NOT NULL, workspaceId TEXT NOT NULL, sessionHash TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE, browserHash TEXT NOT NULL, verifier TEXT NOT NULL, expires INTEGER NOT NULL, claimed INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(workspaceId,userId) REFERENCES memberships(workspaceId,userId) ON DELETE CASCADE) STRICT;',
      'CREATE INDEX github_app_flows_expiry ON github_app_flows(expires);',
      'CREATE TABLE github_app_repositories (repositoryId TEXT PRIMARY KEY REFERENCES repositories(id) ON DELETE CASCADE, remoteId INTEGER NOT NULL, installation INTEGER NOT NULL) STRICT;',
      'PRAGMA user_version=8;',
    ].join('\n')));
  }
  if(current<9) {
    transaction(db,()=>db.exec([
      'ALTER TABLE scans ADD COLUMN privateUserId TEXT REFERENCES users(id);',
      'CREATE INDEX private_scan_owner ON scans(workspaceId,privateUserId);',
      'CREATE TABLE prepush_reviews (id TEXT PRIMARY KEY,workspaceId TEXT NOT NULL,userId TEXT NOT NULL,input TEXT NOT NULL,createdAt TEXT NOT NULL,FOREIGN KEY(workspaceId,userId) REFERENCES memberships(workspaceId,userId) ON DELETE CASCADE) STRICT;',
      'CREATE INDEX prepush_reviews_scope ON prepush_reviews(workspaceId,userId,createdAt);',
      'CREATE TABLE prepush_review_scans (reviewId TEXT NOT NULL REFERENCES prepush_reviews(id) ON DELETE CASCADE,path TEXT NOT NULL,scanId TEXT NOT NULL REFERENCES scans(id),PRIMARY KEY(reviewId,path)) STRICT;',
      'CREATE TABLE prepush_marks (reviewId TEXT NOT NULL REFERENCES prepush_reviews(id) ON DELETE CASCADE,path TEXT NOT NULL,reviewedHash TEXT NOT NULL,PRIMARY KEY(reviewId,path)) STRICT;',
      'CREATE TABLE prepush_proposals (id TEXT PRIMARY KEY,reviewId TEXT NOT NULL REFERENCES prepush_reviews(id) ON DELETE CASCADE,scanId TEXT NOT NULL REFERENCES scans(id),path TEXT NOT NULL,version INTEGER NOT NULL,sourceHash TEXT NOT NULL,source TEXT NOT NULL,createdAt INTEGER NOT NULL) STRICT;',
      'CREATE TABLE prepush_publications (id TEXT PRIMARY KEY,reviewId TEXT NOT NULL REFERENCES prepush_reviews(id) ON DELETE CASCADE,repository TEXT NOT NULL,branch TEXT NOT NULL,digest TEXT NOT NULL,state TEXT NOT NULL,payload TEXT NOT NULL,result TEXT,createdAt INTEGER NOT NULL) STRICT;',
      'CREATE INDEX prepush_active_publication ON prepush_publications(repository COLLATE NOCASE,branch,state);',
      'PRAGMA user_version=9;',
    ].join('\n')));
  }
  if(current<10) {
    transaction(db,()=>db.exec([
      'CREATE TABLE contribution_drafts (id TEXT PRIMARY KEY,workspaceId TEXT NOT NULL,userId TEXT NOT NULL,version INTEGER NOT NULL,payload TEXT NOT NULL,updatedAt TEXT NOT NULL,FOREIGN KEY(workspaceId) REFERENCES workspaces(id),FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE) STRICT;',
      'CREATE INDEX contribution_scope ON contribution_drafts(workspaceId,userId,updatedAt);',
      'CREATE TABLE contribution_publications (id TEXT PRIMARY KEY,draftId TEXT NOT NULL REFERENCES contribution_drafts(id) ON DELETE CASCADE,version INTEGER NOT NULL,fingerprint TEXT NOT NULL,state TEXT NOT NULL,payload TEXT NOT NULL,result TEXT,createdAt INTEGER NOT NULL,attemptedAt INTEGER) STRICT;',
      "CREATE UNIQUE INDEX contribution_active_write ON contribution_publications(fingerprint) WHERE state IN ('sending','uncertain','published');",
      'CREATE INDEX contribution_history ON contribution_publications(draftId,createdAt);',
      'PRAGMA user_version=10;',
    ].join('\n')));
  }
  db.prepare("UPDATE contribution_publications SET state='uncertain' WHERE state='sending'").run();
  db.prepare("UPDATE prepush_publications SET state='uncertain',result=? WHERE state='publishing'").run(JSON.stringify({
    message:'The service stopped before confirming the outcome. Inspect the GitHub branch and commit history before further action.',
  }));
  db.prepare("UPDATE studio_executions SET status='unavailable',finishedAt=?,stderr='The service restarted before execution could be confirmed.' WHERE status='running'").run(now());
  db.prepare("UPDATE scans SET state='failed', finishedAt=?, failure='The service restarted during this scan. Start a new scan to retry.' WHERE state='scanning'").run(now());
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
  return db;
}
export type DB = ReturnType<typeof openDatabase>;

// Apply related database changes together or roll them back if an error occurs.
export function transaction<T>(db: DB, operation: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function accountFor(db: DB, token: string | undefined): AcademicAccount | null {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const row=db.prepare([
    'SELECT u.id,u.email,u.username,u.name,u.bio,u.github,u.avatar,u.birthDate,u.mustChange,u.managedBy',
    'FROM users u JOIN sessions s ON s.userId=u.id WHERE s.token=? AND s.expires>? AND u.disabled=0 AND (u.emailRequired=0 OR u.emailVerifiedAt IS NOT NULL)',
  ].join(' ')).get(digest(token),Date.now()) as (Omit<AcademicAccount,'mustChange'|'managed'> & {mustChange:number;managedBy:string|null})|undefined;
  if(!row) return null;
  const {mustChange,managedBy,...profile}=row;
  return {...profile,mustChange:mustChange===1,managed:!!managedBy};
}

export function issueSession(db: DB, userId: string) {
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
  const time=Date.now();
  db.prepare('INSERT INTO sessions (token,userId,expires,id,created,reauth) VALUES (?,?,?,?,?,?)')
    .run(digest(token),userId,time+12*3600_000,randomBytes(16).toString('hex'),time,time);
  return token;
}

export function workspaceList(db: DB, userId: string) {
  return db.prepare("SELECT w.*,m.role FROM workspaces w JOIN memberships m ON m.workspaceId=w.id WHERE m.userId=? ORDER BY w.kind='personal' DESC,w.name,w.id")
    .all(userId) as Workspace[];
}

export function createWorkspace(db: DB, userId: string, name: string, kind: Workspace['kind']): Workspace {
  const workspaceId = id();
  const role: Role = 'owner';
  db.prepare('INSERT INTO workspaces VALUES (?,?,?)').run(workspaceId, name, kind);
  db.prepare('INSERT INTO memberships VALUES (?,?,?)').run(workspaceId, userId, role);
  return { id: workspaceId, name, kind, role };
}
