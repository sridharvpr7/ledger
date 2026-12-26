# Atomic synchronization

## Scope and evidence

Inspected the local queue and reconciliation implementation in
`src/lib/syncEngine.ts` and the existing offline flush tests. The queue persists
mutations in local storage, acknowledges the exact sent version, and overlays
pending records during refresh.

Fixed replacement of an existing mutation moving it behind later operations.
The replacement now retains its position. The regression is covered by
`src/test/syncEngine.test.ts`.

Existing mocked tests cover failed flush retention, concurrent flush
serialization, additions during a flush, refresh overlays and storage errors.
They do not establish database atomicity or server-side idempotency after a
timeout following commit. Cross-device conflicts, concurrent balance updates,
and transfer rollback against a disposable database remain unverified.
The application is not cleared for production on this evidence.

## Follow-up

Local mocked tests now cover a lost response followed by retry and an invalid
queued update. The mock stores records by ID. This does not prove database
idempotency, transaction atomicity, or behavior after a real commit.
The complete local suite passed 100 tests.
