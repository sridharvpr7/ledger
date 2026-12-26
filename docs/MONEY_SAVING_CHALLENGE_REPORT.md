# Money Saving Challenge

Release status **NOT READY** pending live Supabase verification and independent security assessment.

## Implementation

- Navigation and overview entry, responsive board, templates and custom amounts.
- Create, edit pending boxes, pause, resume, archive, history and reversal.
- Transfers into a dedicated savings wallet, with integer minor units, atomic ledger writes,
  stable operation IDs, stale amount checks and versioned edits.
- Contribution and milestone notifications, insufficient balance notices and
  approaching-date notices when the challenge page is opened.
- Savings transfers remain transfers in reports. Wallet balances already include saved funds.
- Challenge changes require a connection. Transfers wait for pending ledger changes to sync.

## Files

- `src/pages/SavingChallengesPage.tsx` and `src/lib/savingChallenges.ts`
- `src/App.tsx`, `src/components/layout/AppShell.tsx`, `src/pages/MorePage.tsx`,
  `src/pages/OverviewPage.tsx`
- `src/types/ledger.ts`, `src/store/LedgerContext.tsx`, `src/lib/supabaseRepo.ts`
- `supabase/migrations/0016_money_saving_challenges.sql` extends goals with challenge data
  and a wallet relationship. The database function commits transfers and progress together.
- `src/test/savingChallenges.test.ts`, `src/test/savingChallengesPage.test.tsx`,
  `scripts/verify_financial_postgres.py`, `scripts/browser_e2e.mjs`

## Verification and limits

Final local results

- Vitest 16 files and 111 tests passed.
- TypeScript and Vite production build passed.
- PostgreSQL 18.7 disposable fixture passed the financial and challenge checks.
- Chrome demo workflows passed at 1280px and 390px, including creation, transfer and reversal.

Local PostgreSQL fixtures exercise migration application, concurrent retries, reversals,
edits, stale confirmations, insufficient funds and notification deduplication.
The browser workflow uses demo data at desktop and mobile widths.
Live Supabase persistence and account isolation remain unverified. No deployment was made.
Date notifications are generated on page access and have no background scheduler.
The supplied attachment contained text only, so the board uses the existing theme and
a wood-toned design without a reference image.
