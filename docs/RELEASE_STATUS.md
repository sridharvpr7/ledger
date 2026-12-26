# Expensa v1.0.0 release status

Updated 2026-12-26. This is the current release gate record. Existing uncommitted application work was present before this review and has been preserved.

## Release board

| Stage | Status | Evidence and remaining gate |
| --- | --- | --- |
| 01 Product and feature completion | PARTIALLY COMPLETE | Broad feature surface and local UI tests exist. Added an explicit account deletion UI and authenticated Edge Function, but live deletion/cascade behavior is not verified. Feature-by-feature persistence/ownership coverage remains incomplete. |
| 02 Financial integrity | PARTIALLY COMPLETE | Local financial tests pass; reports describe disposable PostgreSQL fixture checks for migrations 0012–0015. Full migration chain, live concurrency, reversal workflow, and cross-device conflict recovery remain open. |
| 03 Security and privacy | BLOCKED | Local fixes now cover public media reads, plaintext PINs, fake biometric unlock, and account-delete cascade blocking. No two-user live isolation evidence, independent review, approved privacy terms, or deployed policy verification. |
| 04 QA and regression | PARTIALLY COMPLETE | `npm test` and `npm run build` passed in this checkout. No lint script; browser/device, accessibility, performance, live auth, and full integration suites are not evidenced. |
| 05 Android beta | BLOCKED | No Capacitor/native Android project or signed artifacts found. No signing identity, Android SDK build, or physical device evidence. |
| 06 Production readiness | BLOCKED | No live Test/Production schema comparison, backup restore evidence, monitoring setup, or integration verification. Production was not modified. |
| 07 Public launch | BLOCKED | No release artifact, store listing package, verified privacy URL, or authorized publication. No tag or public release created. |

No stage is VERIFIED COMPLETE. The release is NOT READY.

## Evidence recorded in this checkout

- `npm test`: 20 files passed, 142 tests passed (2026-12-26), after fixing a failed category aggregation regression.
- `npm run build`: TypeScript and Vite production build passed (2026-12-26); latest largest app chunks are about 261 kB (index), 233 kB (Supabase), and 223 kB (React), before gzip.
- `git diff --check`: exit 0; Git printed line-ending normalization warnings for existing modified files.
- `npm audit --audit-level=high`: BLOCKED before audit results because the npm advisory endpoint could not resolve in this environment (`ENOTFOUND registry.npmjs.org`). This is not a clean dependency audit.
- Local secret scan and Edge Function typecheck were not run because `gitleaks` and `deno` are unavailable. The PostgreSQL fixture was not rerun because `psql`, `pg_ctl`, and `initdb` are unavailable.
- `git status` before this review showed extensive pre-existing changes on branch `main`; none were reset, stashed, or discarded.
- New migrations 0012–0022 are present in the worktree. Their remote application state is unknown; no migration was applied during this review. The duplicate 0017 version was resolved locally by moving the challenge deletion migration to 0020; verify remote migration history before execution.
- Fixed dataset hydration so goal/loan history read errors stop account loading instead of appearing as empty history. Added two regression tests.
- Added a confirmed account deletion flow, local cache/queue cleanup, and an authenticated `delete-account` Edge Function. Migration 0021 permits linked financial history deletion only as part of auth-user cascade deletion. These server changes have not been applied or live-tested.
- Changed media persistence to store object paths, resolve short-lived private signed URLs on hydration/upload, and added migration 0022 for a private bucket and owner-scoped reads. This has not been applied or live-tested.
- Replaced plaintext PIN storage with a salted PBKDF2 verifier, removed the default `1234`, disabled the unimplemented biometric unlock path, and excluded PIN verifier data from JSON exports. PIN helper tests pass; browser lock UI and persistence are not yet end-to-end tested. The local PIN lock does not encrypt financial data stored in browser storage.
- Converted key finance aggregates to integer cents and fixed loan end-date clamping at month boundaries. Regression coverage includes decimal aggregation and leap-year/month-end dates.
- No `.env.local` was found in the tracked file inventory; no live Supabase, Telegram, or market integration was exercised.
- Android APK/AAB, physical-device validation, production validation, and public release: none.

## Known release blockers

1. Complete account deletion and prove export/deletion behavior with isolated users.
2. Finish server-authoritative financial concurrency, legacy queue reconciliation, cross-device conflict recovery, and linked payment reversals.
3. Review every migration and run the complete chain against a disposable Supabase-compatible environment; record remote Test state separately.
4. Complete RLS, grants, RPC, Storage, Edge Function, dependency, and two-user ownership tests. Obtain an independent security review.
5. Resolve privacy, retention, backup/restore, and legal review. `PRIVACY_POLICY.md` and `TERMS_OF_SERVICE.md` must not be treated as approved legal documents without review.
6. Add and validate Android packaging, secure signing, APK/AAB builds, and physical device tests.
7. Verify current Play Console requirements and prepare truthful store disclosures and assets.
8. Establish production monitoring, rollback, incident, support, and explicit-approval deployment steps.

## Findings from direct migration review

The duplicate `0017` migration was moved to `0020` locally. Confirm remote migration history before applying any new migration.

- Migration 0019 creates `expensa-media` with `public = true`. Its write/update/delete policies are folder-scoped, but public reads bypass ownership checks. Migration 0022 corrects the local schema and client behavior; deployed exposure is unknown until Test verification.
- Migrations 0013 and 0017 block direct edits/deletes of linked payment transactions. This preserves financial history but also blocks user deletion by foreign-key cascade without an explicit cascade exception. Migration 0021 adds that exception and requires disposable database verification.
- The duplicate migration version was renumbered locally; confirm the remote migration history does not already use version 0020 before applying the sequence.

## Next actions

1. Review the existing worktree changes and resolve the known financial/security blockers without discarding user work.
2. Use a disposable Test project and two isolated users to validate migrations, RLS, storage, auth lifecycle, and financial RPCs. Do not use Production.
3. Test the new account deletion flow through a disposable Supabase environment and isolated user.
4. Decide and document Android application ID and signing identity, then build and test on physical devices.
5. Re-run the release gates and update this document with exact evidence before seeking release authorization.

## Current local change ownership

This review added `.github/workflows/ci.yml`, `README.md`, `docs/RELEASE_STATUS.md`, and the canonical stage documentation files listed in the repository. The modified and untracked application, test, migration, generated, and prior audit report files were already present and were preserved.
