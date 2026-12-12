## Chat

- Always reply in Danish.
- Whenever you wait for a reply from the user, end with a concrete recommended next step.

## Git

- Never push directly to `main`; always create a branch and open a Pull Request.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`NielsElmgaard/NemTilbud`) via `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root, created lazily). See `docs/agents/domain.md`.

## Svarformat

Afslut ethvert substantielt endeligt svar med `## Næste skridt`. Færdiggør godkendt arbejde først. Medtag kun det, som Niels skal gøre, for at denne anmodning kan afsluttes. Ved et beslutningsoplæg kvalificerer den anbefalede handling i situationen sig også; dette giver ikke tilladelse til udførelse. Udelad andet igangværende arbejde, tilfældige observationer, valgfrie idéer, fastlagte værdier samt fremtidigt eller afhængighedsbestemt arbejde. Hvis ingen handling kvalificerer sig, skal du skrive `Intet andet for dig at gøre`.

