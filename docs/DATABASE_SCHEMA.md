# Database schema and migration status

The Supabase schema history is stored in `supabase/migrations/`. Migrations 0001–0011 are existing history. The current worktree also contains local migrations 0012–0022, including atomic ledger/payment operations, financial edits, goal contributions, saving challenges, credit-card/negative-balance behavior, goal/loan history, account deletion cascade handling, and private media access.

No migration was applied during this review. The remote Test and Production migration histories were not queried, so the applied state of migrations 0012–0022 is unknown. Production must remain untouched. The duplicate migration 0017 was renumbered locally as 0020; confirm remote history and ordering before applying. Migration 0019 marked the media bucket public; migration 0022 changes it to private with owner-scoped reads.

For schema objects, RLS, grants, and known financial concerns, see [FINANCIAL_INTEGRITY_REPORT.md](FINANCIAL_INTEGRITY_REPORT.md), [SECURITY_AUDIT_REPORT.md](SECURITY_AUDIT_REPORT.md), and [RELEASE_STATUS.md](RELEASE_STATUS.md). These do not replace a full deployed-schema comparison.
