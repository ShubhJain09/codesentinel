import { access, constants } from "node:fs/promises";
import { resolveRuntimeOptions } from "../server/runtime-config.ts";
import { probeScanner, SEMGREP_VERSION } from "../server/scanner.ts";
import { studioRunner } from "../server/studio-client.ts";

try {
  const options = resolveRuntimeOptions();
  const buildReady = await access(
    options.assets + "/index.html",
    constants.R_OK,
  ).then(
    () => true,
    () => false,
  );
  const runner = studioRunner(
    options.studioSocket,
    options.host,
    options.origin,
  );
  const studio = await runner?.capability();
  const scanner =
    !options.scannerDisabled && (await probeScanner(options.engine));
  console.log(
    JSON.stringify(
      {
        node: process.versions.node,
        originMode: options.loopbackHttp ? "loopback HTTP" : "HTTPS",
        evaluationRegistration: Boolean(options.registrationCode),
        frontendBuilt: buildReady,
        semgrep: options.scannerDisabled
          ? "disabled"
          : scanner
            ? SEMGREP_VERSION
            : "unavailable",
        githubAppConfigured: Boolean(options.githubApp),
        publicRepositoryReader: Boolean(options.github),
        detective: options.detective?.provider ?? "rules",
        emailConfigured: Boolean(options.accountSecurity.mail),
        totpConfigured: Boolean(options.accountSecurity.totpKey),
        studio: studio?.ready ? "ready" : "unavailable",
        scopedPublicationConfigured: Boolean(
          options.githubApp?.publishRepository,
        ),
      },
      null,
      2,
    ),
  );
  if ((!scanner && !options.scannerDisabled) || !buildReady)
    process.exitCode = 1;
} catch {
  console.error(
    "Startup configuration is invalid. Check the local development guide and configured environment.",
  );
  process.exitCode = 1;
}
