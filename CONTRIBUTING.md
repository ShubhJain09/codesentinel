# Contributing to CodeSentinel

CodeSentinel is a student project for reviewing security findings before merge. Start with the sample workspace and its fictional fixtures. The browser scanner runs locally. Sign-in, GitHub connections, Detective responses, and Studio execution controls are demonstrations.

Before submitting code or assets, discuss the scope and any reuse permissions with the maintainers. CodeSentinel's original software is licensed under the MIT License, as described in the LICENSE file. Third-party materials remain subject to their respective licensing terms. Keep existing license notices, credits, and the Polaris School of Technology disclosure with the material they cover.
## Set up locally

Use Node.js 24 and npm. For browser tests, install Google Chrome.

```sh
git clone https://github.com/ShubhJain09/codesentinel.git
cd codesentinel
npm ci
npm run dev -- --host 127.0.0.1
```

Open the [sample workspace](http://127.0.0.1:5190/app/sample). The [README](README.md) describes the review flow and production preview. The [character asset guide](docs/character-assets.md) documents the runtime models and rebuild inputs.

## Propose a change

1. Look for an existing issue. Use a bug report for a reproducible problem and a feature request to explain a workflow that needs improvement. Send potential vulnerabilities through the [security policy](SECURITY.md).
2. Branch from the latest `main`. Use a descriptive branch name such as `fix/finding-filter` and keep the pull request focused.
3. Use the existing React, TypeScript, and CSS conventions. Keep scanner evidence separate from simulated assistance. Preserve secret redaction, coverage labels, and review history when changing scan or review flows. Use fictional or redacted examples in tests and screenshots.
4. Open a pull request targeting `main`. Explain the behavior, list the checks you ran, and link the issue when one exists. Use the actual human author for each commit and credit genuine collaborators.
5. Update the branch with `main`, let the required checks finish, and resolve review conversations before merging. Protect main requires `Application checks` and `Chromium browser tests`. Review dependency review and CodeQL results when available.

## Run checks for the change

```sh
npm run typecheck
npm test
node --test design/workspace/phase-6b/contracts/checks.mjs
npm run build
npm run test:browser -- --workers=1
```

Use the relevant local checks for the scope of your change. For browser behavior, include the affected route, viewport, and keyboard behavior when relevant. Report any checks you could not run. Hosted CI tests the production build in Chromium.

CI temporarily keeps build output and browser diagnostics on the runner while artwork redistribution rights are under review. Use the Actions text logs for failures. Resume downloads only after the maintainers confirm redistribution rights for everything in the artifact or approve an artifact that contains only cleared material.

Treat reports and examples with care, especially if they contain code or logs. Follow the [Code of Conduct](CODE_OF_CONDUCT.md) in issues, reviews, and pull requests.
