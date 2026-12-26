# Expensa production readiness

**Verdict: Not ready for production**

## Changes in this iteration

- Added migration 0012 for atomic transaction and wallet balance changes.
  It locks affected wallets in a consistent order and uses stable transaction IDs
  for repeated writes. Edits and deletes compare the previous transaction
  details and stop on a conflicting change.
- Routed new transaction adds, edits, deletes and transfers through the
  persistent offline queue and atomic operation. Pending transaction changes
  are reflected in balances when merging a cloud refresh.
- Prevented failed cloud reads from being treated as empty accounts.
- Added transaction amount and wallet validation and rounded loan repayment
  arithmetic to cents.
- Deferred the receipt scanner and separated React and Supabase into
  independently cached build chunks.

## Verification

- Production build passed. The application entry is approximately 201 kB
  (51 kB gzip), with separate React and Supabase chunks of approximately
  223 kB and 233 kB. These dependencies are still needed at startup.
- Local automated tests cover queue retries and pending balance reconciliation.
  Final regression passed all 102 tests across 13 files.
- Browser verification could not be completed. The local preview timed out
  in the in-app browser, and the Chrome window could not be inspected.

## Remaining release work

- Migration 0012 has not been applied or tested against PostgreSQL. Verify
  concurrent writes, transfer rollback, retries after commit, and conflicts in
  a disposable database before deployment.
- Legacy queued writes and bill and loan flows still use separate writes.
  Their atomicity and offline recovery remain incomplete.
- Conflicting changes stop the queue. A user-facing reconciliation workflow
  is still needed. Cross-tab queue coordination and storage failure recovery
  also need verification.
- Live registration, session refresh, Telegram delivery, category sync,
  backup restoration and desktop/mobile end-to-end checks remain unverified.
- Independent security assessment and release approval remain outstanding.
- No deployment or live data changes were made.
