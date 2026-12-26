import { Secret, TOTP } from "otpauth";
import { confirmed, type Identity, type Provider } from "./identity.ts";

type Value = string | number;
type Statement = {
  bind(...values: Value[]): Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
};
export type Database = {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
};
export type Stage = "verify-email" | "two-factor" | "active";
export type Receipt = {
  id: string;
  uid: string;
  state: Stage;
  proof: string;
  expires: number;
};
export type Account = {
  uid: string;
  email: string;
  name: string;
  username: string;
  workspace: string;
  terms: string;
  privacy: string;
  accepted_at: number;
};

export type BoundAccount = Account & {
  provider: Provider;
  subject: string;
  disabled: number;
  factor: string | null;
};
type Registration = {
  name: string;
  username: string;
  terms: string;
  privacy: string;
};
type Enrollment = { sealed: string; expires: number };
const totp = (secret: string) =>
  new TOTP({
    issuer: "CodeSentinel",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secret),
  });
function codeCounter(secret: string, code: unknown) {
  confirmed(
    typeof code === "string" && /^\d{6}$/.test(code),
    403,
    "Enter a six-digit authenticator code.",
  );
  const now = Date.now(),
    delta = totp(secret).validate({ token: code, window: 1, timestamp: now });
  confirmed(delta !== null, 403, "Invalid or already used authenticator code.");
  return Math.floor(now / 30_000) + delta;
}

export const machineTime = () => Math.floor(Date.now() / 1000);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const unhex = (value: string) =>
  Uint8Array.from(value.match(/../g) ?? [], (part) => parseInt(part, 16));
const hex = (value: Uint8Array) =>
  Array.from(value, (part) => part.toString(16).padStart(2, "0")).join("");
const random = (size: number) =>
  hex(crypto.getRandomValues(new Uint8Array(size)));
const digest = async (input: string) =>
  hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(input)),
    ),
  );
export const cookieName = "__Host-cs-pages-session";

export function getCookie(request: Request) {
  const cookies =
    request.headers
      .get("cookie")
      ?.split(";")
      .map((item) => item.trim()) ?? [];
  const values = cookies.filter((item) => item.startsWith(cookieName + "="));
  const value = values[0]?.slice(cookieName.length + 1);
  return values.length === 1 && value && /^[a-f0-9]{64}$/.test(value)
    ? value
    : "";
}
export function sessionCookie(value: string, age: number) {
  return (
    cookieName +
    "=" +
    value +
    "; Path=/; Max-Age=" +
    age +
    "; Secure; HttpOnly; SameSite=Strict"
  );
}

// Keep encrypted Firebase proofs in D1 and use an opaque cookie to look up the session.
export function openSessions(db: Database, secret: string) {
  confirmed(
    /^[a-f\d]{64}$/i.test(secret),
    503,
    "Sign-in is temporarily unavailable.",
  );
  const key = () =>
    crypto.subtle.importKey("raw", unhex(secret), "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
  const query = (sql: string, ...params: Value[]) =>
    db.prepare(sql).bind(...params);
  async function seal(token: string, id: string) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(id) },
      await key(),
      encoder.encode(token),
    );
    return hex(iv) + "." + hex(new Uint8Array(encrypted));
  }
  async function unseal(value: string, id: string) {
    const [iv, encrypted] = value.split(".");
    confirmed(iv && encrypted, 401, "Sign in again.");
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unhex(iv), additionalData: encoder.encode(id) },
      await key(),
      unhex(encrypted),
    );
    return decoder.decode(plaintext);
  }
  const account = (uid: string) =>
    query(
      `SELECT a.*,s.provider,s.subject,s.disabled,s.factor FROM accounts a
     INNER JOIN account_security s ON s.uid=a.uid WHERE a.uid=?`,
      uid,
    ).first<BoundAccount>();
  async function rate(scope: string, value: string, maximum: number) {
    const bucket = Math.floor(machineTime() / 300);
    const row = await query(
      `INSERT INTO rate_limits VALUES (?,?,1)
      ON CONFLICT(scope,bucket) DO UPDATE SET hits=hits+1 WHERE hits<? RETURNING hits`,
      scope + ":" + (await digest(value)),
      bucket,
      maximum,
    ).first<{ hits: number }>();
    confirmed(row, 429, "Too many attempts. Try again in a few minutes.");
  }
  return {
    token: (row: Receipt) => unseal(row.proof, row.id),
    async read(cookie: string) {
      return cookie
        ? query(
            "SELECT id,uid,state,proof,expires FROM sessions WHERE id=? AND expires>?",
            await digest(cookie),
            machineTime(),
          ).first<Receipt>()
        : null;
    },
    async issue(
      uid: string,
      token: string,
      state: Stage,
      expires: number,
      old?: Receipt,
      mfa = false,
    ) {
      const raw = random(32),
        id = await digest(raw),
        proof = await seal(token, id);
      const save = old
        ? query(
            "UPDATE sessions SET id=?,state=?,proof=?,expires=? WHERE id=? AND uid=? AND state=? AND expires>?",
            id,
            state,
            proof,
            expires,
            old.id,
            uid,
            old.state,
            machineTime(),
          )
        : query(
            "INSERT INTO sessions (id,uid,state,proof,expires) VALUES (?,?,?,?,?)",
            id,
            uid,
            state,
            proof,
            expires,
          );
      const result = mfa
        ? (
            await db.batch([
              save,
              query(
                "INSERT INTO factor_sessions SELECT id FROM sessions WHERE id=?",
                id,
              ),
            ])
          )[0]
        : await save.run();
      confirmed(
        result?.meta.changes === 1,
        401,
        "This verification challenge has expired.",
      );
      return sessionCookie(raw, Math.max(0, expires - machineTime()));
    },
    async hasFactorProof(row: Receipt) {
      return !!(await query(
        "SELECT session_id FROM factor_sessions WHERE session_id=?",
        row.id,
      ).first());
    },
    async drop(cookie: string) {
      if (cookie)
        await query(
          "DELETE FROM sessions WHERE id=?",
          await digest(cookie),
        ).run();
      return sessionCookie("", 0);
    },
    async prune() {
      await query(
        "DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE expires<=? LIMIT 40)",
        machineTime(),
      ).run();
      await query(
        "DELETE FROM rate_limits WHERE (scope,bucket) IN (SELECT scope,bucket FROM rate_limits WHERE bucket<? LIMIT 40)",
        Math.floor(machineTime() / 300) - 12,
      ).run();
      await query(
        "DELETE FROM registration_drafts WHERE uid IN (SELECT uid FROM registration_drafts WHERE expires<=? LIMIT 40)",
        machineTime(),
      ).run();
    },
    account,
    existing: (uid: string) =>
      query("SELECT uid FROM accounts WHERE uid=?", uid).first(),
    draft: (uid: string, email: string) =>
      query(
        "SELECT name,username,terms,privacy FROM registration_drafts WHERE uid=? AND email=? AND expires>?",
        uid,
        email,
        machineTime(),
      ).first<Registration>(),
    async saveDraft(uid: string, email: string, profile: Registration) {
      await query(
        `INSERT INTO registration_drafts VALUES (?,?,?,?,?,?,?) ON CONFLICT(uid)
        DO UPDATE SET email=excluded.email,name=excluded.name,username=excluded.username,
        terms=excluded.terms,privacy=excluded.privacy,expires=excluded.expires`,
        uid,
        email,
        profile.name,
        profile.username,
        profile.terms,
        profile.privacy,
        machineTime() + 86_400,
      ).run();
    },
    async createAccount(identity: Identity, profile: Registration) {
      const { uid, email, provider, subject } = identity;
      const workspace = "live_" + crypto.randomUUID();
      const result = await db.batch([
        query(
          `INSERT INTO accounts SELECT ?,?,?,?,?,?,?,?
          WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE email=?)
          AND NOT EXISTS (SELECT 1 FROM account_security WHERE provider=? AND subject=?)
          ON CONFLICT DO NOTHING`,
          uid,
          email,
          profile.name,
          profile.username,
          workspace,
          profile.terms,
          profile.privacy,
          machineTime(),
          email,
          provider,
          subject,
        ),
        query(
          `INSERT INTO account_security (uid,email,provider,subject) SELECT uid,?,?,? FROM accounts WHERE uid=? AND workspace=?`,
          email,
          provider,
          subject,
          uid,
          workspace,
        ),
        query(
          "DELETE FROM registration_drafts WHERE uid=? AND EXISTS (SELECT 1 FROM account_security WHERE uid=?)",
          uid,
          uid,
        ),
      ]);
      const entry = await account(uid);
      if (!entry) {
        const collision = await query(
          `SELECT uid FROM accounts WHERE email=?
          UNION SELECT uid FROM account_security WHERE provider=? AND subject=? LIMIT 1`,
          email,
          provider,
          subject,
        ).first();
        confirmed(
          !collision,
          403,
          "This identity is already associated with an account. Sign in with its original method.",
        );
      }
      confirmed(
        entry && (result[0]?.meta.changes === 1 || entry.email === email),
        409,
        "Choose a different username.",
      );
      return entry;
    },
    rate,
    async beginEnrollment(row: Receipt, email: string) {
      await rate("enroll", row.uid, 5);
      const secret = new Secret({ size: 20 }).base32;
      const sealed = await seal(secret, "enrollment:" + row.id);
      await query(
        `INSERT INTO factor_enrollments VALUES (?,?,?) ON CONFLICT(session_id)
        DO UPDATE SET sealed=excluded.sealed,expires=excluded.expires`,
        row.id,
        sealed,
        Math.min(machineTime() + 300, row.expires),
      ).run();
      const uri = totp(secret);
      uri.label = email;
      return { secret, uri: uri.toString() };
    },
    async enableFactor(row: Receipt, code: unknown) {
      await rate("factor", row.uid, 5);
      const now = machineTime();
      const enrollment = await query(
        "SELECT sealed,expires FROM factor_enrollments WHERE session_id=? AND expires>?",
        row.id,
        now,
      ).first<Enrollment>();
      confirmed(enrollment, 409, "Start authenticator setup again.");
      const secret = await unseal(enrollment.sealed, "enrollment:" + row.id);
      const counter = codeCounter(secret, code);
      const factor = await seal(secret, "factor:" + row.uid);
      const result = await db.batch([
        query(
          `UPDATE account_security SET factor=? WHERE uid=? AND factor IS NULL AND disabled=0 AND EXISTS (
          SELECT 1 FROM factor_enrollments e JOIN sessions s ON s.id=e.session_id
          WHERE e.session_id=? AND e.sealed=? AND e.expires>? AND s.expires>? AND s.state='active')`,
          factor,
          row.uid,
          row.id,
          enrollment.sealed,
          now,
          now,
        ),
        query(
          `INSERT INTO factor_counters (uid,counter) SELECT uid,? FROM account_security WHERE uid=? AND factor=?
          ON CONFLICT(uid) DO UPDATE SET counter=excluded.counter`,
          counter,
          row.uid,
          factor,
        ),
        query(
          "DELETE FROM factor_enrollments WHERE session_id=? AND sealed=?",
          row.id,
          enrollment.sealed,
        ),
      ]);
      confirmed(
        result[0]?.meta.changes === 1,
        409,
        "Start authenticator setup again.",
      );
    },
    async factor(uid: string, sealed: string, code: unknown) {
      await rate("factor", uid, 5);
      const counter = codeCounter(await unseal(sealed, "factor:" + uid), code);
      const result = await query(
        `INSERT INTO factor_counters VALUES (?,?) ON CONFLICT(uid)
        DO UPDATE SET counter=excluded.counter WHERE factor_counters.counter<excluded.counter`,
        uid,
        counter,
      ).run();
      confirmed(
        result.meta.changes === 1,
        403,
        "Invalid or already used authenticator code.",
      );
    },
  };
}
