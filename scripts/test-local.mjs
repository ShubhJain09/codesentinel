import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readdir } from "node:fs/promises";
import { resolve } from "node:path";

const [suite, ...filters] = process.argv.slice(2);
const defaultEngine =
  process.env.CS_TEST_SEMGREP || process.env.CS_SEMGREP || "semgrep";
const environment = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^(?:CS_|VITE_|FIREBASE_|FIRESTORE_|GCLOUD_|GOOGLE_|GITHUB_|GROQ_|OPENAI_|RESEND_|TWILIO_)/.test(
        key,
      ) || key === "GITHUB_ACTIONS",
  ),
);
environment.CS_TEST_SEMGREP = defaultEngine;

async function testFiles(directory) {
  return (await readdir(directory))
    .filter((name) => name.endsWith(".node.ts"))
    .sort()
    .map((name) => directory + "/" + name);
}

async function launch(args) {
  const child = spawn(process.execPath, args, {
    env: environment,
    stdio: "inherit",
  });
  const interrupt = () => child.kill("SIGTERM");
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const [code, signal] = await once(child, "exit");
    process.exitCode = signal ? 1 : (code ?? 1);
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
}

if (suite === "connected" || suite === "studio-browser") {
  const port = suite === "connected" ? 5331 : 5332;
  const origin = "http://127.0.0.1:" + port;
  const socket = process.env.CS_STUDIO_RUNNER_SOCKET;
  if (suite === "studio-browser" && !socket)
    throw new Error(
      "Set CS_STUDIO_RUNNER_SOCKET to the private local runner socket.",
    );
  const assetPath = resolve(process.env.CS_TEST_STATIC_DIR || "dist");
  for (const key of Object.keys(process.env))
    if (!Object.hasOwn(environment, key)) delete process.env[key];
  const { startServer } = await import("../server/main.ts");
  const app = await startServer({
    host: "127.0.0.1",
    port,
    origin,
    dbPath: ":memory:",
    engine: defaultEngine,
    assets: assetPath,
    ...(suite === "studio-browser" && socket ? { studioSocket: socket } : {}),
    accountSecurity: { oauth: {}, totpKey: randomBytes(32) },
  });
  try {
    if (!app.engineReady)
      throw new Error("Set CS_TEST_SEMGREP to the pinned Semgrep binary.");
    environment.CS_ACADEMIC_TEST_ORIGIN = origin;
    await launch([
      "node_modules/@playwright/test/cli.js",
      "test",
      "--config",
      suite === "connected"
        ? "playwright.academic.config.ts"
        : "playwright.studio.config.ts",
      ...filters,
    ]);
  } finally {
    await app.close();
  }
} else {
  let files;
  if (suite === "server") {
    files = await testFiles("server");
  } else if (suite === "security") {
    files = [
      "server/authentication.node.ts",
      "server/evaluation.node.ts",
      "server/profile-completion.node.ts",
      "server/github-app.node.ts",
      "server/prepush.node.ts",
      "server/contributions.node.ts",
      "server/firebase/connected-sessions.node.ts",
      "server/firebase/viva-oauth.node.ts",
    ];
  } else if (suite === "firebase") {
    const host = /^127\.0\.0\.1:\d{1,5}$/;
    if (
      process.env.GCLOUD_PROJECT !== "demo-codesentinel" ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      !host.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "") ||
      !host.test(process.env.FIRESTORE_EMULATOR_HOST ?? "")
    ) {
      throw new Error(
        "Set the demo-codesentinel project and both loopback emulator hosts without cloud ADC.",
      );
    }
    for (const key of [
      "FIREBASE_AUTH_EMULATOR_HOST",
      "FIRESTORE_EMULATOR_HOST",
      "GCLOUD_PROJECT",
    ]) {
      environment[key] = process.env[key];
    }
    files = await testFiles("server/firebase");
  } else if (suite === "studio") {
    if (!process.env.CS_STUDIO_RUNNER_SOCKET)
      throw new Error(
        "Set CS_STUDIO_RUNNER_SOCKET to the private local runner socket.",
      );
    for (const key of ["CS_STUDIO_RUNNER_SOCKET", "CS_STUDIO_DOCKER_BIN"]) {
      if (process.env[key]) environment[key] = process.env[key];
    }
    files = await testFiles("studio-runner");
  } else {
    throw new Error(
      "Choose server, security, firebase, studio, connected, or studio-browser.",
    );
  }
  await launch(["--test", "--test-concurrency=1", ...filters, ...files]);
}
