# Changelog

## Unreleased

- Refined the README and repository branding with milestone screenshots, setup instructions, and contributor credits. [PR #2](https://github.com/ShubhJain09/codesentinel/pull/2)
- Added Node.js 24 GitHub Actions CI for pull requests, pushes to `main`, and manual runs. CI checks TypeScript, application tests, engineering contracts, the production build, and Chromium behavior against that build. [PR #3](https://github.com/ShubhJain09/codesentinel/pull/3)
- Enabled [Protect main](https://github.com/ShubhJain09/codesentinel/rules/28343566), which requires an up-to-date pull request, passing CI, and resolved review conversations, and blocks force pushes and deletion.
- Enabled dependency alerts, secret scanning and push protection, private vulnerability reporting, and default CodeQL analysis. Added weekly Dependabot version checks and dependency review on pull requests. [PR #4](https://github.com/ShubhJain09/codesentinel/pull/4)
- Added contribution and disclosure guidance, a code of conduct, and issue and pull request templates.

## v2.1.0 prerelease (2026-11-29)

- Published the V2.1 frontend milestone with the redesigned marketing site and workspace, account and onboarding demonstrations, and source and pull request browsing.
- Included local rule scanning, line-level finding evidence, review decisions, and redacted exports.
- Connected fixture-backed Detective investigations and proposed edits to Studio’s browser-local working copy.
- Integrated the original 3D Code Detective with contextual animation, adaptive quality, and static fallbacks.
- Published setup, testing, and character asset documentation. Production authentication, live scanner and AI services, and isolated execution remained planned. [Release notes](https://github.com/ShubhJain09/codesentinel/releases/tag/v2.1.0) · [Frontend integration PR](https://github.com/ShubhJain09/codesentinel/pull/1)
