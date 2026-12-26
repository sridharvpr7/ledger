# Expensa fix log

| Severity | Root cause and change | Files | Verification |
| --- | --- | --- | --- |
| HIGH | A flush saved an old queue snapshot. Serialize flushes and acknowledge each sent version against the current queue. | src/lib/supabaseRepo.ts, src/lib/syncEngine.ts | Queue regression tests |
| HIGH | Refresh replaced pending local records. Overlay queued records and deletions on cloud results. | src/lib/syncEngine.ts, src/store/LedgerContext.tsx | Merge regression tests |
| HIGH | Transaction edits and deletions bypassed the queue. Persist transaction and wallet changes in order and retry pending writes. | src/store/LedgerContext.tsx | Local regression suite |
| MEDIUM | Wallet creation and deletion bypassed the queue. Queue changes and retain wallets with transaction history. | src/store/LedgerContext.tsx | Local regression suite |
| MEDIUM | Obligation calculation omitted loan balances and non-monthly subscriptions. | src/lib/finance.ts | Local regression suite |
| LOW | Page modules were eagerly loaded. Load selected pages on demand. | src/App.tsx | Production build |

## Queue ordering follow-up
Replaced mutations now retain their position in the offline queue. Regression: src/test/syncEngine.test.ts. Full suite passed 98 tests; build passed.

