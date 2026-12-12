---
name: commit-push
description: >-
  Commit changes on a topic branch, push to GitHub, open a PR with the pr skill, wait for green CI, and ask before merging.
  Use when asked to commit and push, open a PR, or land changes on main.
---

Ship changes through a Pull Request and only merge after CI is green and the user confirms.

## 1. Branch and sync

Inspect `git status` and the active branch.

- If on `main`: fetch `origin/main` first so the new branch starts from up-to-date `main`. If there are uncommitted changes and `main` is behind `origin/main`, stash them before fast-forwarding `main`, then create a descriptive topic branch (`feat/...`, `fix/...`, `docs/...`) and pop the stash. Otherwise create the topic branch directly from `main`.
- If already on a topic branch associated with this work: stay on it.

Done when `HEAD` is on the topic branch (never `main`) and newly created branches start from current `origin/main`.

## 2. Commit

Review `git status` and `git diff` to verify only intended changes are included. Stage them and commit with a concise conventional commit message (`feat(...)`, `fix(...)`, `docs(...)`, etc.). If all intended changes are already committed on the branch, continue.

Done when every intended change is committed on the topic branch.

## 3. Push and open PR

Push the branch to `origin`:

```bash
git push -u origin <branch>
```

Check for an existing open PR on `<branch>` (`gh pr view` or `gh pr list --head <branch>`).

- If none exists: read and apply the `pr` skill (`.agents/skills/pr/SKILL.md`) to write the PR body, then open the PR against `main` via `gh pr create --base main --head <branch>`.
- If one already exists: update its body if the scope changed.

Done when the branch is pushed and an open PR against `main` exists with a `pr`-skill body and URL.

## 4. Wait for green CI

Watch PR checks until completion:

```bash
gh pr checks <pr-number> --watch
```

If GitHub has not registered checks immediately after PR creation, wait briefly and re-run `gh pr checks <pr-number> --watch`.

- If any check fails: inspect the failed logs (`gh run view --log-failed`), report the failure and PR URL to the user, and stop.

Done when all checks are green (or a failure is reported and the workflow stops).

## 5. Ask before merging

Report the PR URL, branch name, and green check status, and explicitly ask the user whether to merge. Stop and wait for the user's confirmation before merging.

Done when the user has been asked to confirm the merge.

## 6. Merge and cleanup (only after user confirmation)

Once the user approves merging:

1. Merge the PR on GitHub and delete the branch:
   ```bash
   gh pr merge <pr-number> --merge --delete-branch
   ```
2. Ensure local `main` is checked out and up to date, remove any leftover local topic branch, and prune remote-tracking refs:
   ```bash
   git checkout main && git pull --ff-only && git fetch --prune
   ```
   If the local topic branch still exists, delete it with `git branch -d <branch>`.
3. Verify `git status` is clean on `main` and aligned with `origin/main`.

Done when the PR is merged, `main` is checked out and synced with `origin/main`, and the topic branch is deleted locally and remotely.
