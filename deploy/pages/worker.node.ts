import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Secret, TOTP } from "otpauth";
import { project } from "./identity.ts";
import { pagesApi, type Env } from "./worker.ts";
import { policies } from "../../shared/policy.ts";
import type { AcademicSession } from "../../shared/types.ts";

test("Pages self-service identity, workspace isolation, signed Firebase revocation and MFA", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const origin = "https://release.codesentinel.test",
    now = Math.floor(Date.now() / 1000);
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid: "synthetic",
    alg: "RS256",
  };
  const identities = new Map([
    [
      "alpha",
      {
        email: "alpha@example.test",
        provider: "google.com",
        subject: "google-subject",
        verified: true,
        disabled: false,
        validSince: now - 1,
      },
    ],
    [
      "beta",
      {
        email: "beta@example.test",
        provider: "github.com",
        subject: "github-subject",
        verified: true,
        disabled: false,
        validSince: now - 1,
      },
    ],
    [
      "password",
      {
        email: "password@example.test",
        provider: "password",
        subject: "password",
        verified: false,
        disabled: false,
        validSince: now - 1,
      },
    ],
    [
      "replacement",
      {
        email: "other@example.test",
        provider: "google.com",
        subject: "google-subject",
        verified: true,
        disabled: false,
        validSince: now - 1,
      },
    ],
    [
      "email-collision",
      {
        email: "alpha@example.test",
        provider: "github.com",
        subject: "another-subject",
        verified: true,
        disabled: false,
        validSince: now - 1,
      },
    ],
  ]);
  const proofs = new Map<string, string>();
  async function signed(uid: string, audience = project, authTime = now) {
    const identity = identities.get(uid)!;
    const token = await new SignJWT({
      email: identity.email,
      email_verified: identity.verified,
      auth_time: authTime,
      firebase: {
        sign_in_provider: identity.provider,
        identities: { [identity.provider]: [identity.subject] },
      },
      codeSentinelPlatformRole: "platform-owner",
    })
      .setProtectedHeader({ alg: "RS256", kid: "synthetic" })
      .setIssuer("https://securetoken.google.com/" + project)
      .setAudience(audience)
      .setSubject(uid)
      .setIssuedAt(now)
      .setExpirationTime(now + 3500)
      .sign(privateKey);
    proofs.set(token, uid);
    return token;
  }
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  let recovery = 0,
    verification = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(
      input instanceof Request ? input.url : input.toString(),
    );
    if (url.hostname === "www.googleapis.com")
      return Response.json({ keys: [jwk] });
    assert.equal(url.hostname, "identitytoolkit.googleapis.com");
    const body = JSON.parse(String(init?.body));
    if (url.pathname.endsWith("sendOobCode")) {
      if (body.requestType === "VERIFY_EMAIL") verification++;
      if (body.requestType === "PASSWORD_RESET") recovery++;
      return Response.json({});
    }
    if (
      url.pathname.endsWith("signUp") ||
      url.pathname.endsWith("signInWithPassword")
    )
      return Response.json({ idToken: await signed("password") });
    const uid = proofs.get(body.idToken);
    const record = uid ? identities.get(uid) : undefined;
    return Response.json({
      users: record
        ? [
            {
              localId: uid,
              email: record.email,
              emailVerified: record.verified,
              disabled: record.disabled,
              validSince: String(record.validSince),
              providerUserInfo: [
                { providerId: record.provider, rawId: record.subject },
              ],
            },
          ]
        : [],
    });
  };
  const env: Env = {
    CS_PAGES_DB: {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          bind(...values) {
            return {
              bind() {
                throw new Error("Unexpected repeat binding.");
              },
              async first<T>() {
                return (statement.get(...values) as T | undefined) ?? null;
              },
              async run() {
                return {
                  meta: { changes: Number(statement.run(...values).changes) },
                };
              },
            };
          },
          first: async () => {
            throw new Error("Use bind.");
          },
          run: async () => {
            throw new Error("Use bind.");
          },
        };
      },
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const result = [];
          for (const statement of statements)
            result.push(await statement.run());
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    },
    CS_PAGES_ORIGIN: origin,
    CS_PAGES_FIREBASE_WEB: JSON.stringify({
      projectId: project,
      authDomain: project + ".firebaseapp.com",
      apiKey: "AIza" + "a".repeat(35),
      appId: "1:123:web:abc",
      google: true,
      github: true,
    }),
    CS_PAGES_SESSION_KEY: "1".repeat(64),
  };
  const api = pagesApi();
  const send = (path: string, body?: object, cookie?: string, from = origin) =>
    api(
      new Request(origin + "/api/academic/v1" + path, {
        method: body ? "POST" : "GET",
        headers: {
          ...(body ? { Origin: from, "Content-Type": "application/json" } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );
  const data = (response: Response) =>
    response.json() as Promise<AcademicSession>;
  const tokenCookie = (res: Response) => {
    const header = res.headers.get("Set-Cookie") ?? "";
    assert.match(
      header,
      /^__Host-cs-pages-session=.*; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict$/,
    );
    return header.split(";")[0]!;
  };
  const signup = (uid: string, token: string) => ({
    idToken: token,
    name: "Test " + uid,
    username: "test-" + uid,
    accepted: true,
    termsVersion: policies.terms,
    privacyVersion: policies.privacy,
  });
  const exchange = async (uid: string, authTime?: number) =>
    send("/firebase/exchange", {
      idToken: await signed(uid, project, authTime),
    });
  const factorPath = "/account/security/totp/";
  assert.equal((await send("/workspaces/test/personal")).status, 401);
  assert.equal(
    (await send("/firebase/exchange", { idToken: "invalid" })).status,
    401,
  );
  assert.equal(
    (
      await send("/firebase/exchange", {
        idToken: await signed("alpha", "other-project"),
      })
    ).status,
    401,
  );
  assert.equal(
    (await data(await exchange("alpha"))).registrationRequired,
    true,
  );
  assert.equal(db.prepare("SELECT * FROM accounts").all().length, 0);
  assert.equal(
    (
      await send("/firebase/signup", {
        ...signup("alpha", await signed("alpha")),
        accepted: false,
      })
    ).status,
    400,
  );
  const first = await send(
    "/firebase/signup",
    signup("alpha", await signed("alpha")),
  );
  assert.equal(first.status, 200);
  const active = tokenCookie(first),
    account = await data(first),
    workspace = account.workspaces[0]!.id;
  assert.equal(account.authenticatorEnabled, false);
  assert.equal(
    (await send("/workspaces/" + workspace + "/personal", undefined, active))
      .status,
    200,
  );
  assert.equal((await send("/platform/access", undefined, active)).status, 404);
  assert.equal(
    (
      await send(
        "/workspaces/" + workspace + "/admin/summary",
        undefined,
        active,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await send(
        "/workspaces/" + workspace + "/contributions/x/publish",
        {},
        active,
      )
    ).status,
    404,
  );
  const repeat = await send(
    "/firebase/signup",
    signup("alpha-alternate", await signed("alpha")),
  );
  const otherBrowser = tokenCookie(repeat),
    same = await data(repeat);
  assert.equal(same.workspaces[0]?.id, workspace);
  assert.equal(same.account?.username, "test-alpha");
  assert.equal(
    (
      await send(
        "/firebase/signup",
        signup("email-collision", await signed("email-collision")),
      )
    ).status,
    403,
  );

  assert.equal(
    (await send(factorPath + "enroll", {}, active, "https://untrusted.test"))
      .status,
    403,
  );
  const staleToken = await signed("alpha", project, now - 400);
  assert.equal(
    (await send("/firebase/exchange", { idToken: staleToken })).status,
    401,
  );
  const oldClock = Date.now;
  Date.now = () => oldClock() + 301_000;
  try {
    assert.equal((await send(factorPath + "enroll", {}, active)).status, 403);
  } finally {
    Date.now = oldClock;
  }
  const setup = await send(factorPath + "enroll", {}, active);
  assert.equal(setup.status, 200);
  const enrollment = (await setup.json()) as { secret: string; uri: string };
  assert.ok(enrollment.uri.startsWith("otpauth://totp/"));
  assert.ok(
    !JSON.stringify(
      db.prepare("SELECT sealed FROM factor_enrollments").all(),
    ).includes(enrollment.secret),
  );
  const clock = new TOTP({ secret: Secret.fromBase32(enrollment.secret) });
  const code = clock.generate();
  assert.equal(
    (await send(factorPath + "enable", { code: "bad" }, active)).status,
    403,
  );
  const complete = await send(factorPath + "enable", { code }, active);
  assert.equal(complete.status, 200);
  const withFactor = tokenCookie(complete);
  assert.notEqual(withFactor, active);
  assert.equal((await data(complete)).authenticatorEnabled, true);
  assert.equal((await send(factorPath + "enroll", {}, withFactor)).status, 409);
  assert.equal(
    (await send("/workspaces/" + workspace + "/personal", undefined, active))
      .status,
    401,
  );
  assert.equal(
    (
      await send(
        "/workspaces/" + workspace + "/personal",
        undefined,
        otherBrowser,
      )
    ).status,
    401,
  );
  assert.equal((await send("/logout", {}, withFactor)).status, 200);

  const challenge = await exchange("alpha");
  const partial = tokenCookie(challenge);
  assert.equal((await data(challenge)).authStep, "two-factor");
  assert.equal(
    (await send("/workspaces/" + workspace + "/personal", undefined, partial))
      .status,
    401,
  );
  assert.equal((await send("/factor/login", { code }, partial)).status, 403);
  const signedBack = await send(
    "/factor/login",
    { code: clock.generate({ timestamp: Date.now() + 30_000 }) },
    partial,
  );
  assert.equal(signedBack.status, 200);
  assert.equal((await data(signedBack)).workspaces[0]?.id, workspace);
  const current = tokenCookie(signedBack);
  const second = await send(
    "/firebase/signup",
    signup("beta", await signed("beta")),
  );
  assert.equal(second.status, 200);
  const secondCookie = tokenCookie(second);
  assert.equal(
    (
      await send(
        "/workspaces/" + workspace + "/personal",
        undefined,
        secondCookie,
      )
    ).status,
    404,
  );

  const passwordData = {
    ...signup("password", ""),
    email: "password@example.test",
    password: "synthetic-password",
  };
  const pending = await send("/register", passwordData);
  assert.equal(pending.status, 201);
  assert.equal((await data(pending)).authStep, "verify-email");
  assert.equal(
    db.prepare("SELECT * FROM accounts WHERE uid='password'").all().length,
    0,
  );
  assert.equal(
    (await send("/firebase/verification-pending", {}, tokenCookie(pending)))
      .status,
    200,
  );
  assert.equal(verification, 1);
  assert.equal(
    (await send("/firebase/recovery", { email: passwordData.email })).status,
    200,
  );
  assert.equal(recovery, 1);
  identities.get("password")!.verified = true;
  const pw = await send("/firebase/password", {
    email: passwordData.email,
    password: passwordData.password,
  });
  assert.equal(pw.status, 200);
  assert.equal((await data(pw)).account?.username, "test-password");

  identities.get("alpha")!.validSince = now + 1;
  assert.equal(
    (await data(await send("/session", undefined, current))).account,
    null,
  );
  identities.get("alpha")!.validSince = now - 1;
  identities.get("alpha")!.disabled = true;
  assert.equal(
    (await send("/firebase/signup", signup("alpha", await signed("alpha"))))
      .status,
    401,
  );
  assert.equal(
    (
      await send(
        "/firebase/signup",
        signup("replacement", await signed("replacement")),
      )
    ).status,
    403,
  );
  assert.equal(
    db.prepare("SELECT workspace FROM accounts WHERE uid='alpha'").get()
      ?.workspace,
    workspace,
  );
});
