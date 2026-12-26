# Expensa functional audit

## Scope
Local functional review of transaction balances, offline persistence, refresh, wallet changes, financial summaries and route loading. Security auditing and security-focused changes were outside the review scope. Remote database state and live integrations were not verified.

## Architecture
The React context maintains an optimistic dataset. Supabase provides cloud persistence, with a user-specific local cache and mutation queue. Financial balances are currently stored on wallets alongside transaction history.

## Findings
| Severity | Status | Finding |
| --- | --- | --- |
| HIGH | FIXED AND TESTED | Queue flush could overwrite changes enqueued during a request. |
| HIGH | FIXED AND TESTED | Refresh could replace pending transaction edits and deletions with cloud data. |
| HIGH | NEEDS EXTERNAL ACCESS | Cloud transaction and wallet writes are separate for ordinary queued changes. Atomicity and concurrent-device balance reconciliation remain unverified. |
| MEDIUM | FIXED AND TESTED | Queued operations with missing matches could be counted as successful. |
| MEDIUM | FIXED AND TESTED | Storage write errors were silently discarded by queue persistence. |
| MEDIUM | FIXED AND TESTED | Upcoming obligations omitted outstanding loans and non-monthly subscriptions. |
| MEDIUM | NEEDS EXTERNAL ACCESS | Telegram, OCR, market data and deployed database behavior require live integration verification. |
| LOW | FIXED AND TESTED | Initial bundle included rarely visited pages. |

## Verification
The initial local baseline passed 11 files and 91 tests. The initial production build succeeded with a 809.73 kB JavaScript entry bundle. See the completion status for the final run.

## Follow-up scope
Local queue ordering was corrected and tested. See EXPENSA_ATOMIC_SYNC_AUDIT.md, EXPENSA_FEATURE_VERIFICATION.md, EXPENSA_LIVE_INTEGRATION_REPORT.md, EXPENSA_SECURITY_AUDIT.md and EXPENSA_PRODUCTION_READINESS.md for evidence limits. npm test passed 98 tests; npm run build passed with a chunk-size warning. No live checks or deployment were performed.

