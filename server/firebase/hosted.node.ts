import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import {
  request as upstreamRequest,
  type IncomingHttpHeaders,
} from "node:http";
import { createServer, request } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { deleteApp } from "firebase-admin/app";
import { Secret, TOTP } from "otpauth";
import { startServer } from "../main.ts";
import { resolveRuntimeOptions } from "../runtime-config.ts";
import { hostedFirebaseOptions, loadHostedFirebase } from "./hosted.ts";
import { createFirebaseEmulator, firebaseDemoProject } from "./identity.ts";

test("hosted Firebase refuses emulator settings in the production launcher", async () => {
  assert.ok(process.env.FIREBASE_AUTH_EMULATOR_HOST);
  await assert.rejects(
    loadHostedFirebase(),
    /cannot use emulator host settings/,
  );
});

test(
  "hosted Firebase survives HTTPS proxying, MFA, restart and revocation",
  { timeout: 60_000 },
  async (t) => {
    const { app, auth, firestore } = createFirebaseEmulator();
    const dir = await mkdtemp(join(tmpdir(), "cs-firebase-https-"));
    const assets = join(dir, "site");
    await mkdir(assets);
    await writeFile(
      join(assets, "index.html"),
      "<!doctype html><title>HTTPS validation</title>",
    );
    const namespace = "beta-test-" + randomUUID();
    const hostname = "release.codesentinel.test";
    const emails = new Set<string>();
    let service: Awaited<ReturnType<typeof startServer>> | undefined;
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=" + hostname,
        "-addext",
        "subjectAltName=DNS:" + hostname,
        "-keyout",
        join(dir, "proxy.key"),
        "-out",
        join(dir, "proxy.pem"),
      ],
      { stdio: "ignore" },
    );
    const cert = await readFile(join(dir, "proxy.pem"));
    const proxy = createServer(
      { key: await readFile(join(dir, "proxy.key")), cert },
      (req, res) => {
        const target = service?.server.address() as AddressInfo | undefined;
        if (!target) {
          res.writeHead(503).end();
          return;
        }
        const hop = upstreamRequest(
          {
            hostname: "127.0.0.1",
            port: target.port,
            path: req.url,
            method: req.method,
            headers: req.headers,
          },
          (up) => {
            res.writeHead(up.statusCode!, up.headers);
            up.pipe(res);
          },
        );
        hop.on("error", () => {
          if (!res.headersSent) res.writeHead(502);
          res.end();
        });
        req.pipe(hop);
      },
    );
    t.after(async () => {
      try {
        if (proxy.listening)
          await new Promise<void>((resolve, reject) =>
            proxy.close((error) => (error ? reject(error) : resolve())),
          );
        await service?.close();
        for (const email of emails) {
          const user = await auth.getUserByEmail(email).catch(() => null);
          if (user) await auth.deleteUser(user.uid);
        }
        await firestore.recursiveDelete(
          firestore.collection("operational").doc(namespace),
        );
      } finally {
        await firestore.terminate();
        await deleteApp(app);
        await rm(dir, { recursive: true, force: true });
      }
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const proxyPort = (proxy.address() as AddressInfo).port;
    const origin = "https://" + hostname + ":" + proxyPort;
    const invite = randomUUID();
    const allowedEmails = new Set<string>();
    const backend = hostedFirebaseOptions({
      origin,
      namespace,
      auth,
      firestore,
      totpKey: randomBytes(32),
      allowedEmails: async () => allowedEmails,
      web: {
        projectId: firebaseDemoProject,
        apiKey: "emulator-only-key",
        authDomain: "codesentinel-d67ca.firebaseapp.com",
        appId: "1:123:web:a1",
        google: false,
        github: false,
      },
      request: (raw, init) => {
        const url = new URL(raw instanceof Request ? raw.url : raw.toString());
        assert.equal(url.origin, "https://identitytoolkit.googleapis.com");
        return fetch(
          "http://" +
            process.env.FIREBASE_AUTH_EMULATOR_HOST +
            "/" +
            url.hostname +
            url.pathname +
            url.search,
          init,
        );
      },
    });
    const options = {
      ...backend,
      host: "127.0.0.1",
      port: 0,
      dbPath: join(dir, "beta.sqlite"),
      assets,
      registrationCode: invite,
      scannerDisabled: false,
    };
    assert.throws(
      () => resolveRuntimeOptions({ ...options, firebaseHosted: false }),
      /isolated loopback/,
    );
    assert.throws(
      () =>
        resolveRuntimeOptions({ ...options, origin: "http://127.0.0.1:5486" }),
      /Hosted Firebase requires HTTPS/,
    );
    assert.throws(
      () => resolveRuntimeOptions({ ...options, operationalStore: undefined }),
      /Hosted Firebase requires HTTPS/,
    );
    assert.throws(
      () => resolveRuntimeOptions({ ...options, registrationCode: "" }),
      /registration code/,
    );
    assert.throws(
      () =>
        resolveRuntimeOptions({
          ...options,
          studioSocket: join(dir, "runner.sock"),
        }),
      /disabled Studio/,
    );
    assert.throws(
      () =>
        resolveRuntimeOptions({
          ...options,
          githubApp: {
            clientId: "synthetic-app",
            secret: "synthetic-secret",
            slug: "synthetic-app",
            key: Buffer.alloc(32),
            publishRepository: "synthetic/disposable",
            commitPublishing: true,
            contributions: true,
          },
        }),
      /disabled publication/,
    );
    const start = () => startServer(options);
    service = await start();

    const api = "/api/academic/v1";
    const sessionName = "cs_academic_session_firebase";
    type Jar = Map<string, string>;
    function send(
      path: string,
      {
        method = "GET",
        body,
        jar,
        headers = {},
      }: {
        method?: string;
        body?: object;
        jar?: Jar;
        headers?: Record<string, string>;
      } = {},
    ) {
      const payload = body ? JSON.stringify(body) : undefined;
      return new Promise<{
        status: number;
        cookies: string[];
        body: any;
        headers: IncomingHttpHeaders;
      }>((resolve, reject) => {
        const req = request(
          {
            host: "127.0.0.1",
            port: proxyPort,
            servername: hostname,
            ca: cert,
            path,
            method,
            headers: {
              Host: hostname + ":" + proxyPort,
              ...(method !== "GET" ? { Origin: origin } : {}),
              ...(jar
                ? { Cookie: [...jar].map(([k, v]) => k + "=" + v).join("; ") }
                : {}),
              ...(payload
                ? {
                    "Content-Type": "application/json",
                    "Content-Length": String(Buffer.byteLength(payload)),
                  }
                : {}),
              ...headers,
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("error", reject);
            res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
            res.on("end", () => {
              try {
                for (const value of res.headers["set-cookie"] ?? []) {
                  const [pair] = value.split(";");
                  const index = pair!.indexOf("=");
                  const name = pair!.slice(0, index),
                    content = pair!.slice(index + 1);
                  if (content) jar?.set(name, content);
                  else jar?.delete(name);
                }
                const text = Buffer.concat(chunks).toString("utf8");
                resolve({
                  status: res.statusCode!,
                  headers: res.headers,
                  cookies: res.headers["set-cookie"] ?? [],
                  body: res.headers["content-type"]?.startsWith(
                    "application/json",
                  )
                    ? JSON.parse(text)
                    : text,
                });
              } catch (error) {
                reject(error);
              }
            });
          },
        );
        req.setTimeout(10_000, () =>
          req.destroy(new Error("HTTPS fixture timed out.")),
        );
        req.on("error", reject);
        req.end(payload);
      });
    }
    const post = (
      path: string,
      body: object,
      jar?: Jar,
      headers?: Record<string, string>,
    ) => send(api + path, { method: "POST", body, jar, headers });
    const cookieIsSecure = (
      result: Awaited<ReturnType<typeof send>>,
      name: string,
    ) =>
      assert.ok(
        result.cookies.some(
          (value) =>
            value.startsWith(name + "=") &&
            /; HttpOnly; SameSite=Strict;/.test(value) &&
            /; Secure$/.test(value) &&
            !value.includes("; Domain="),
        ),
      );
    assert.equal(service.engineReady, false);
    assert.deepEqual((await send("/api/ready")).body, { status: "ready" });
    assert.deepEqual((await send("/api/health")).body, { status: "ok" });
    const signInPage = await send("/signin");
    assert.equal(signInPage.status, 200);
    assert.match(signInPage.headers["content-type"] ?? "", /^text\/html/);
    assert.equal(
      signInPage.headers["strict-transport-security"],
      "max-age=31536000",
    );
    const csp = signInPage.headers["content-security-policy"];
    assert.ok(typeof csp === "string");
    assert.match(csp, /https:\/\/securetoken\.googleapis\.com/);
    assert.equal(
      (
        await send(api + "/session", {
          headers: { Host: "other.example.test", "X-Forwarded-Host": hostname },
        })
      ).status,
      421,
    );
    assert.equal(
      (await send(api + "/workspaces/live_bad/overview")).status,
      401,
    );
    assert.equal(
      (
        await post("/logout", {}, undefined, {
          Origin: "https://other.example.test",
          "X-Forwarded-Host": hostname,
          "X-Forwarded-Proto": "https",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await post("/firebase/exchange", {
          idToken: "rejected-synthetic-token",
        })
      ).status,
      401,
    );

    const account = (options: { allowed: boolean }) => {
      const username = "https-" + randomUUID().slice(0, 8);
      const email = username + "@example.test";
      if (options.allowed) allowedEmails.add(email);
      emails.add(email);
      return {
        email,
        password: randomUUID(),
        username,
        name: "Synthetic HTTPS reviewer",
        accepted: true,
        registrationCode: invite,
      };
    };
    const member = account({ allowed: true });
    const excluded = account({ allowed: false });
    assert.equal(
      (await post("/register", { ...member, registrationCode: "invalid" }))
        .status,
      403,
    );
    assert.equal((await post("/register", excluded)).status, 400);
    await assert.rejects(auth.getUserByEmail(excluded.email), {
      code: "auth/user-not-found",
    });

    async function register(user: ReturnType<typeof account>, jar: Jar) {
      const started = await post("/register", user, jar);
      assert.equal(started.status, 201);
      assert.equal(started.body.authStep, "verify-email");
      assert.equal(jar.has(sessionName), false);
      cookieIsSecure(started, "cs_email_setup_firebase");
      assert.equal(
        (await post("/firebase/verification-pending", {}, jar)).status,
        200,
      );
      const remote = await auth.getUserByEmail(user.email);
      assert.equal(remote.emailVerified, false);
      assert.equal(remote.customClaims?.codeSentinelBetaPassword, true);
      await auth.updateUser(remote.uid, { emailVerified: true });
      const signed = await post(
        "/firebase/password",
        { email: user.email, password: user.password },
        jar,
      );
      assert.equal(signed.status, 200);
      cookieIsSecure(signed, sessionName);
      const done = await post("/account/onboarding/complete", {}, jar);
      assert.equal(done.status, 200);
      return {
        id: remote.uid,
        workspace: done.body.workspaces[0].id as string,
      };
    }

    const jar: Jar = new Map();
    const memberScope = await register(member, jar);
    const workspace = api + "/workspaces/" + memberScope.workspace;
    assert.equal((await send(workspace + "/overview", { jar })).status, 200);
    assert.equal((await send(api + "/platform/summary", { jar })).status, 404);
    const crossOrigin = await send(api + "/profile", {
      method: "PATCH",
      body: { name: "Rejected profile change", username: member.username },
      jar,
      headers: {
        Origin: "https://other.example.test",
        "X-Forwarded-Host": hostname,
      },
    });
    assert.equal(crossOrigin.status, 403);
    assert.equal(
      (await send(api + "/firebase/store/bootstrap", { jar })).status,
      404,
    );
    assert.equal(
      (
        await post(
          "/workspaces/" + memberScope.workspace + "/scans",
          { fixture: "flagged" },
          jar,
          { "Idempotency-Key": randomUUID() },
        )
      ).status,
      503,
    );
    assert.equal(
      (await send(workspace + "/contributions?kind=issue", { jar })).status,
      200,
    );
    assert.equal(
      (
        await post(
          "/workspaces/" +
            memberScope.workspace +
            "/contributions/live_bad/publish",
          {},
          jar,
        )
      ).status,
      403,
    );

    const saved = await send(api + "/profile", {
      method: "PATCH",
      body: { name: "HTTPS profile", username: member.username },
      jar,
    });
    assert.equal(saved.status, 200);
    const reauth = await post(
      "/account/security/reauth",
      { password: member.password },
      jar,
    );
    assert.equal(reauth.status, 200);
    const setup = await post("/account/security/totp/enroll", {}, jar);
    assert.equal(setup.status, 200);
    const factor = new TOTP({ secret: Secret.fromBase32(setup.body.secret) });
    const enabled = await post(
      "/account/security/totp/enable",
      {
        enrollment: setup.body.enrollment,
        code: factor.generate({ timestamp: Date.now() - 30_000 }),
      },
      jar,
    );
    assert.equal(enabled.status, 200);
    const preLogout = new Map(jar);
    const firstLogout = await post("/logout", {}, jar);
    assert.equal(firstLogout.status, 200);
    cookieIsSecure(firstLogout, sessionName);
    assert.equal(jar.has(sessionName), false);
    assert.equal(
      (await send(workspace + "/overview", { jar: preLogout })).status,
      401,
    );
    await delay(1100);

    const challenged = await post(
      "/firebase/password",
      { email: member.email, password: member.password },
      jar,
    );
    assert.equal(challenged.status, 200);
    assert.equal(challenged.body.authStep, "two-factor");
    assert.equal(jar.has(sessionName), false);
    cookieIsSecure(challenged, "cs_academic_factor_firebase");
    assert.equal((await send(workspace + "/overview", { jar })).status, 401);
    const verified = await post(
      "/factor/login",
      { code: factor.generate() },
      jar,
    );
    assert.equal(verified.status, 200);
    cookieIsSecure(verified, sessionName);
    assert.equal((await send(workspace + "/overview", { jar })).status, 200);

    await service.close();
    service = undefined;
    service = await start();
    const reopened = await send(api + "/session", { jar });
    assert.equal(reopened.status, 200);
    assert.equal(reopened.body.account.name, "HTTPS profile");
    assert.equal(reopened.body.workspaces[0].id, memberScope.workspace);
    assert.equal((await send(workspace + "/overview", { jar })).status, 200);
    const foreignJar: Jar = new Map();
    const foreignScope = await register(account({ allowed: true }), foreignJar);
    assert.equal(
      (await send(workspace + "/overview", { jar: foreignJar })).status,
      404,
    );
    assert.equal(
      (
        await send(
          api + "/workspaces/" + foreignScope.workspace + "/overview",
          { jar },
        )
      ).status,
      404,
    );

    await delay(1100);
    await auth.revokeRefreshTokens(memberScope.id);
    const revoked = await send(api + "/session", { jar });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.account, null);
    cookieIsSecure(revoked, sessionName);
    assert.equal(jar.has(sessionName), false);
  },
);
