---
status: accepted
---

# Cloudflare Workers, D1, and GitHub Actions cloud hosting

Extends [ADR-0002](0002-local-first-vite-hono-sqlite-stack.md), superseding its single-container hosting assumption while retaining Vite + React, Hono, and SQLite via Drizzle ORM.

We host NemTilbud as a single Cloudflare Worker (`src/server/worker.ts`) using Workers Static Assets for the built React frontend (`dist/client` with SPA fallback routing) and Cloudflare D1 (SQLite) for persistence on a free `*.workers.dev` subdomain with automatic HTTPS. Rather than paying for an always-on container/VPS or using free platforms that sleep on idle, Cloudflare Workers + D1 provides zero-cost, 24/7 instant availability for mobile **Shopping List**, **Offers**, **Price Verdicts**, **Next-Week Warnings**, **Watch Matches**, and **Trip Plan** access while preserving SQLite as the single database engine across local development (`better-sqlite3`), automated tests, and production.

Because Cloudflare Free limits Worker requests to 10 ms CPU time and 50 subrequests, full **Circular** synchronization across all active **Chains** and off-platform SQL backups run in GitHub Actions (Node.js runtime) rather than inside Worker HTTP handlers. Automated deployment on push to `main` also runs in GitHub Actions (`.github/workflows/deploy.yml`), verifying `typecheck`, `test`, and `build` before applying D1 SQL migrations (`migrations/d1/`) and deploying via Wrangler.

## Consequences

- `src/server/app.ts` and all domain services must remain free of Node-only imports (`node:*`, `better-sqlite3`, `@hono/node-server`) and interact with the database exclusively through the shared async `AppDatabase` / `DrizzleDb` interface (`src/server/db/database.ts`). Node static asset serving is isolated to `src/server/node-static.ts` and wired from `src/server/index.ts`.
- Because Cloudflare D1 rejects explicit `BEGIN`/`COMMIT`/`ROLLBACK` and `PRAGMA` statements, atomic multi-statement writes must use Drizzle/D1 `batch(...)`, affected row counts must use `getAffectedRows(...)`, and D1 schema/seed files (`migrations/d1/*.sql`) must stay free of `PRAGMA` and transaction statements.
- Local development (`npm run dev`) and the Vitest suite continue using fast local SQLite (`createDatabase`) without requiring Cloudflare emulators or `APP_PASSWORD` configuration.
- Cloudflare-specific runtime bindings (`DB`, `ASSETS`) are isolated to `src/server/worker.ts` and `wrangler.jsonc`, keeping the application portable if hosting requirements change later.
