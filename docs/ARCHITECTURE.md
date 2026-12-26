# Architecture

The client is a React and TypeScript single-page application built with Vite. `src/store/LedgerContext.tsx` coordinates application state and actions; `src/lib/` contains finance calculations, Supabase repository access, offline synchronization, and domain helpers. UI modules are under `src/pages/` and `src/components/`.

Supabase provides Auth, PostgreSQL, Storage, and Edge Functions. Database change history is under `supabase/migrations/`; backend handlers are under `supabase/functions/`. Telegram workflows are implemented as Edge Functions. The PWA service worker is `public/sw.js`.

This is a source-level architecture summary. Deployed configuration, live routing, service-worker recovery, and integration behavior have not been independently verified. The repository currently has no native Android/Capacitor project. See [RELEASE_STATUS.md](RELEASE_STATUS.md).
