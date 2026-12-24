---
name: next-idea
description: >-
  Audit NemTilbud for missing essential features and propose ranked next ideas grounded in the repo, then add the chosen idea to docs/ideas.md. Use when asked what feature to design next, what essentials are missing, or to pick the next app idea.
---

# Next idea

Finds genuine, unbuilt gaps in NemTilbud, proposes ranked candidates grounded in the codebase, and appends the user's chosen idea(s) to `docs/ideas.md`. Read-only until the user picks an idea: change no files and create no GitHub issues before they choose.

## Instructions

1. **Gather current state.** Read in parallel before proposing anything:
   - `docs/ideas.md` (existing ideas and its entry format)
   - `GLOSSARY.md` (domain terms to reuse accurately)
   - `.out-of-scope/` and `docs/adr/` titles (plus any ADR relevant to a candidate gap)
   - Open and recently closed GitHub issues (`gh issue list --state open --limit 50 --json number,title,labels` and `--state closed --limit 30 --json number,title,closedAt`)
   - Recent commits (`git log -n 15 --oneline`) and the live feature surface: `src/server/db/schema.ts`, `src/client/App.tsx`, main views under `src/client/components/`, `public/manifest.webmanifest`, `.github/workflows/`, and `docs/research/`

   If an area looks missing, verify with a targeted search or file read before claiming it is absent. Done when every tracked idea, open issue, recent shipped feature, explicit exclusion, and core user flow is checked.

2. **Identify real gaps.** Skip anything already implemented, already listed in `docs/ideas.md` or open issues, or excluded by `.out-of-scope/` or an ADR.
   - Evaluate the app across the user's real weekly loop: planning at home (discovery, filtering, price history, watches, notifications, trip planning) and shopping in the store (grouping, totals, editing, sharing, offline reliability).
   - Prioritize **3–5 essential/high-value candidate ideas**, ranked by user impact. For each candidate, state: what is missing today (citing exact files), why it matters, and a concise design angle.
   - Add a brief **smaller improvements** list for useful polish or data-source follow-ups, plus one line mentioning relevant explicit exclusions so they are not re-proposed.
   - Name one clear recommendation and why it matters most right now.

   Done when every candidate is verified missing, non-duplicate, uses `GLOSSARY.md` terminology, and cites the files backing each claim.

3. **Present and wait.** Present the ranked ideas concisely (in Danish, per `AGENTS.md`), with clickable `file://` links for referenced files, and end with the recommendation. Stop and wait for the user to choose one or more ideas (or supply their own) before editing anything.

   Done when the user has explicitly selected which idea(s) to save.

4. **Record the choice in `docs/ideas.md`.**
   - Append the chosen idea(s) to `docs/ideas.md` using the exact format documented in that file (current local date, short title, area tag, and concise description reflecting the problem/goal and any constraints the user added).
   - Place them under `## Idéer` — or `## Under design` only if the user explicitly asks to start designing right away.
   - Reply briefly confirming what was added, with a clickable link to `docs/ideas.md`. Only move an idea to GitHub Issues later, when it has been designed/clarified (as `docs/ideas.md` describes).

   Done when `docs/ideas.md` contains the selected idea(s) in its documented format and no other files were modified.
