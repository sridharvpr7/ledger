# Backup and recovery status

The application contains local JSON/CSV export and backup restore paths (`src/lib/backup.ts`, exposed from Settings). Local export/restore tests exist. These establish client behavior only; they do not establish server backups or successful restoration of a Supabase project.

No production backup schedule, retention policy, point-in-time recovery configuration, or restore drill was verified in this review. Before launch, record the provider configuration, backup owner, frequency, retention, encryption/access controls, recovery point and time objectives, and a tested disposable-environment restore procedure. Never use Production for a test restore.

See [RELEASE_STATUS.md](RELEASE_STATUS.md). Production backup and recovery readiness is blocked pending operator access and evidence.
