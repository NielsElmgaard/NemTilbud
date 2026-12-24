## Chat

- Always reply in Danish.
- Afslut ethvert substantielt endeligt svar med `## Næste skridt`. Færdiggør godkendt arbejde først. Medtag kun det, som Niels skal gøre, for at denne anmodning kan afsluttes. Ved et beslutningsoplæg kvalificerer den anbefalede handling i situationen sig også; dette giver ikke tilladelse til udførelse. Udelad andet igangværende arbejde, tilfældige observationer, valgfrie idéer, fastlagte værdier samt fremtidigt eller afhængighedsbestemt arbejde. Hvis ingen handling kvalificerer sig, skal du skrive `Intet andet for dig at gøre`.

## Git

- Never push directly to `main`; always create a branch and open a Pull Request.

## Production

- Ask Niels before each step that touches production, and wait for a yes to that step: a sync (`sync.yml`), a backfill dry-run, and a backfill apply (`backfill-d1.yml`). A yes to one step does not cover the next.
- Run a backfill dry-run before a backfill apply, and run the apply with a backup.
- After a change to the title-splitting or matching rules, follow the first sync that runs the new rules with a backfill: dry-run, then apply. A sync skips stored Offers whose Circular was republished under a new id, so until the backfill they keep their old Product links and show up as duplicates.
- Read-only queries against the production database need no confirmation.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`NielsElmgaard/NemTilbud`) via `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root, created lazily). See `docs/agents/domain.md`.

### Idea list

Read `docs/ideas.md` when adding an app idea or picking one to design; move promoted ideas to GitHub Issues.

