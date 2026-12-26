# Feature verification

The route inventory comes from `src/App.tsx`. Existing local tests exercise
selected flows, with the following evidence limits.

| Feature | Status | Evidence or remaining work |
| --- | --- | --- |
| Authentication | PARTIAL | Local signup, login and logout tests |
| Overview | PARTIAL | Navigation and calculation tests |
| Transactions and transfers | PARTIAL | Critical local balance and CRUD tests |
| Wallets | PARTIAL | Editing and local balance tests |
| Categories | PARTIAL | Rename, deletion and picker tests |
| Budgets | PARTIAL | Calculation tests |
| Goals | PARTIAL | Navigation coverage only |
| Calendar | PARTIAL | Navigation coverage only |
| Statistics | PARTIAL | Calculation and navigation coverage |
| Net worth | PARTIAL | Calculation tests |
| Investments | PARTIAL | Investment calculation tests |
| Loans | PARTIAL | Repayment and calculation tests |
| Bills | PARTIAL | Local payment test |
| Subscriptions | PARTIAL | Cost calculation tests |
| Reminders | PARTIAL | Local reminder interactions |
| Receipt scanner | PARTIAL | Mocked draft retry and UI tests |
| AI insights | PARTIAL | Local insights calculation tests |
| Telegram | PARTIAL | Local UI and transaction tests |
| Notifications | PARTIAL | Local reminder and notification tests |
| Settings and profile | PARTIAL | Selected settings tests |
| More and design system | PARTIAL | Route rendering coverage |

Full CRUD, persisted database behavior, empty and loading states, boundary
inputs, and device responsiveness still require systematic verification.
No route receives PASS on rendering alone.

## Follow-up

The local suite passed 100 tests in 13 files. Secondary route loading is now
asynchronous and navigation tests await the corresponding screen. Feature
statuses remain partial pending comprehensive persisted and browser checks.
