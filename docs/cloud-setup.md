# Cloud-opsætning: Cloudflare Workers + D1 + GitHub Actions

Denne guide beskriver de få manuelle engangstrin, der skal til for at deploye NemTilbud gratis på Cloudflare Workers + D1 (`*.workers.dev`) med automatisk deploy fra GitHub Actions på merge/push til `main`.

## Forudsætninger

- En gratis Cloudflare-konto (kræver ikke kreditkort).
- Adgang til GitHub-repository'et (`Settings -> Secrets and variables -> Actions`).
- Node.js 22 lokalt til engangskommandoer med Wrangler.

## 1. Opret D1-databasen i Cloudflare

Log ind på Cloudflare via Wrangler og opret D1-databasen `nemtilbud`:

```bash
npx wrangler@4 login
npx wrangler@4 d1 create nemtilbud
```

Kommandoen udskriver et `database_id` (UUID). Gem det på én af to måder:

- **Mulighed A (anbefalet):** Erstat `"REPLACE_WITH_D1_DATABASE_ID"` i [`wrangler.jsonc`](../wrangler.jsonc) og commit ændringen.
- **Mulighed B:** Lad `wrangler.jsonc` stå uændret og tilføj `database_id` som GitHub-secret `CLOUDFLARE_D1_DATABASE_ID` (trin 4).

Hvis du vil initialisere skema og standarddata (**Chains**, **Categories** og `app_settings`) med det samme før første CI-deploy, kan du køre:

```bash
npx wrangler@4 d1 migrations apply nemtilbud --remote
```

> Samme migration køres automatisk og idempotent ved hvert deploy i GitHub Actions.

## 2. Konfigurér secrets på Cloudflare Workeren

For at beskytte alle `/api/*`-endpoints (undtagen `/api/health` og `/api/auth/*`) med password-login og 90-dages `HttpOnly`-cookie, sættes `APP_PASSWORD` som Worker-secret i Cloudflare:

```bash
npx wrangler@4 secret put APP_PASSWORD
```

Valgfrit kan du også sætte en særskilt HMAC-nøgle til session-cookies:

```bash
npx wrangler@4 secret put SESSION_SECRET
```

For at aktivere manuel **Opdater tilbud nu** fra sky-UI'et via GitHub Actions (`workflow_dispatch`), sættes disse Worker-secrets/variabler:

```bash
npx wrangler@4 secret put GITHUB_SYNC_TOKEN
npx wrangler@4 secret put GITHUB_REPOSITORY
```

- `GITHUB_SYNC_TOKEN`: Et GitHub Personal Access Token (fine-grained) med **Actions: Read and write** på dit repository.
- `GITHUB_REPOSITORY`: Repository i formatet `ejer/repo` (fx `NielsElmgaard/NemTilbud`).

> Når `APP_PASSWORD` ikke er sat lokalt (`npm run dev`), er login slået fra, og uden `GITHUB_SYNC_TOKEN`/`GITHUB_REPOSITORY` kører manuel synkronisering synkront i processen.

## 3. Opret Cloudflare API Token og find Account ID

1. Åbn Cloudflare Dashboard -> **Workers & Pages -> Overview**, og kopiér dit **Account ID** fra højre sidepanel.
2. Gå til **My Profile -> API Tokens -> Create Token**:
   - Start fra skabelonen **Edit Cloudflare Workers** (eller **Create Custom Token**).
   - Sørg for, at tokenet har følgende Account-tilladelser:
     - `Workers Scripts`: **Edit**
     - `D1`: **Edit**
   - Opret og kopiér API-tokenet (vises kun én gang).

## 4. Tilføj secrets i GitHub Actions

Gå til **GitHub Repository -> Settings -> Secrets and variables -> Actions -> New repository secret** og opret:

| Secret | Påkrævet | Beskrivelse |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Ja | API-token fra trin 3 |
| `CLOUDFLARE_ACCOUNT_ID` | Ja | Account ID fra trin 3 |
| `CLOUDFLARE_D1_DATABASE_ID` | Ja (til `sync:d1`) | D1 `database_id` fra trin 1 (bruges både af `sync.yml` og som fallback i `deploy.yml` hvis ikke indsat i `wrangler.jsonc`) |

## 5. Deploy og verificér

- Merge eller push til `main` (eller kør workflowet **Deploy** manuelt under GitHub **Actions -> Deploy -> Run workflow**).
- Workflowet [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) kører `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, anvender `migrations/d1/*.sql` mod remote D1 og deployer Workeren med `dist/client`.
- Når deployet er færdigt, udskrives din `https://nemtilbud.<subdomæne>.workers.dev`-URL i job-loggen:
  - `GET /api/health` skal returnere `{"ok":true}`.
  - Åbn forsiden i browser/mobil og log ind med din `APP_PASSWORD`.
- Natlig **Circular**-synkronisering kører automatisk kl. 03:00 UTC (04:00 dansk vintertid) via [`.github/workflows/sync.yml`](../.github/workflows/sync.yml) (`npm run sync:d1`), og kan også startes manuelt fra UI'et når `GITHUB_SYNC_TOKEN` og `GITHUB_REPOSITORY` er sat på Workeren.

## 6. (Valgfri) Migrér eksisterende lokal database til D1

Hvis du allerede har en lokal SQLite-database (`data/nemtilbud.db`) med prishistorik (**Circulars** og **Offers**), **Products**, **Shopping List**, **Watches**, **Watch Matches**, **Alias Rules** og indstillinger, kan du eksportere den til D1-kompatibel SQL og importere den én gang i Cloudflare D1:

1. Sørg for at D1-skemaet allerede er oprettet (via `npx wrangler@4 d1 migrations apply nemtilbud --remote` eller første deploy).
2. Eksportér den lokale SQLite-database (bruger `DATABASE_PATH` eller `data/nemtilbud.db` som standard; angiv evt. `--db <sti>`):

```bash
npm run db:export-d1 -- --out nemtilbud-d1-export.sql
```

3. Kør eksportfilen mod remote D1 via Wrangler:

```bash
npx wrangler@4 d1 execute nemtilbud --remote --file=nemtilbud-d1-export.sql
```

4. Slet den midlertidige eksportfil lokalt bagefter, så den ikke bliver committet:

```bash
rm nemtilbud-d1-export.sql
```

> Eksporten rydder eksisterende rækker i korrekt foreign-key-rækkefølge og genindsætter alle data uden `PRAGMA`, transaktions-wrappers eller `sqlite_sequence`-ændringer, så kommandoen kan køres sikkert mod en allerede initialiseret D1-database.
