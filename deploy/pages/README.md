# Cloudflare Pages evaluation preview

The Pages variant is an optional, limited Firebase account and personal-workspace preview. It does not enable repository access, live scanning, Detective, Studio execution or publication. The default browser sample is independent of this variant.

Build with `VITE_CS_PAGES=1 npm run build`. The Pages function uses the separate D1 binding `CS_PAGES_DB`, configured HTTPS origin `CS_PAGES_ORIGIN`, Firebase Web configuration `CS_PAGES_FIREBASE_WEB`, and a private stable session/encryption key `CS_PAGES_SESSION_KEY`. Use an isolated evaluation database and review the additive schema in `schema.sql` before any deployment. Never commit keys, database state or private service-account configuration. The existing evaluation code includes project-specific identity checks and CSP settings; another operator must adapt and verify these before deployment.

This repository does not configure, migrate, or deploy a live Cloudflare or Firebase environment. Hosted publication and public execution remain off. Test locally and obtain operator approval before any hosted deployment.
