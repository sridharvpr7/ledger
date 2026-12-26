# Feature verification matrix

| Feature | Local evidence | Status |
| --- | --- | --- |
| Overview and navigation | Chrome desktop and mobile demo | Partial |
| Transactions | Chrome expense create/edit, income and transfer | Partial |
| Bills and loans | Chrome edit and payment/repayment; PostgreSQL fixture | Partial |
| Offline shell | Chrome offline reload after installation | Partial |
| Offline queue | Unit retry and merge tests; Web Locks used for flushing | Partial |
| Wallets, calendar, statistics, budgets, goals | Navigation smoke and existing unit tests | Partial |
| Investments, subscriptions, net worth | Navigation smoke and existing unit tests | Partial |
| Reminders, categories, insights, settings | Navigation smoke and existing unit tests | Partial |
| Authentication and session refresh | Local tests only | Live unverified |
| Telegram and category synchronization | Local tests only | Live unverified |
| Backup and restoration | Local parsing/export tests | Live unverified |
| Security assessment | Not performed | Blocked |

Browser checks use a fresh demo context and local production preview. They do
not establish real account behavior. Run scripts/browser_e2e.mjs with a
Playwright Core installation and CHROME_EXECUTABLE set to a Chrome executable.
Set PLAYWRIGHT_CORE_PATH if the driver is installed outside the project.
