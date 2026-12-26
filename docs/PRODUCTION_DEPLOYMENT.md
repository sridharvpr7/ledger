# Production deployment plan

## Current gate

Production is not approved for change. No Production migration, Edge Function deployment, or data operation was performed. The live Production environment was not inspected, so its schema, policies, secrets, backups, and deployed function versions are unknown.

## Required controlled sequence

1. Obtain a reviewed schema and migration-history comparison between Test and Production without changing Production.
2. Review migrations in order and execute them in a disposable environment, then Test with isolated users.
3. Verify RLS, grants, Storage policies, RPC ownership, Edge Function authorization, and integrations.
4. Verify backup and restore, monitoring, alerts, rollback steps, incident contacts, and support workflow.
5. Prepare a migration plan with prechecks, expected changes, postchecks, and rollback limits. Financial schema rollback may require forward repair rather than destructive reversal.
6. Require explicit authorization before any Production migration or function deployment. Record the approver, exact artifact, and evidence.

Detailed blockers are in [RELEASE_STATUS.md](RELEASE_STATUS.md) and [PRODUCTION_READINESS_REPORT.md](PRODUCTION_READINESS_REPORT.md). No current production deployment should proceed.
