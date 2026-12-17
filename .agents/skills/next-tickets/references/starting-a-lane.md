# Starting a lane

Each lane's start step in the report carries the commands below, for that lane's issue `<n>`, in one code
block. The user runs them, one terminal per lane, from the main checkout's root with `main` checked out
and pulled. `/implement` is a slash-only skill, so a lane starts only when the user types it.

1. **Open the lane**: `claude --worktree issue-<n>`. It makes a full checkout on its own branch under
   `.claude/worktrees/issue-<n>` and starts a session inside it.
2. **Build**: in that lane's session, `/implement #<n>`. It fetches the issue, builds it test-first, and
   ends in a pull request from the lane's branch, never a push to `main`.
3. **Finish**: once the pull request merges, remove the lane from the main checkout:
   `git worktree remove .claude/worktrees/issue-<n>`. Then open the lane's next issue as a new lane.

A start step:

```
claude --worktree issue-102
/implement #102
```

Give step 3 once, after the order of work, not in every lane's block.
