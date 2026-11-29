# CodeSentinel

**Pre-merge security review for developers.**

Follow a scanner match to the exact line and revision, inspect the evidence, and record a decision before the pull request merges.

[![CI](https://github.com/ShubhJain09/codesentinel/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ShubhJain09/codesentinel/actions/workflows/ci.yml)

[V2.1 prerelease](https://github.com/ShubhJain09/codesentinel/releases/tag/v2.1.0) · [Run locally](#run-locally) · [Character asset guide](docs/character-assets.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

![CodeSentinel marketing site with the original 3D Code Detective between a code excerpt and its finding](docs/assets/homepage.webp)

## The review workflow

A scan tells you what matched. The reviewer still needs to know what changed, why the line was flagged, and what to do next.

1. **Scan a change.** Open a sample repository, branch, or pull request. The browser scanner checks supported sample or local input and reports matches, no matches, or a failed scan.
2. **Inspect the evidence.** Open a finding to see the flagged line, pinned revision, rule, and scan coverage. Copy or export redacted evidence when needed.
3. **Review a proposed edit.** In the local demonstration, Code Detective explains a sample finding and can draft a change. Open it in Studio to inspect the diff and edit the local working copy.
4. **Record your decision.** Review history stays with the finding. Accepting risk requires a rationale. A no-match result applies to the checked input and rules.

## Run locally

Use **Node.js 24** and npm. Clone the default branch, `main`, and start Vite.

```sh
git clone https://github.com/ShubhJain09/codesentinel.git
cd codesentinel
npm ci
npm run dev -- --host 127.0.0.1
```

Open [localhost:5190](http://127.0.0.1:5190/) and select **Scan a sample PR**, or go straight to the [sample workspace](http://127.0.0.1:5190/app/sample). To try account setup, use **Demo credentials** on the [sign-in page](http://127.0.0.1:5190/signin).

Build to `dist/` and serve the production output at [localhost:5191](http://127.0.0.1:5191/).

```sh
npm run build
npm run preview -- --host 127.0.0.1
```

## Inside the workspace

The Overview brings scan activity, repositories, and open findings together. Expand the other views to follow a finding into Detective and Studio.

![Workspace Overview with findings history, sample repositories, and the Code Detective panel](docs/assets/overview.webp)

<details>
<summary>Finding investigation</summary>

![Finding detail with the matched source line, scanner rule, and developer review controls](docs/assets/finding.webp)

</details>

<details>
<summary>Code Detective</summary>

![Code Detective with a fixture-backed conversation and a link to the selected finding](docs/assets/detective.webp)

</details>

<details>
<summary>Studio</summary>

![Studio with a file explorer, an editable local working copy, and the expanded 3D assistant stage](docs/assets/studio.webp)

</details>

## Architecture

| Layer | Implementation |
| --- | --- |
| Interface | React 19, TypeScript, React Router, Vite, scoped CSS, Radix UI, and Motion |
| Scan and review | The [browser rule engine and review state](src/lib/) run against [sample data](src/data/) or local text. Review decisions persist in the browser. |
| Demonstration services | [Local adapters](src/app/demo/) drive account setup, repository integration previews, working copies, and Studio environment states. |
| 3D character | Three.js loads optimized GLB assets with KTX2/Basis textures and Meshopt. Ultra, Balanced, and Efficient tiers use adaptive resolution, offscreen suspension, and static fallbacks. [Character asset guide](docs/character-assets.md) |

**Implemented locally:** source browsing, deterministic scanning, evidence redaction and export, review history, and Studio editing and checkpoints.

**Demonstrated locally:** sign-in and onboarding, organization and administration workflows, GitHub connection, Detective responses, and Studio provisioning, terminal, and test controls.

**Planned backend:** production authentication and tenant authorization, live GitHub and Semgrep integration, AI services, and isolated code execution.

## Tests

Install Google Chrome for the Playwright suite. Playwright starts Vite when no alternate origin is specified.

```sh
npm run typecheck
npm test
node --test design/workspace/phase-6b/contracts/checks.mjs
npm run test:browser -- --workers=1
```

With the production preview running, use `CS_TEST_ORIGIN=http://127.0.0.1:5191 npm run test:browser -- --workers=1` to exercise the built app. The [V2.1 release notes](https://github.com/ShubhJain09/codesentinel/releases/tag/v2.1.0) record the milestone validation.

## Team

CodeSentinel is a Product Development project at Polaris School of Technology.

- **[Shubh Mohta](https://github.com/ShubhJain09)** — frontend and character runtime integration.
- **[Harshvardhan Rajpurohit](https://github.com/harshvardhanrp)** — tests, engineering contracts, and asset tooling.

Both developers prepared the release documentation.
