# Cloud-opsætning: Cloudflare Workers + D1 + GitHub Actions

Denne guide beskriver de få manuelle engangstrin, der skal til for at deploye NemTilbud gratis på Cloudflare Workers + D1 (`*.workers.dev`) med automatisk deploy fra GitHub Actions på merge/push til `main`.

## Forudsætninger

- En gratis Cloudflare-konto (kræver ikke kreditkort).
- Adgang til GitHub-repository'et (`Settings -> Secrets and variables -> Actions`).
- Node.js 26 lokalt til engangskommandoer med Wrangler. Versionen står i `.nvmrc`; kør `nvm use` i projektmappen.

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
| `BACKUP_PASSPHRASE` | Ja (til natlig backup) | Stærk adgangskode til OpenSSL AES-256-kryptering af natlige D1-SQL-backups i `sync.yml` (generér fx med `openssl rand -base64 32`) |
| `ETILBUDSAVIS_APP_API_KEY` | Nej | Nøgle til eTilbudsavis-appens API, som `sync.yml` bruger til at hente varianter til hvert **Offer** ([ADR-0012](adr/0012-app-api-enriches-tjek-v2-offers-with-variants.md)). Uden den springes varianterne over med én linje i loggen, og resten af synkroniseringen er uændret. Sæt den kun her, ikke på Workeren |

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

## 7. Natlig krypteret D1-backup og gendannelse

Ud over Cloudflare D1's indbyggede 7-dages Time Travel eksporterer [`.github/workflows/sync.yml`](../.github/workflows/sync.yml) automatisk en fuld krypteret SQL-backup af D1 efter hver natlig **Circular**-synkronisering (kl. 03:00 UTC) — eller ved manuelt workflow-kørsel med `backup: true` valgt under **Actions -> Sync Circulars -> Run workflow**.

Workflowet fejler straks, hvis `BACKUP_PASSPHRASE` mangler, sletter den ukrypterede SQL-fil før upload og gemmer kun den krypterede fil `nemtilbud-backup.sql.enc` som GitHub Actions-artifact (`nemtilbud-d1-backup-<run_id>`) med 60 dages opbevaring.

Hvis du får brug for at gendanne prishistorik (**Circulars** og **Offers**), **Products**, **Shopping List**, **Watches**, **Watch Matches** og **Alias Rules**, vælg én af disse to metoder:

### a) Hurtig rollback inden for 7 dage (D1 Time Travel, in-place)

Hvis databasen stadig findes og fejlen skete inden for de seneste 7 dage, kan du rulle den eksisterende `nemtilbud`-database direkte tilbage uden at oprette en ny database:

```bash
npx wrangler@4 d1 time-travel info nemtilbud
npx wrangler@4 d1 time-travel restore nemtilbud --timestamp=<ISO-tidspunkt>
```

### b) Fuld gendannelse fra krypteret `.sql`-backup (til en ny/tom D1-database)

> **Vigtigt:** `wrangler d1 export` udsender skema-DDL med `CREATE TABLE` uden `IF NOT EXISTS` samt eventuelle `PRAGMA`- og transaktionslinjer. Hvis du kører dumpet direkte mod en allerede eksisterende/udfyldt `nemtilbud`-database, fejler importen. Gendan derfor altid til en **ny/tom** D1-database:

1. Download artifactet `nemtilbud-d1-backup-<run_id>` fra GitHub **Actions -> Sync Circulars** og pak `nemtilbud-backup.sql.enc` ud i en arbejdsmappe.
2. Indlæs `BACKUP_PASSPHRASE` i miljøet (uden at gemme den i shell-historikken) og dekryptér med én kommando:

```bash
read -rs BACKUP_PASSPHRASE && export BACKUP_PASSPHRASE
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in nemtilbud-backup.sql.enc -out nemtilbud-backup.sql -pass env:BACKUP_PASSPHRASE
```

3. Opret en ny/tom D1-database (fx `nemtilbud-restore`), fjern eventuelle `PRAGMA`- og transaktionslinjer (`BEGIN` / `COMMIT`) fra dumpet, og importér derefter filen mod den nye database:

```bash
npx wrangler@4 d1 create <ny-db>
grep -Eiv '^(PRAGMA|BEGIN(\s+TRANSACTION)?|COMMIT)\b' nemtilbud-backup.sql > nemtilbud-backup-clean.sql && mv nemtilbud-backup-clean.sql nemtilbud-backup.sql
npx wrangler@4 d1 execute <ny-db> --remote --file=nemtilbud-backup.sql
```

4. Opdatér `database_id` (i [`wrangler.jsonc`](../wrangler.jsonc) og/eller GitHub-secret `CLOUDFLARE_D1_DATABASE_ID` samt Worker-bindingen) til den nye database, og deploy Workeren igen (`npx wrangler@4 deploy` eller via GitHub Actions **Deploy**).
5. Slet de lokale backup-filer bagefter:

```bash
rm -f nemtilbud-backup.sql nemtilbud-backup.sql.enc
```
