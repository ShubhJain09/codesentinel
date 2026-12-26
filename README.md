# CodeSentinel

**Pre-merge security review for developers.**

CodeSentinel connects a scanner finding to the exact file, line and revision, then helps a developer inspect evidence, review a proposed change and record a decision before merging.

[![CI](https://github.com/ShubhJain09/codesentinel/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ShubhJain09/codesentinel/actions/workflows/ci.yml)

[Run locally](#run-locally) · [Connected workspace guide](docs/connected-preview.md) · [V2.1 frontend milestone](https://github.com/ShubhJain09/codesentinel/releases/tag/v2.1.0) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

![CodeSentinel marketing site with the original 3D Code Detective beside a security finding](docs/assets/homepage.webp)

## What you can do

- **Review code:** browse supported sample repositories, branches, files and pull requests, or connect an individually authorized GitHub App grant in the connected workspace.
- **Find and investigate:** run deterministic browser rules in the sample, or use pinned Semgrep rules for supported Python, JavaScript and TypeScript files in the connected workspace. Inspect redacted, revision-pinned evidence and record review decisions.
- **Code Detective:** explore rule guidance, with optional external AI provider support in a configured connected installation.
- **Studio:** review proposed edits, work with checkpoints, and inspect results from the optional private local execution runner.
- **Account and workspace management:** local session and account flows, workspace membership, authorization, account security, and an evaluation Firebase authentication/profile integration.
- **Review before publication:** prepare GitHub contribution payloads and review local Git changes. Publication is opt-in, scoped and approval-gated; it is not enabled in the hosted evaluation preview.

The browser sample uses fictional fixtures and requires no account, external provider, database or credentials.

## Run locally

Use **Node.js 24.23.0 or a later Node.js 24 release** and npm.

### Browser sample

```sh
git clone https://github.com/ShubhJain09/codesentinel.git
cd codesentinel
npm ci
npm run dev -- --host 127.0.0.1
```

Open [the sample workspace](http://127.0.0.1:5190/app/sample) or start at [the homepage](http://127.0.0.1:5190/).

### Connected local workspace

Install Semgrep CE 1.188.0 separately, then:

```sh
npm run build:full
npm start
```

Open [localhost:5188](http://127.0.0.1:5188). The default server binds to loopback and uses a local SQLite database. Create a local test account and start with a curated pull request. Optional providers require your own credentials. See the [connected workspace guide](docs/connected-preview.md) for configuration and test commands.

## Inside the workspace

The screenshots below show the published V2.1 visual milestone; the full-stack preview retains its core experience and adds connected workflows.

![Workspace Overview with findings history, sample repositories and the Code Detective](docs/assets/overview.webp)

<details>
<summary>Finding investigation</summary>

![Finding detail with matched source and reviewer controls](docs/assets/finding.webp)

</details>

<details>
<summary>Code Detective</summary>

![Code Detective and a sample finding](docs/assets/detective.webp)

</details>

<details>
<summary>Studio</summary>

![Studio with the file explorer, editable working copy and 3D assistant](docs/assets/studio.webp)

</details>

## Architecture

| Layer | Implementation |
| --- | --- |
| Frontend | React, TypeScript, React Router, Vite, Radix UI and Motion |
| 3D assistant | Three.js, optimized GLB assets, KTX2/Basis textures, Meshopt and adaptive quality |
| Local service | Node.js HTTP, same-origin APIs, SQLite and pinned Semgrep CLI |
| Identity and authorization | Local accounts, workspace grants, session security and an optional Firebase pilot |
| GitHub | Separate sign-in and repository authorization, scoped access and revision-pinned review |
| Studio | Optional separate local Docker runner accessed through a private Unix socket |

`src/site/` contains the marketing site; `src/app/` the sample and shared shell; `src/academic/` the connected workflows; `shared/` the contracts; `server/` the API and scanner; `studio-runner/` the isolated executor; and `tests/` the regression suites.

## Verification

```sh
npm run typecheck
npm test
npm run test:contracts
npm run build:full
```

For connected server and browser tests, install the pinned scanner. The [connected workspace guide](docs/connected-preview.md) covers additional optional suites and their prerequisites.

## Release status

**Full-stack academic preview (Phase 11).** This is not a hardened production SaaS or a guarantee that a repository is secure. Scanner coverage depends on the configured rules and submitted scope. Hosted publication and public Studio execution are disabled in the evaluation deployment. Firebase live credential configuration, optional execution and external provider integrations require independent operator setup and verification.

The original software is MIT-licensed. Third-party components and artwork retain their respective terms and notices. See [LICENSE](LICENSE), [distribution notices](THIRD_PARTY_NOTICES.md) and the [character asset guide](docs/character-assets.md).

## Team

CodeSentinel is a Product Development project at Polaris School of Technology.

- **[Shubh Mohta](https://github.com/ShubhJain09)** — frontend and character runtime integration.
- **[Harshvardhan Rajpurohit](https://github.com/harshvardhanrp)** — tests, engineering contracts and asset tooling.

Both developers prepared the release documentation. Existing contributor commits and issue history remain part of the project.
