import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { detectiveConfiguration, type DetectiveProvider } from "./detective.ts";
import { githubConfiguration, type GitHubConfiguration } from "./github.ts";
import {
  githubAppConfiguration,
  type GitHubAppConfiguration,
} from "./github-app.ts";
import { smsConfiguration } from "./sms-verification.ts";
import { oauthConfiguration } from "./oauth.ts";
import { factorKey } from "./account-factors.ts";
import { mailConfiguration } from "./account-email.ts";
import type { AccountSecurityConfig } from "./account-security.ts";
import type { firebaseAppCheck } from "./firebase/app-check.ts";
import type { OperationalStore } from "./firebase/operational.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

export type ServerOptions = {
  dbPath?: string;
  host?: string;
  port?: number;
  origin?: string;
  engine?: string;
  scannerDisabled?: boolean;
  assets?: string;
  registrationCode?: string | undefined;
  firebaseHosted?: boolean;
  operationalStore?: OperationalStore | undefined;
  appCheck?: ReturnType<typeof firebaseAppCheck>;
  studioSocket?: string | undefined;
  accountSecurity?: AccountSecurityConfig;
  detective?: DetectiveProvider | undefined;
  github?: GitHubConfiguration | undefined;
  githubApp?: GitHubAppConfiguration | undefined;
};

export function resolveRuntimeOptions({
  dbPath = process.env.CS_DATABASE ?? resolve(root, ".local/academic.sqlite"),
  host = process.env.CS_HOST ?? "127.0.0.1",
  port = Number(process.env.CS_PORT ?? 5188),
  origin = process.env.CS_PUBLIC_ORIGIN ??
    "http://" + (host.includes(":") ? "[" + host + "]" : host) + ":" + port,
  registrationCode = process.env.CS_REGISTRATION_CODE?.trim(),
  engine = process.env.CS_SEMGREP ?? "semgrep",
  scannerDisabled,
  assets = process.env.CS_STATIC_DIR ?? resolve(root, "dist"),
  github = githubConfiguration(
    process.env.CS_GITHUB_TOKEN,
    process.env.CS_GITHUB_REPOSITORIES,
    process.env.CS_GITHUB_PUBLIC_READ === "1",
  ),
  githubApp = githubAppConfiguration(process.env),
  detective = detectiveConfiguration(process.env),
  studioSocket = process.env.CS_STUDIO_RUNNER_SOCKET,
  firebaseHosted = false,
  operationalStore,
  appCheck,
  accountSecurity = {
    oauth: oauthConfiguration(process.env),
    totpKey: factorKey(process.env.CS_TOTP_ENCRYPTION_KEY),
    mail: mailConfiguration(process.env),
    sms: smsConfiguration(process.env),
    requirePhone: process.env.CS_REQUIRE_PHONE === "1",
    requirePhoneForExisting: process.env.CS_REQUIRE_PHONE_FOR_EXISTING === "1",
  },
}: ServerOptions = {}) {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    throw new Error("CS_PORT must be a valid TCP port.");
  }
  const url = new URL(origin);
  const loopbackHttp =
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
    ["127.0.0.1", "::1"].includes(host);
  if (url.origin !== origin || (url.protocol !== "https:" && !loopbackHttp)) {
    throw new Error(
      "Configure one HTTPS public origin for deployment or use HTTP on a loopback bind and origin.",
    );
  }
  if (
    operationalStore &&
    ((!loopbackHttp && !firebaseHosted) ||
      !accountSecurity.firebaseIdentity ||
      accountSecurity.mail ||
      accountSecurity.sms ||
      accountSecurity.oauth.google ||
      accountSecurity.oauth.github ||
      githubApp?.publishRepository ||
      githubApp?.commitPublishing ||
      githubApp?.contributions ||
      (!accountSecurity.validateFirebaseSession &&
        (githubApp || github || detective || studioSocket)))
  )
    throw new Error(
      "Use an isolated loopback Firebase candidate. Connected services require verified sessions and disabled publication.",
    );
  if (
    firebaseHosted &&
    (url.protocol !== "https:" ||
      !operationalStore ||
      !accountSecurity.firebaseLive ||
      !accountSecurity.firebaseIdentity ||
      !accountSecurity.validateFirebaseSession ||
      accountSecurity.totpKey?.length !== 32 ||
      !!studioSocket ||
      !!githubApp?.betaPublication)
  ) {
    throw new Error(
      "Hosted Firebase requires HTTPS, verified sessions, an authenticator key and disabled Studio and publication.",
    );
  }
  if (
    githubApp?.betaPublication &&
    (githubApp.betaPublication.mode !== "synthetic" ||
      !["127.0.0.1", "::1"].includes(host) ||
      !accountSecurity.validateFirebaseSession ||
      !githubApp.transport ||
      githubApp.transport === fetch ||
      githubApp.publishRepository ||
      githubApp.commitPublishing ||
      githubApp.contributions)
  ) {
    throw new Error(
      "Beta publication requires loopback, verified sessions and a synthetic provider transport.",
    );
  }
  if (
    githubApp?.publishRepository &&
    (!loopbackHttp || origin !== "http://127.0.0.1:5225")
  )
    throw new Error(
      "GitHub publishing is available only on the approved localhost:5225 configuration.",
    );
  if (
    accountSecurity.sms?.mode === "test" &&
    (dbPath !== ":memory:" || !loopbackHttp)
  ) {
    throw new Error(
      "Synthetic SMS is restricted to an isolated in-memory loopback app.",
    );
  }
  if (
    registrationCode !== undefined &&
    (registrationCode.length < 16 || registrationCode.length > 128)
  ) {
    throw new Error(
      "Use a 16–128-character private evaluation registration code, or leave it unset for loopback development.",
    );
  }
  if (url.protocol === "https:" && !registrationCode) {
    throw new Error(
      "Configure CS_REGISTRATION_CODE to protect evaluator account registration.",
    );
  }
  return {
    dbPath,
    host,
    port,
    origin,
    registrationCode,
    engine,
    scannerDisabled:
      firebaseHosted ||
      (scannerDisabled ??
        (process.env.CS_SCANNER_DISABLED === "1" ||
          (url.protocol === "https:" &&
            process.env.CS_SCANNER_DISABLED !== "0"))),
    assets,
    github,
    githubApp,
    detective,
    studioSocket,
    firebaseHosted,
    operationalStore,
    appCheck,
    accountSecurity,
    url,
    loopbackHttp,
  };
}
