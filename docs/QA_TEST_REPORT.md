# QA and regression report

## Executed in this checkout (2026-12-26)

- `npm test`: passed, 20 test files and 142 tests after the most recent financial aggregation fix.
- `npm run build`: passed; includes `tsc -b` and `vite build`.
- `git diff --check`: passed with Git line-ending normalization warnings.
- `npm audit --audit-level=high`: could not reach the npm advisory endpoint (`ENOTFOUND registry.npmjs.org`); dependency security status is unknown.
- Local secret scan, Edge Function typecheck, and PostgreSQL fixture were not run because `gitleaks`, `deno`, and PostgreSQL binaries are unavailable.

## Not established

No complete browser matrix, accessibility audit, performance benchmark, two-user backend isolation suite, live auth/integration run, offline multi-device suite, Android UI test, or physical device test was executed in this review. No lint script is defined. Existing reports describe earlier local browser and PostgreSQL fixture work; see [PRODUCTION_READINESS_REPORT.md](PRODUCTION_READINESS_REPORT.md) and [FINANCIAL_INTEGRITY_REPORT.md](FINANCIAL_INTEGRITY_REPORT.md).

The passing local suite is not a release sign-off. See [RELEASE_STATUS.md](RELEASE_STATUS.md).
