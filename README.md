# Expensa

Expensa is a React, TypeScript, and Vite personal finance application with a Supabase backend. Its current feature set and known release gaps are recorded in [the release status](docs/RELEASE_STATUS.md).

## Local development

1. Install Node.js 22 or later and npm.
2. Copy `.env.example` to `.env.local` and fill in only the public `VITE_` settings for a non-production Supabase project. Never put service-role keys or backend secrets in frontend variables.
3. Run `npm ci` and `npm run dev`.

## Checks

- `npm test` runs the Vitest suite.
- `npm run build` runs TypeScript project builds and creates the Vite production bundle.
- `npm audit --audit-level=high` checks the npm dependency tree.

The repository does not currently define a lint command or an Android wrapper. See the release status before distributing a build. No production migration or deployment should be performed from this repository without the required review and explicit authorization.

## Documentation

The `docs/` directory includes feature, financial integrity, security, integration, and production readiness assessments. These reports distinguish local checks from live environment verification; a local build does not establish production readiness.
