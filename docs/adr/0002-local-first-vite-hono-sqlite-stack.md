---
status: accepted
---

# Local-first Vite + React + Hono + SQLite stack

We are building NemTilbud as a single-user TypeScript application using Vite + React for the frontend, Hono for the API server, and SQLite via Drizzle ORM for storage, rather than Next.js with a hosted database. SQLite eliminates local database administration and simplifies backups while keeping expired **Offers** indefinitely for price history, and Hono can serve both the API and the built React bundle from a single container when the app is later hosted.
