<div align="center">

# CodeSentinel

**Catch the risk before merge.**

Pre-merge security review for developers.

[Public site](https://codesentinel.pages.dev)

</div>

![CodeSentinel homepage with the original 3D Code Detective and sample pull-request review](docs/assets/homepage.webp)

## V2.1 frontend milestone

A scan can point to a risky line. The reviewer still needs to know what matched, which revision was checked, and what to do with the result. CodeSentinel puts that evidence, context, and review decision in one workspace.

> Deterministic scanners detect. AI investigates and assists. Developers decide.

The public deployment includes demo onboarding and Studio. The V2.1 release candidate shown here adds an expanded Studio character stage, character motion controls, and a Detective evidence link.

| Area | Available in V2.1 |
| --- | --- |
| **Security workspace** | Workspace Overview, sample repositories and pull requests, branch and source browsing, scan history and reports, rule catalog, filters, and redacted export. |
| **Finding investigation** | Line-level evidence, rule provenance, revision context, review history, and decisions with a required rationale for accepted risk. |
| **Code Detective** | Browser-local demonstration conversations, evidence references, proposed changes, and approval before a proposal is opened in Studio. Responses are simulated. |
| **Studio** | File explorer, editable working copy, syntax highlighting, diffs, checkpoints, proposal review, and simulated terminal and test controls. The browser scanner checks the local text separately. |
| **Accounts and administration** | Demonstration sign-in and onboarding, personal and sample workspaces, organizations and teams, profile and settings, integration previews, and Admin and Owner interfaces. Identity, access, and provider operations are simulated. |

## Product preview

### Workspace Overview

![V2.1 Overview with findings history, sample repositories, and the Code Detective panel](docs/assets/overview.webp)

### Finding investigation

![Finding detail with the matched source line, scanner rule, and developer review controls](docs/assets/finding.webp)

### Code Detective

![Fixture-backed Detective conversation with attached evidence and the original 3D magnifier](docs/assets/detective.webp)

### Studio

![Studio with the file explorer, local code editor, and expanded 3D assistant stage](docs/assets/studio.webp)

## Interactive character

The homepage and workspace use the original Code Detective rig with separate, optimized GLB sets. Each set has Ultra, Balanced, and Efficient variants. The workspace adds authored animation clips and a wrist-mounted tablet. Login, Overview, Detective, and Studio each use their own choreography and respond to the relevant UI events.

Three.js selects a quality tier from device and connection hints. The renderer adjusts resolution based on frame timing, can switch to a lighter model, and suspends work when the character is offscreen or the tab is hidden. Reduced-motion and WebGL fallback paths keep the interface usable. [Character assets and build tools](docs/character-assets.md)

## Architecture and stack

| Layer | Implementation |
| --- | --- |
| Application and routes | React 19, TypeScript, React Router, Vite, scoped CSS, Radix UI primitives, and Motion |
| Scan and review | Local rule evaluator and evidence projection in `src/lib/`, sample data in `src/data/`, and browser-local reports and review state |
| Workspace services | Local demonstration adapters in `src/app/demo/` for identity, integrations, working copies, and environment state |
| Character | Three.js, GLB, KTX2/Basis textures, Meshopt, and a shared adaptive quality controller |
| Verification | Vitest, Node’s test runner for engineering contracts, Playwright with Chrome, and automated axe checks |

## Run locally

Use **Node.js 24** and npm. Once the V2.1 release branch is published, clone it and start Vite.

```bash
git clone --branch release/v2.1-frontend https://github.com/ShubhJain09/codesentinel.git
cd codesentinel
```

```bash
npm ci
npm run dev -- --host 127.0.0.1
```

Open [localhost:5190](http://127.0.0.1:5190/). Select **Explore sample workspace** from sign-in or open [the sample workspace](http://127.0.0.1:5190/app/sample). To try onboarding, use the fictional account details provided under **Demo credentials**.

```bash
npm run build
npm run preview -- --host 127.0.0.1
```

The production build is in `dist/`. The preview listens on [localhost:5191](http://127.0.0.1:5191/).

### Tests

Install Google Chrome for the Playwright suite. Start the development server in a separate terminal, or let Playwright start it.

```bash
npm run typecheck
npm test
node --test design/workspace/phase-6b/contracts/checks.mjs
npm run test:browser -- --workers=1
```

The release candidate passed 51 application tests, 56 engineering contract checks, and 59 Chromium browser tests.

To test the production preview, run `CS_TEST_ORIGIN=http://127.0.0.1:5191 npm run test:browser -- --workers=1` while it is running.

## Security and implementation status

The working scanner evaluates configured rules against the supplied sample or local text. It distinguishes matches, no matches, and failed scans. Findings and exports use redacted evidence, and accepted-risk decisions retain the reviewer’s reason. A no-match outcome applies to the checked input and rules.

V2.1 is a frontend milestone. Authentication, GitHub operations, AI responses, and Studio execution controls use browser-local demonstrations. Production authentication, verified Semgrep execution, live AI requests, and isolated code execution remain future integrations.

## Roadmap

1. Add server-side identity, tenant authorization, and durable scan and review records.
2. Connect a read-only GitHub App and a verified Semgrep runner.
3. Evaluate evidence-linked AI assistance and isolated Studio execution with explicit approval boundaries.
4. Expand physical-device, browser, and assistive-technology coverage.

## Team

- **Shubh Abhay Mohta** — prototype implementation and engineering checkpoints recorded in Git.
- **Harshvardhan Rajpurohit** — documentation maintenance recorded in Git.

Both are members of the CodeSentinel project team.
