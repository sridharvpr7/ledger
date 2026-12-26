# Financial integrity report

## Evidence in this review

- `npm test` passed 20 files and 142 tests after corrections to cents-based aggregation and loan end-date clamping. This verifies the included local unit/component tests only.
- Full PostgreSQL fixture tests were not rerun because PostgreSQL binaries are unavailable in this environment. The fixture results below are previously recorded evidence in this repository, not new evidence from this review.

## Previously recorded PostgreSQL fixture evidence

scripts/verify_financial_postgres.py creates a new local cluster and applies
0012–0015 to a financial schema fixture. Run on Windows with a PostgreSQL bin
directory containing initdb, pg_ctl and libpq.dll.

    python scripts/verify_financial_postgres.py PATH_TO_POSTGRES_BIN

The test passed concurrent wallet changes, transfers in opposite directions,
rollback after a failed insert, repeat submission, stale edit/delete rejection,
bill and loan payment retries, loan edit preservation of repaid principal and
rejection of deleting a repaid loan.

## Changes and remaining issues

| Severity | Root cause and location | Reproduction | Fix and retest |
| --- | --- | --- | --- |
| High | Separate transaction and wallet writes, migration 0012. | Interrupt a transfer or submit concurrent changes. | Atomic function locks wallets in ID order. Fixture tests passed. |
| High | Bill and loan payments previously changed multiple rows separately, migration 0013. | Interrupt payment between obligation and wallet updates. | Atomic payment and linked ledger entry. Fixture retry tests passed. |
| High | Stale edits could overwrite repayments, migration 0014. | Edit a loan after a payment from another device. | Compare prior values and preserve repaid principal. Fixture edit/retry tests passed. |
| High | Goal and wallet were updated separately, migration 0015. | Retry a contribution after commit. | Atomic contribution with a receipt. Concurrent retry fixture passed. |
| High | Old queued absolute balances can overwrite newer balances, supabaseRepo flushQueueSnapshot. | Replay a legacy wallet update after a concurrent change. | Replay blocked for legacy entries. Manual reconciliation remains open. |
| Medium | Linked payment reversals are missing. | Attempt to delete a linked payment. | Editing/deleting is blocked; reversal remains Replay blocked for legacy entries. Manual reconciliation remains open. |

Full Supabase migration compatibility and live database behavior remain
unverified. The fixture is not a complete Supabase installation.
