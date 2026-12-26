CREATE TABLE IF NOT EXISTS accounts (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  workspace TEXT NOT NULL UNIQUE,
  terms TEXT NOT NULL,
  privacy TEXT NOT NULL,
  accepted_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('verify-email','two-factor','active')),
  proof TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS factor_counters (
  uid TEXT PRIMARY KEY,
  counter INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_limits (
  scope TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  PRIMARY KEY(scope,bucket)
);
CREATE INDEX IF NOT EXISTS rate_limits_expiry ON rate_limits(bucket);

-- Preview identities are bound to a Firebase UID and sign-in method. Keep suspended
-- identity bindings intact so another Firebase record cannot claim the workspace.
CREATE TABLE IF NOT EXISTS account_security (
  uid TEXT PRIMARY KEY REFERENCES accounts(uid),
  email TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL CHECK (provider IN ('password','google.com','github.com')),
  subject TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1)),
  factor TEXT,
  UNIQUE(provider,subject)
);
CREATE TABLE IF NOT EXISTS registration_drafts (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  username TEXT NOT NULL,
  terms TEXT NOT NULL,
  privacy TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS registration_drafts_expiry ON registration_drafts(expires);
CREATE TABLE IF NOT EXISTS factor_enrollments (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON UPDATE CASCADE ON DELETE CASCADE,
  sealed TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS factor_sessions (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON UPDATE CASCADE ON DELETE CASCADE
);
