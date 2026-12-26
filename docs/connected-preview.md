# Connected workspace preview

The sample is self-contained, while the connected variant runs a Node.js service with SQLite, a pinned Semgrep CLI and optional integrations. It is an academic preview. Do not expose the local service or Studio runner to the public internet.

## Configuration and startup

Use Node.js 24.23.0 or later in the 24 release line, npm, and Semgrep CE 1.188.0. Install dependencies using the lockfile with `npm ci`. The default local stack does not require live Firebase, GitHub, SMTP, SMS or AI credentials.

```sh
npm run build:full
npm start
```

Browse to http://127.0.0.1:5188. To customize the local stack, copy `.env.example` to `.env.local`, edit it privately, and launch with `node --env-file=.env.local server/main.ts`. Use a disposable database when evaluating changes. Never commit real environment files, credential JSON, SQLite databases or runtime logs.

The local GitHub App flow requires separately authorized repository access, scoped permissions, and operator-provided credentials. Publication is disabled by default; enabling publication requires repository allowlisting and explicit approval. The optional Firebase evaluation adapter includes deployment-specific settings and requires an independently configured project, owner-only credentials and operator verification; no cloud credentials are shipped. See the example environment file for local integration settings.

Studio execution is optional and uses a separate Docker runner communicating through a private Unix socket. Keep it private. Do not enable execution on a public evaluation deployment.

## Test commands

| Command | Prerequisite |
| --- | --- |
| `npm run lint`, `npm test`, `npm run test:contracts`, `npm run build:full` | Locked npm dependencies |
| `npm run test:browser` | Playwright browser; local configuration uses Google Chrome |
| `npm run test:server`, `npm run test:security` | Pinned scanner, local fixtures |
| `npm run test:connected` | Connected build, pinned scanner, Playwright browser |
| `npm run test:firebase` | Local loopback Auth and Firestore emulators with project `demo-codesentinel`, no cloud credentials |
| `npm run test:studio`, `npm run test:studio:browser` | Explicitly configured private runner socket and Docker; connected browser suite also needs scanner and browser |

The test harness strips live provider configuration from the environment and uses local fixtures. See `scripts/test-local.mjs` and `scripts/start-firebase-emulator.mjs` for supported setup. Live deployment configuration is not required for the sample.

## Security boundaries

The connected service checks workspace authorization, redacts scan evidence, binds review to a revision and requires explicit publication approval. This does not constitute a security audit. Keep the default local binding, avoid using real secrets in fixtures, and report suspected vulnerabilities using the [security policy](../SECURITY.md).
