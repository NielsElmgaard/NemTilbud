---
name: next-tickets
description: "Recommends which open issues to start next, which can run side by side as parallel worktree lanes without editing the same files, and which undecided issues (hidden gates) and ready-for-human issues must be settled before each lane starts, from labels, blocking edges, comments and open PRs. Read-only: changes nothing unless the user says yes to its offer. Use when asked what to work on or start next, which issues can run in parallel, what to prioritise, or what to triage first."
---

# Next tickets

Recommends **lanes**: issues that can run at the same time, each in its own `claude --worktree` checkout,
without colliding; the undecided issues to settle before each lane starts; and the `ready-for-human`
issues (a decision, a production step) Niels runs beside the lanes. The labels are the ones
`docs/agents/triage-labels.md` maps. The recommendation is read-only: change nothing on the tracker or in
the repo unless the user says yes to the offer in step 5.

## Instructions

1. **Gather the facts.** From the checkout, run:

   ```
   python3 ${CLAUDE_SKILL_DIR}/scripts/group_tickets.py
   ```

   It groups every open issue into Ready (`ready-for-agent`), Ready for human (`ready-for-human`),
   Blocked, In progress (an assignee or an open PR that closes it) and Needs a decision (everything
   else: `needs-triage`, `needs-info`, unlabelled), leaves `wontfix` out, and lists the open worktree
   lanes. A Ready or Ready for human line shows the Blocked issues it **frees** (it is their only open
   blocker), the ones it **unblocks** (it is one of their open blockers), and the issues it is **named
   by**: a Needs a decision issue, or a Blocked one with only `(GitHub)` blockers, whose body names it
   outside its Parent section. A Blocked issue with `ready-for-human` is marked **human**; it counts
   toward no lane's frees or unblocks. A Blocked line marks each blocker `(GitHub)` or `(text)`: edges
   from GitHub dependencies are facts; a `(text)` edge, taken from the body's "Blocked by" section or
   line, is checked in step 2. Done when you have the five groups and the open lanes.

2. **Read every Ready issue**, every Ready for human one, every In progress one, and every Blocked one
   with a `(text)` blocker, **comments included**: `gh issue view <n> --json number,title,body,comments`.
   Comments often carry findings that overturn the body. Read the ADRs and `GLOSSARY.md` entries they
   name. First check each `(text)` blocker: the sentence naming it must say this issue waits for it. A
   sentence that puts this issue first ("land it before #10") is an implied order the other way, not a
   blocker; an issue whose open blockers were all misread is Ready. Then read each issue a Ready line is
   **named by**, only for a sentence that puts it before that Ready issue. Note per Ready and In
   progress issue, and the area and implied order of each Ready for human one:

   - **Area**: the files it edits, with their tests, from the paths the body names and the code they
     point at. Two issues share an area when they edit one file. A Ready for human issue that edits no
     files, such as a decision or a production run, has none.
   - **Implied order**: a body says one open issue goes before or after another, and GitHub's
     dependencies don't record it. Check every body read here, since an order can be written on either
     issue. A Ready issue whose implied predecessor is still open waits, even one that needs a decision.
   - **Broad**: it edits a shared file: `.github/workflows/`, `package.json`, `package-lock.json`,
     `wrangler.jsonc`, `AGENTS.md`, `GLOSSARY.md`, or adds a numbered file to `migrations/d1/` or
     `docs/adr/` (two lanes would take the same number). Count the files the change edits, not the ones
     its code reads at runtime. A broad issue runs alone.
   - **Open question** (Ready only): the body or a comment still asks for a decision. It is held back for
     the user, whatever its label says.

   Also compare titles and bodies across Ready and In progress: two issues that ask for the same work are
   a duplicate, both held back until the user picks one; an In progress one keeps running. Done when
   every `(text)` blocker is confirmed or misread, every named-by issue is read for an order, and every
   Ready, Ready for human and In progress issue has its area, implied order (or none), and for Ready,
   whether it is broad or carries an open question.

3. **Choose the lanes.** Recommend as many new lanes as these rules allow, up to three, since each lane
   needs the user's attention:

   - Lanes edit **disjoint areas**. Two issues in the same area run one after the other in one lane.
   - An **In progress** issue is a running lane: its area is taken, and a new lane starts elsewhere.
   - A broad issue is a lane alone, with no other lane beside it, running ones included.
   - Among issues that fit, prefer the one that frees the most others, then the one that unblocks the
     most, then the lowest number.
   - A **Ready for human** issue runs beside the lanes and doesn't use one of the three. It takes an area
     only for the files it edits, so a lane in that area waits for it, or it waits for the lane.

   For each lane, name what it picks up next once its issue merges: an issue it frees, or the next issue
   in its area, never a **human** one. A Blocked **human** issue whose only open blocker is a lane issue
   goes in the You row of step 5, after that issue. Done when every Ready issue is in a lane or held back
   with a reason, and every Ready for human issue runs beside the lanes, waits for a lane, or has a lane
   waiting for it.

4. **Hunt the hidden gates.** A lane's **issues** are its issue and everything step 3 named it picking
   up next. Read every Needs a decision issue, comments included:

   ```
   gh issue list --state open --search "-label:ready-for-agent -label:ready-for-human -label:wontfix" --limit 100 --json number,title,body,labels,comments
   ```

   Judge every Needs a decision and Ready for human issue against every lane issue: if it were settled
   one way or the other, would that issue build something different? It is a **gate**, and goes
   **before** the earliest lane issue it changes, when:

   - Its outcome would change that issue's scope, inputs, domain definition, keys or acceptance
     criteria. Judge by the **widest plausible outcome**, not the likeliest: research that will probably
     end in "only extra fields" can still turn up cases the issue's definition never considered.
   - It exposes a **gap**: inputs the lane issue's rules do not decide (a title shape a splitting issue
     neither splits nor explicitly leaves whole).
   - It **overlaps** the lane issue: asks for work it may already do, so it ends in "covered by #n".
   - It is a **prerequisite in disguise**: filed as "revisit after X", it actually breaks X's input.
   - It **names** the lane issue, or its parent, as where something is decided.

   It is **additive**, not a gate, when every plausible outcome only adds to the lane issue later at small
   cost (a nullable column, an extra field). Sharing only a file is not enough either.

   Then give each gate its **ripple**: what else in the plan changes, depending on how it is decided. A
   Ready for human gate has the ripple **Blocks**, and step 5 offers to record it as a blocking edge.

   - **Drops**: an outcome removes or shrinks a lane issue, so the lane reaches its next one sooner.
   - **Opens**: an outcome releases a held-back issue or turns into new issues.
   - **Blocks**: an outcome adds a dependency to an issue, or moves work into another lane's area.
   - **Crosses**: it gates issues in two lanes, so it comes before both lanes start.

   Done when every Needs a decision and Ready for human issue × lane issue pair is judged gate, additive
   or unrelated, and every gate has its earliest lane issue and its ripple (or none).

5. **Report.** The user reads the report top to bottom and works it in order. Name each issue with its
   number and a short title at first mention, and its number alone after. If something said earlier in
   the conversation no longer holds after reading the comments, correct it at the top.

   1. **Plan**: one table, a row per new lane, and a last row, **You**, for the Ready for human issues
      and the Blocked **human** ones whose only open blocker is a lane issue. For example:

      | Lane | Area | Decide first | Issues, in order | Ripple |
      | --- | --- | --- | --- | --- |
      | A | offers schema | #100 | #102 → #103 | #100 may widen #103. |
      | B | client | none | #110 | none |
      | You | none | #88 (before #105) | #108 (after #107) | #88 blocks #105. |

      *Decide first* is the lane's gates, in the order it reaches their issues. *Ripple* names every
      issue and lane an outcome changes. Every cell holds issue numbers and short phrases, never a title:
      a long cell makes the terminal wrap the table into an unreadable box. Under the table, one line
      names the running lanes and what they hold ("#28 runs in `issue-28` and holds `src/server/sync`").
   2. **Order of work**: one numbered list across all lanes, one action per step, in the order the user
      does them. Gates that cross lanes come first, then each lane's gates right before its first issue.
      A decision step names the decision in one clause. A lane's start step carries its commands in a
      code block, built as in [references/starting-a-lane.md](references/starting-a-lane.md). Mark the
      steps that run side by side ("steps 4–6 run while lane A builds"). Production steps (sync,
      backfill dry-run, backfill apply) are Niels', each its own step, since each needs his yes.
   3. **Watch for**: one line per ripple, written outcome → consequence ("If #100 finds per-variant
      prices, #103 needs a price per Product, and lane A waits"). Add each implied order and misread
      `(text)` blocker from step 2, each additive issue with why it doesn't gate, and every Needs a
      decision issue that changes stored keys or needs a backfill: it lands before the issue that runs
      the backfill, so one dry-run and one apply cover them all.
   4. **Held back**: a table of each Ready issue left out: issue, reason (area taken by a lane or a
      running lane, broad, implied order, open question, duplicate, the lane limit), and what releases
      it.
   5. **Offer, then wait**: for each implied order from step 2, and each Ready for human gate from step 4,
      offer to record it as a blocking edge, as the **Blocking** line of
      `docs/agents/issue-tracker.md` says. Record only the edges the user says yes to: no label, comment
      or body edit goes with them.

   The decisions are the user's: offer to suggest one per gate, and leave labels as they are. Blocked
   issues, and the Needs a decision issues no lane waits on, are context: mention their counts in one
   line. Give an unread issue's group and count only, never its urgency. Done when the report is given
   and nothing on the tracker or in the repo has changed that the user didn't say yes to.

## Reference files

- **Starting a lane**: read [references/starting-a-lane.md](references/starting-a-lane.md) in step 5, to
  write each lane's start step and removing the lane.
- **Grouping script**: run `scripts/group_tickets.py` in step 1. It only reads.

## Dependencies

- Python 3.10+, standard library only.
- `git`, and the GitHub CLI `gh`, signed in (`gh auth status`). Without `gh`, the script stops with a
  message and nothing is recommended from guesses.
