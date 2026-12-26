import { policies } from "../../shared/policy.ts";
import type { AcademicSession, Workspace } from "../../shared/types.ts";
import {
  confirmed,
  firebaseCall,
  normalizedEmail,
  RequestError,
  verifyCurrentFirebase,
  webConfig,
  type Identity,
  type WebConfig,
} from "./identity.ts";
import {
  getCookie,
  machineTime,
  openSessions,
  type BoundAccount,
  type Database,
  type Receipt,
} from "./sessions.ts";

export type Env = {
  CS_PAGES_DB: Database;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  CS_PAGES_FIREBASE_WEB?: string;
  CS_PAGES_ORIGIN?: string;
  CS_PAGES_LOCAL?: string;
  CS_PAGES_SESSION_KEY?: string;
};
const prefix = "/api/academic/v1";
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const respond = (data: unknown, status = 200, cookie?: string) =>
  Response.json(data, {
    status,
    headers: { ...headers, ...(cookie ? { "Set-Cookie": cookie } : {}) },
  });

function profile(input: Record<string, unknown>) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const username =
    typeof input.username === "string"
      ? input.username.trim().toLowerCase()
      : "";
  confirmed(
    name.length > 0 &&
      name.length <= 80 &&
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(username) &&
      username.length >= 3 &&
      username.length <= 39,
    400,
    "Enter a display name and a valid username.",
  );
  confirmed(
    input.accepted === true &&
      input.termsVersion === policies.terms &&
      input.privacyVersion === policies.privacy,
    400,
    "Acknowledge the current terms and privacy notice.",
  );
  return { name, username, ...policies };
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  confirmed(
    request.headers.get("content-type")?.split(";")[0] === "application/json",
    415,
    "Send a JSON request.",
  );
  const stream = request.body?.getReader();
  confirmed(stream, 400, "Send a JSON object.");
  const chunks = new TextDecoder();
  let content = "",
    length = 0;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    length += value.byteLength;
    if (length > 20_000) {
      await stream.cancel();
      throw new RequestError(413, "This request is too large.");
    }
    content += chunks.decode(value, { stream: true });
  }
  try {
    const value: unknown = JSON.parse(content + chunks.decode());
    if (value && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    /* Report invalid JSON without retaining the request. */
  }
  throw new RequestError(400, "Send a JSON object.");
}

function sameIdentity(account: BoundAccount, identity: Identity) {
  return (
    identity.verified &&
    !account.disabled &&
    account.email === identity.email &&
    account.provider === identity.provider &&
    account.subject === identity.subject
  );
}
function snapshot(
  web: WebConfig,
  account?: BoundAccount,
  stage?: AcademicSession["authStep"],
): AcademicSession {
  const workspaces: Workspace[] = account
    ? [
        {
          id: account.workspace,
          name: "Personal workspace",
          kind: "personal",
          role: "owner",
        },
      ]
    : [];
  return {
    account: account
      ? {
          id: account.uid,
          email: account.email,
          name: account.name,
          username: account.username,
        }
      : null,
    workspaces,
    detective: "rules",
    registration: "open",
    security: {
      google: web.google,
      github: web.github,
      email: true,
      totp: true,
      firebaseLive: true,
      policies,
    },
    ...(stage ? { authStep: stage } : {}),
    ...(account ? { authenticatorEnabled: !!account.factor } : {}),
  };
}

// No Admin SDK key or Firestore access is needed for this limited Pages workspace.
// Verify identity, issue sessions and provision personal workspaces in the limited Pages preview.
async function route(
  request: Request,
  env: Env,
  verify = verifyCurrentFirebase,
  firebase = firebaseCall,
) {
  const url = new URL(request.url);
  confirmed(
    url.pathname === prefix || url.pathname.startsWith(prefix + "/"),
    404,
    "Endpoint not found.",
  );
  const path = url.pathname.slice(prefix.length);
  const method = request.method;
  const local =
    env.CS_PAGES_LOCAL === "1" &&
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(url.hostname);
  confirmed(
    url.origin === env.CS_PAGES_ORIGIN && (local || url.protocol === "https:"),
    421,
    "Use the configured workspace origin.",
  );
  confirmed(
    method === "GET" ||
      (method === "POST" && request.headers.get("origin") === url.origin),
    403,
    "Use this workspace’s origin.",
  );
  const web = webConfig(env.CS_PAGES_FIREBASE_WEB);
  confirmed(
    env.CS_PAGES_DB && env.CS_PAGES_SESSION_KEY,
    503,
    "The connected preview is temporarily unavailable.",
  );
  const sessions = openSessions(env.CS_PAGES_DB, env.CS_PAGES_SESSION_KEY);
  const cookie = getCookie(request);
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const readSession = () => sessions.read(cookie);
  const currentProof = async (row: Receipt) => {
    const token = await sessions.token(row);
    const identity = await verify(web, token, false);
    confirmed(identity.uid === row.uid, 401, "Sign in again.");
    return { token, identity };
  };
  async function sendVerification(token: string) {
    await firebase(web, "sendOobCode", {
      requestType: "VERIFY_EMAIL",
      idToken: token,
      continueUrl: url.origin + "/signin",
    });
  }

  if (method === "GET" && path === "/firebase/web-config") return respond(web);
  if (method === "POST" && (path === "/logout" || path === "/factor/cancel"))
    return respond(snapshot(web), 200, await sessions.drop(cookie));
  if (method === "POST" && path === "/firebase/recovery") {
    const email = normalizedEmail((await readJson(request)).email);
    await sessions.rate(
      "recovery-ip",
      request.headers.get("cf-connecting-ip") ?? "unknown",
      12,
    );
    await sessions.rate("recovery", email, 3);
    await firebase(web, "sendOobCode", {
      requestType: "PASSWORD_RESET",
      email,
      continueUrl: url.origin + "/signin",
    }).catch((error) => {
      if (!(error instanceof RequestError) || error.status !== 401) throw error;
    });
    return respond({ sent: true });
  }

  if (
    method === "POST" &&
    (path === "/firebase/verification" ||
      path === "/firebase/verification-pending")
  ) {
    const row = path.endsWith("-pending") ? await readSession() : null;
    let token: string, identity: Identity;
    if (row?.state === "verify-email")
      ({ token, identity } = await currentProof(row));
    else {
      const proof = (await readJson(request)).idToken;
      confirmed(
        typeof proof === "string" && proof.length <= 16_000,
        400,
        "Confirm your provider account again.",
      );
      token = proof;
      identity = await verify(web, token, true);
    }
    confirmed(
      !identity.verified,
      403,
      "Email verification is unavailable for this identity.",
    );
    await sessions.rate("verify", identity.uid, 3);
    await sendVerification(token);
    return respond({ sent: true });
  }

  if (
    method === "POST" &&
    [
      "/register",
      "/firebase/password",
      "/firebase/exchange",
      "/firebase/signup",
    ].includes(path)
  ) {
    const data = await readJson(request);
    await sessions.rate("login-ip", ip, 30);
    await sessions.prune();
    const register = path === "/register" || path === "/firebase/signup";
    const submitted = register ? profile(data) : undefined;
    if (register) await sessions.rate("registration-ip", ip, 8);
    let proof = data.idToken;
    if (path === "/register" || path === "/firebase/password") {
      const email = normalizedEmail(data.email);
      await sessions.rate(
        register ? "register-email" : "login-email",
        email,
        register ? 3 : 8,
      );
      const password = data.password;
      confirmed(
        typeof password === "string" &&
          password.length >= (register ? 12 : 1) &&
          password.length <= 128,
        400,
        "Enter a valid password.",
      );
      const fields = { email, password, returnSecureToken: true };
      const response = register
        ? await firebase(web, "signUp", fields).catch((error) => {
            if (error instanceof RequestError && error.status === 409)
              return firebase(web, "signInWithPassword", fields);
            throw error;
          })
        : await firebase(web, "signInWithPassword", fields);
      proof = response.idToken;
    }
    confirmed(
      typeof proof === "string" && proof.length <= 16_000,
      400,
      "Confirm your Firebase identity.",
    );
    const identity = await verify(web, proof, true);
    if (path === "/register" || path === "/firebase/password")
      confirmed(
        identity.provider === "password" &&
          identity.email === normalizedEmail(data.email),
        403,
        "Firebase password identity could not be confirmed.",
      );
    let account = await sessions.account(identity.uid);
    if (account)
      confirmed(
        sameIdentity(account, identity),
        403,
        "Sign in with the original method for this account.",
      );
    else
      confirmed(
        !(await sessions.existing(identity.uid)),
        403,
        "This workspace still requires its existing account security.",
      );
    if (!identity.verified) {
      confirmed(
        path === "/register" || path === "/firebase/password",
        403,
        "Verify your email before creating a workspace.",
      );
      if (path === "/register" && submitted)
        await sessions.saveDraft(identity.uid, identity.email, submitted);
      await sessions.drop(cookie);
      return respond(
        snapshot(web, undefined, "verify-email"),
        register ? 201 : 200,
        await sessions.issue(
          identity.uid,
          proof,
          "verify-email",
          Math.min(machineTime() + 900, identity.expires),
        ),
      );
    }
    if (!account) {
      const draft =
        identity.provider === "password"
          ? await sessions.draft(identity.uid, identity.email)
          : null;
      const accepted =
        submitted ??
        (draft?.terms === policies.terms && draft.privacy === policies.privacy
          ? draft
          : undefined);
      if (!accepted)
        return respond({ ...snapshot(web), registrationRequired: true });
      await sessions.rate("registration-uid", identity.uid, 4);
      account = await sessions.createAccount(identity, accepted);
      confirmed(
        sameIdentity(account, identity),
        403,
        "Sign in with the original method for this account.",
      );
    }
    await sessions.drop(cookie);
    const factor = !!account.factor;
    return respond(
      snapshot(
        web,
        factor ? undefined : account,
        factor ? "two-factor" : undefined,
      ),
      200,
      await sessions.issue(
        identity.uid,
        proof,
        factor ? "two-factor" : "active",
        factor
          ? Math.min(machineTime() + 300, identity.expires)
          : identity.expires,
      ),
    );
  }

  if (method === "POST" && path === "/factor/login") {
    const row = await readSession();
    confirmed(
      row?.state === "two-factor",
      401,
      "Start sign-in again before entering a code.",
    );
    const { token, identity } = await currentProof(row);
    const entry = await sessions.account(row.uid);
    confirmed(
      entry?.factor && sameIdentity(entry, identity),
      403,
      "Your workspace access is unavailable.",
    );
    await sessions.factor(
      row.uid,
      entry.factor,
      (await readJson(request)).code,
    );
    return respond(
      snapshot(web, entry),
      200,
      await sessions.issue(
        row.uid,
        token,
        "active",
        identity.expires,
        row,
        true,
      ),
    );
  }

  const row = await readSession();
  let authenticated:
    { account: BoundAccount; token: string; identity: Identity } | undefined;
  if (row?.state === "active") {
    try {
      const { identity, token } = await currentProof(row);
      const entry = await sessions.account(row.uid);
      confirmed(
        entry &&
          sameIdentity(entry, identity) &&
          (!entry.factor || (await sessions.hasFactorProof(row))),
        401,
        "Your workspace access has ended.",
      );
      if (await readSession())
        authenticated = { account: entry, token, identity };
    } catch (error) {
      if (!(error instanceof RequestError) || error.status !== 401) throw error;
      const cleared = await sessions.drop(cookie);
      return path === "/session"
        ? respond(snapshot(web), 200, cleared)
        : respond({ error: "Your session has ended." }, 401, cleared);
    }
  }
  const account = authenticated?.account;
  if (method === "GET" && path === "/session")
    return respond(
      snapshot(
        web,
        account ?? undefined,
        row && row.state !== "active" ? row.state : undefined,
      ),
    );
  confirmed(account, 401, "Sign in to access the connected workspace.");
  if (
    method === "POST" &&
    (path === "/account/security/totp/enroll" ||
      path === "/account/security/totp/enable")
  ) {
    confirmed(
      authenticated && row,
      401,
      "Sign in to manage your authenticator.",
    );
    confirmed(!account.factor, 409, "An authenticator is already enabled.");
    confirmed(
      machineTime() - authenticated.identity.authTime <= 300,
      403,
      "Sign out and sign in again before setting up an authenticator.",
    );
    if (path.endsWith("/enroll"))
      return respond(await sessions.beginEnrollment(row, account.email));
    await sessions.enableFactor(row, (await readJson(request)).code);
    const enabled = await sessions.account(account.uid);
    confirmed(enabled?.factor, 409, "Start authenticator setup again.");
    const activated = await sessions.issue(
      account.uid,
      authenticated.token,
      "active",
      authenticated.identity.expires,
      row,
      true,
    );
    return respond(snapshot(web, enabled), 200, activated);
  }

  if (
    method === "GET" &&
    path === "/workspaces/" + account.workspace + "/personal"
  )
    return respond({
      id: account.workspace,
      name: "Personal workspace",
      createdAt: new Date(account.accepted_at * 1_000).toISOString(),
    });
  if (
    path.startsWith("/workspaces/") &&
    !path.startsWith("/workspaces/" + account.workspace + "/")
  )
    return respond({ error: "Workspace not found." }, 404);
  // Organization administration, platform administration, scanner, Studio and publication stay closed.
  return respond(
    { error: "This operation is unavailable in the connected Pages preview." },
    404,
  );
}

export function pagesApi(
  verify = verifyCurrentFirebase,
  firebase = firebaseCall,
) {
  return async (request: Request, env: Env) => {
    try {
      return await route(request, env, verify, firebase);
    } catch (error) {
      if (error instanceof RequestError)
        return respond({ error: error.message }, error.status);
      const detail = error instanceof Error ? error.message : "";
      const category = /no such table/i.test(detail)
        ? "database schema missing"
        : /^D1_/i.test(detail)
          ? "database operation failed"
          : /fetch|connect|certificate|tls|network/i.test(detail)
            ? "provider transport failed"
            : "unexpected operation failure";
      console.error("CodeSentinel Pages: " + category);
      return respond(
        { error: "The connected preview could not complete this request." },
        503,
      );
    }
  };
}
const serveApi = pagesApi();
export default {
  fetch(request: Request, env: Env) {
    if (new URL(request.url).pathname.startsWith("/api/"))
      return serveApi(request, env);
    return (
      env.ASSETS?.fetch(request) ?? respond({ error: "Page not found." }, 404)
    );
  },
};
