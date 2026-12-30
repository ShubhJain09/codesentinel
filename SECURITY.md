# Security policy

CodeSentinel is an academic security-review preview. We accept vulnerability reports for the current source, the public [V3.0 full-stack preview](https://github.com/ShubhJain09/codesentinel/releases/tag/v3.0.0-preview.1), and the [V2.1.0 frontend prerelease](https://github.com/ShubhJain09/codesentinel/releases/tag/v2.1.0). There is no supported production release. The sample uses fictional fixtures; connected authentication, scanning, integrations and execution require isolated local configuration and operator verification.

## Report a vulnerability privately

Use [GitHub private vulnerability reporting](https://github.com/ShubhJain09/codesentinel/security/advisories/new) for a suspected flaw in CodeSentinel, its public repository, or its build and release process. Include the affected commit or version, the behavior you observed, and the potential impact. Use the smallest example that can demonstrate the problem with fictional inputs.

Keep sensitive vulnerability details out of public issues, pull requests, and comments. Redact credentials, personal information, and private code from evidence, even when reporting privately. Report the location and type of an exposed credential without including its value. If it is yours, revoke or rotate it promptly.

## Demo fixtures

The [sample data](src/data/fixtures.ts) and [scanner tests](src/lib/scanner.test.ts) deliberately include unsafe code examples and fictional credentials. A scanner match on those fixtures is expected. Report a flaw privately if the application mishandles evidence, leaks real data, or allows an unsafe action beyond the intended demonstration. Use a regular issue for an ordinary UI bug or scanner rule suggestion that can be discussed safely in public.
