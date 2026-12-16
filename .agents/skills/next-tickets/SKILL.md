---
name: next-tickets
description: Order the open issues into the sequence to work them in, surfacing hidden gates where an undecided or needs-triage issue changes what a ready ticket builds. Use when asked which issue to take next, what to prioritise, or in what order to work the backlog.
---

# Next tickets

Turn the open backlog into a working order: what to start now, what runs alongside, and what must be settled before what. The tracker's own edges are the easy part. The value is the **hidden gates**: an issue nobody marked as blocking whose outcome changes what another ticket builds.

This is read-only. Change no labels, edges or bodies unless the user asks afterwards.

## 1. Gather

Read every open issue in full: body, **every comment**, labels, native blockers, parent and sub-issues (see `docs/agents/issue-tracker.md`). Comments often carry findings that overturn the body; an order built on the body alone goes stale. Read the ADRs and `GLOSSARY.md` entries the issues name, since a gate usually shows up as a change to one of them.

Done when you can state, for each issue, what it decides or builds and its triage state.

## 2. Map the declared edges

Collect native blockers plus edges written as text ("Depends on", "Blocked by", "Revisit once", "Best decided together with"). From them find the **frontier** (open issues with no open blocker) and the **critical path** (the longest chain to the work's goal, usually through a production rollout).

## 3. Hunt hidden gates

Check every undecided issue (`needs-triage`, `needs-info`, research, "Decide:", prototype) against every `ready-for-agent` / `ready-for-human` ticket and the ADRs behind them. For each pair ask: if this issue were settled one way or the other, would that ticket build something different?

It is a **gate** when the outcome would change the ticket's scope, inputs, domain definition, keys or acceptance criteria. Then the decision must land before that ticket starts. Gate on the **earliest** affected ticket, not the whole chain, so unaffected work keeps moving.

Judge each pair by the issue's **widest plausible outcome**, not its likeliest. Research that will probably end in "only extra fields" can still turn up cases the ticket's definition never considered (a new data source listing variants where the title shows none). That widens the ticket's scope, so it is a gate.

It is also a gate when the issue exposes a **gap**: inputs the ticket's rules do not decide. An example is a title shape that a splitting ticket neither splits nor explicitly leaves whole.

It is not a gate when every plausible outcome only **adds** to the ticket later at small cost (a nullable column, an extra field). Name it and let the ticket go ahead.

Also look for a **prerequisite in disguise**: a bug filed as "revisit after X" that actually breaks X's input. Example: an expansion bug that makes a splitting ticket produce a broken alternative. That bug goes before X, not after.

Done when every undecided issue × ready ticket pair has been judged gate, additive or unrelated.

## 4. Place the rest

- **Batch production steps.** Issues that change stored keys or need a backfill land before the ticket that runs the backfill, so one dry-run and one apply cover them all (AGENTS.md: each production step needs Niels' yes).
- **Obsolete.** An issue that another issue's outcome makes moot goes after it, as a check or a close.
- **Needs later data.** An issue that should run on data produced by other work, such as proposing merges after a split, goes after that work and after any decision that changes the same data.
- **Speculative.** A prototype or large research effort never blocks deterministic work. It comes late, measured against the result of that work.
- **Human steps.** Mark `ready-for-human` and production steps as Niels'.

## 5. Report

1. **Hidden gates**: a table with the issue, what it changes in which ticket, and the ticket it must be settled before. Each row says why.
2. **Not gating**: one line each for the undecided issues that are additive, obsolete or later, and why.
3. **Order**: phases with parallel lanes, critical path first. Each row gives the issue and why it sits there.
4. **Decisions needed**: the gating decisions only Niels can make, earliest gate first.

If something you said earlier in the conversation no longer holds after reading the comments, correct it at the top.
