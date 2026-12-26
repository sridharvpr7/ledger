# Security audit report

**NOT READY — preliminary source review only.** This is not an independent security assessment. No live Test/Production policies, grants, Storage behavior, or two-user isolation were verified.

## Findings

| Severity | Finding | Local remediation / evidence | Remaining work |
| --- | --- | --- | --- |
| High | Migration 0019 creates `expensa-media` as public. Public object reads bypass the owner-folder write/update/delete policies. | Added migration 0022 to make the bucket private and add owner-scoped reads. Client now persists object paths and creates short-lived signed URLs. Media path unit test and frontend build pass for local code. | Apply only in disposable/Test after migration-history review. Test two-user read/write/delete isolation and older stored media paths. |
| High | PIN was stored as plaintext, enabling PIN lock silently defaulted to `1234`, and the biometric unlock path cleared the lock without verification. | Added salted PBKDF2 verifier, legacy PIN upgrade after successful unlock, removed the default, and disabled the unsupported passkey path. PIN verifier tests pass. | Add UI tests for setup, lock/unlock, upgrade, and persistence. Verify in supported browsers. The screen lock does not encrypt local financial data. |
| High | Linked-payment delete guard can block account deletion cascades. | Added migration 0021 exception for deletion when the owning auth user no longer exists, plus an authenticated account deletion Edge Function. | Verify the full cascade and Storage cleanup against disposable Supabase with isolated accounts. Neither change is deployed. |

## Scope not yet assessed

- Full table/view RLS and grants inventory.
- SECURITY DEFINER functions and all RPC authorization paths.
- All Edge Function request authorization, replay controls, and rate limits.
- Two-user database and Storage isolation.
- Session handling, account recovery, and local data encryption.
- Dependency advisories: `npm audit` could not reach the npm advisory endpoint in this environment.
- Independent security review and applicable privacy/legal review.

Do not describe this report as a certification or a passed security audit. See [RELEASE_STATUS.md](RELEASE_STATUS.md).
