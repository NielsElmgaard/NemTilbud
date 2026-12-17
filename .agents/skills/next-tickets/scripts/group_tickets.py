"""Group NemTilbud's open issues by whether they can be started now, for the next-tickets skill.

Run it from anywhere in the repo's checkout (the main checkout or a lane):

    python group_tickets.py
    python group_tickets.py --gh "<command that stands in for gh>"

Every open issue lands in one group, checked in this order:

    In progress       an open PR that closes it, or an assignee
    Ready for human   `ready-for-human`, and nothing open blocks it
    Needs a decision  without `ready-for-agent` (`needs-triage`, `needs-info`, or no triage label)
    Blocked           an open issue blocks it
    Ready             `ready-for-agent`, and nothing open blocks it

Issues labelled `wontfix` are left out. The labels are the ones `docs/agents/triage-labels.md` maps.
A blocker is an open issue named by GitHub's issue dependencies, in this repo or another, or by the
body's "Blocked by" section or line: a section that starts with "None" names none, and otherwise every
reference counts except one right after "before". A Blocked line marks each blocker "(GitHub)" or
"(text)", the second named by the body alone: a sentence such as "#10 must not start until this lands"
still reads backwards, so the skill checks every "(text)" edge.

A Ready or Ready for human line also shows the Blocked issues it frees (it is their only open blocker,
so they can start once it merges), the Blocked issues it unblocks (it is one of their open blockers),
and the issues it is named by: a Needs a decision issue, or a Blocked one with GitHub blockers only,
whose body names it. A Blocked issue labelled `ready-for-human` is marked "human" and counts toward no
frees or unblocks: once free, it is Niels' work, not a lane's.

The script only reads: it never changes GitHub or the repo.

Exit codes: 0 = listing printed, 2 = not a git checkout, gh missing, or a gh call failed.

Requires Python 3.10+ (standard library only), git, and the GitHub CLI `gh`, signed in.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

GROUPS = ("Ready", "Ready for human", "Blocked", "In progress", "Needs a decision")
READY_LABEL = "ready-for-agent"
HUMAN_LABEL = "ready-for-human"
SKIP_LABEL = "wontfix"
# gh caps `issue list` and `pr list` at --limit; the listing warns when a call returns exactly this many.
LIST_LIMIT = 1000

# A "## Blocked by" heading's section, up to the next heading, or a one-line "Blocked by: #1, #2".
# The heading may end in CRLF, since gh returns some bodies that way. A heading is #s then a space, so a
# bare "#12" on its own line stays in the list.
_BLOCKED_BY_SECTION = re.compile(r"^#+[ \t]*Blocked by[ \t]*\r?\n(.*?)(?=^#+[ \t]|\Z)", re.I | re.M | re.S)
_BLOCKED_BY_LINE = re.compile(r"^\**Blocked by:?\**:?(.*)$", re.I | re.M)
# "#12", but not "owner/repo#12": a reference into another repo is not this repo's issue 12.
_TICKET_REF = re.compile(r"(?<![\w/.-])#(\d+)")
# A section whose first line is "None (can start immediately). Land it before #10." names no blocker.
_NONE_FIRST = re.compile(r"^\s*(?:[-*+]\s+)?none\b", re.I)
# "before #10", "before #10, #11, and #12": issues that wait for this one, up to the line's end. An
# "after #3" stays: in a Blocked by section it nearly always means this one waits for #3. A ", and" or
# ", or" carries the run on only to a reference that ends the sentence: in "before #6, and #7 must land
# first" it opens a new clause, whose #7 is a blocker.
_REF = r"(?:[\w.-]+/[\w.-]+)?#\d+"
_BEFORE_REFS = re.compile(rf"\bbefore[ \t]+{_REF}(?:,[ \t]*(?:and|or)[ \t]+{_REF}(?=[ \t]*(?:[.;:!?)]|\r?$))"
                          rf"|[ \t]*(?:,|and|or|&)[ \t]*{_REF})*", re.I | re.M)
# A "## Parent" section, up to the next heading: the issue it names is where this one came from, not an order.
_PARENT_SECTION = re.compile(r"^#+[ \t]*Parent[^\n]*\r?\n.*?(?=^#+[ \t]|\Z)", re.I | re.M | re.S)


_OPEN_PRS_QUERY = """
query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 100, after: $endCursor) {
      nodes { number closingIssuesReferences(first: 20) { nodes { number } } }
      pageInfo { hasNextPage endCursor }
    }
  }
}
"""


class Failure(Exception):
    """A step that can't go on, with the message the user sees."""


@dataclass
class Ticket:
    number: int
    title: str
    labels: list[str]
    assigned: bool = False
    open_pr: int | None = None
    blockers: set[int] = field(default_factory=set)  # open issues in this repo only
    text_blockers: set[int] = field(default_factory=set)  # those named by the body alone, not GitHub
    foreign_blockers: set[str] = field(default_factory=set)  # open issues elsewhere, as "owner/repo#12"
    mentions: set[int] = field(default_factory=set)  # the other open issues in this repo its body names


def body_blockers(body: str) -> set[int]:
    """The issue numbers a body's "Blocked by" section or line names as blockers, open or closed.

    A section whose first line starts with "None" names none. Otherwise every reference counts except one
    right after "before": "Land it before #10" names an issue that waits for this one. A doubtful
    reference is kept, since the skill checks every edge taken from a body, but never one left out.
    """
    sections = _BLOCKED_BY_SECTION.findall(body) + _BLOCKED_BY_LINE.findall(body)
    return {n for section in sections for n in _section_blockers(section)}


def _section_blockers(section: str) -> set[int]:
    first = next((line for line in section.splitlines() if line.strip()), "")
    if _NONE_FIRST.match(first):
        return set()
    return {int(n) for n in _TICKET_REF.findall(_BEFORE_REFS.sub("", section))}


def is_human(ticket: Ticket) -> bool:
    return HUMAN_LABEL in ticket.labels


def group(ticket: Ticket) -> str | None:
    """The issue's group (one of GROUPS), or None for a `wontfix` one."""
    if SKIP_LABEL in ticket.labels:
        return None
    if ticket.open_pr or ticket.assigned:
        return "In progress"
    blocked = ticket.blockers or ticket.foreign_blockers
    if is_human(ticket):
        return "Blocked" if blocked else "Ready for human"
    if READY_LABEL not in ticket.labels:
        return "Needs a decision"
    return "Blocked" if blocked else "Ready"


def report(tickets: list[Ticket], worktrees: list[str]) -> str:
    """The grouped listing the skill reads: one line per issue, then the open lanes."""
    grouped: dict[str, list[Ticket]] = {name: [] for name in GROUPS}
    for ticket in tickets:
        if name := group(ticket):
            grouped[name].append(ticket)

    # Only a Blocked issue starts when its blockers merge: a skipped, untriaged or picked-up one doesn't, and
    # a human one becomes Niels' work, so no lane picks it up next.
    unblocks: dict[int, list[int]] = {}
    frees: dict[int, list[int]] = {}
    for ticket in [t for t in grouped["Blocked"] if not is_human(t)]:
        for blocker in ticket.blockers:
            unblocks.setdefault(blocker, []).append(ticket.number)
        if len(ticket.blockers) == 1 and not ticket.foreign_blockers:
            frees.setdefault(next(iter(ticket.blockers)), []).append(ticket.number)
    # The skill reads Ready, Ready for human, In progress and text-blocked issues in full; the body of a Needs
    # a decision or GitHub-only Blocked one may still put it before a Ready issue, so the Ready line points
    # at it. Naming its GitHub blocker is no such order.
    named_by: dict[int, list[int]] = {}
    for ticket in grouped["Needs a decision"] + [t for t in grouped["Blocked"] if not t.text_blockers]:
        for number in ticket.mentions - (ticket.blockers - ticket.text_blockers):
            named_by.setdefault(number, []).append(ticket.number)

    lines = [f"Labels: ready {READY_LABEL}, human {HUMAN_LABEL}, skip {SKIP_LABEL}; "
             "in progress = assignee or open PR", ""]
    for name in GROUPS:
        lines.append(f"{name} ({len(grouped[name])})")
        for ticket in sorted(grouped[name], key=lambda t: t.number):
            details = _details(name, ticket, sorted(frees.get(ticket.number, [])),
                               sorted(unblocks.get(ticket.number, [])), sorted(named_by.get(ticket.number, [])))
            lines.append(f"  #{ticket.number}  {ticket.title}" + "".join(f" | {d}" for d in details))
        lines.append("")
    lines.append(f"Worktree lanes ({len(worktrees)})")
    lines += [f"  {lane}" for lane in worktrees]
    return "\n".join(lines)


def _details(name: str, ticket: Ticket, frees: list[int], unblocks: list[int], named_by: list[int]) -> list[str]:
    if name == "In progress":
        shown = [(ticket.open_pr, f"PR #{ticket.open_pr}"), (ticket.assigned, "assigned")]
        return [text for on, text in shown if on]
    if name == "Needs a decision":
        return [", ".join(ticket.labels) or "no label"]
    details = []
    if name == "Blocked":
        if is_human(ticket):
            details.append("human")
        refs = [f"#{n} ({'text' if n in ticket.text_blockers else 'GitHub'})" for n in sorted(ticket.blockers)]
        refs += [f"{ref} (GitHub)" for ref in sorted(ticket.foreign_blockers)]
        details.append("blocked by " + ", ".join(refs))
        return details
    if frees:
        details.append("frees " + ", ".join(f"#{n}" for n in frees))
    if unblocks:
        details.append("unblocks " + ", ".join(f"#{n}" for n in unblocks))
    if named_by:
        details.append("named by " + ", ".join(f"#{n}" for n in named_by))
    return details


def json_values(text: str) -> list:
    """The items of every JSON array in `text`: `gh api --paginate` prints one array per page."""
    decoder = json.JSONDecoder()
    items: list = []
    index = 0
    while index < len(text):
        if text[index].isspace():
            index += 1
            continue
        value, index = decoder.raw_decode(text, index)
        items.extend(value if isinstance(value, list) else [value])
    return items


class GitHub:
    """Runs gh, or the command that stands in for it, and parses its JSON."""

    def __init__(self, command: list[str], cwd: Path):
        self.command = command
        self.cwd = cwd

    def run(self, *args: str) -> str:
        try:
            done = subprocess.run([*self.command, *args], cwd=self.cwd, capture_output=True, text=True,
                                  encoding="utf-8", errors="replace")
        except FileNotFoundError:
            raise Failure(f"GitHub CLI not found: '{self.command[0]}'. Install gh and run 'gh auth login', or "
                          "pass --gh with the command that stands in for it.") from None
        if done.returncode != 0:
            raise Failure(f"'gh {' '.join(args)}' failed (exit {done.returncode}):\n{done.stderr.strip()}\n"
                          "Check 'gh auth status' and that the checkout's origin is the tracker's repo.")
        return done.stdout

    def json(self, *args: str):
        """The call's parsed JSON; with --paginate, the items of every page as one list."""
        text = self.run(*args)
        try:
            return json_values(text) if "--paginate" in args else json.loads(text)
        except ValueError:
            raise Failure(f"'gh {' '.join(args)}' printed something that is not JSON: {text.strip()[:200]!r}. "
                          "Check that --gh names the GitHub CLI, or a stand-in that prints gh's JSON.") from None


def gather(github: GitHub) -> tuple[list[Ticket], list[str]]:
    """Every open issue, with its blockers, assignee and open PR filled in, and any warnings."""
    warnings = []
    fields = "number,title,labels,body,assignees"
    open_issues = github.json("issue", "list", "--state", "open", "--limit", str(LIST_LIMIT), "--json", fields)
    if len(open_issues) >= LIST_LIMIT:
        warnings.append(f"gh returned {LIST_LIMIT} open issues, its limit here: some may be missing.")
    open_numbers = {item["number"] for item in open_issues}
    this_repo = github.json("repo", "view", "--json", "nameWithOwner")["nameWithOwner"]
    # GraphQL, since older gh lacks `pr list --json closingIssuesReferences`.
    owner, name = this_repo.split("/", 1)
    pages = github.json("api", "graphql", "--paginate", "-F", f"owner={owner}", "-F", f"name={name}", "-f",
                        "query=" + _OPEN_PRS_QUERY)
    pr_for = {ref["number"]: pr["number"]
              for page in pages for pr in page["data"]["repository"]["pullRequests"]["nodes"]
              for ref in pr["closingIssuesReferences"]["nodes"]}

    # The REST list carries each issue's open-blocker count; only those with one need their blockers named.
    try:
        listed = github.json("api", "--paginate", "repos/{owner}/{repo}/issues?state=open&per_page=100")
        natively_blocked = {item["number"] for item in listed
                            if (item.get("issue_dependencies_summary") or {}).get("blocked_by", 0) > 0}
    except Failure as failure:
        warnings.append(f"GitHub issue dependencies unread, so only body blockers count: {failure}")
        natively_blocked = set()

    tickets = []
    for item in open_issues:
        number = item["number"]
        body = item.get("body") or ""
        from_text = body_blockers(body)
        from_github: set[int] = set()
        foreign: set[str] = set()
        if number in natively_blocked:
            endpoint = f"repos/{{owner}}/{{repo}}/issues/{number}/dependencies/blocked_by"
            for blocker in github.json("api", "--paginate", endpoint):
                if str(blocker.get("state", "")).lower() != "open":
                    continue
                repo = _repo_of(blocker, this_repo)
                if repo.lower() == this_repo.lower():
                    from_github.add(blocker["number"])
                else:
                    foreign.add(f"{repo}#{blocker['number']}")
        tickets.append(Ticket(
            number=number,
            title=item["title"],
            labels=[label["name"] for label in item.get("labels") or []],
            assigned=bool(item.get("assignees")),
            open_pr=pr_for.get(number),
            blockers=(from_github | from_text) & open_numbers,
            text_blockers=(from_text - from_github) & open_numbers,
            foreign_blockers=foreign,
            mentions={int(n) for n in _TICKET_REF.findall(_PARENT_SECTION.sub("", body))}
            & (open_numbers - {number}),
        ))
    return tickets, warnings


def _repo_of(issue: dict, default: str) -> str:
    """`owner/name` of a REST issue, from its repository_url; `default` when the field is missing."""
    url = issue.get("repository_url") or ""
    return url.split("/repos/", 1)[1] if "/repos/" in url else default


def git(root: Path, *args: str) -> str:
    try:
        done = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, encoding="utf-8",
                              errors="replace")
    except FileNotFoundError:
        raise Failure("git not found: install git and run this from the repo's checkout.") from None
    if done.returncode != 0:
        raise Failure(f"'git {' '.join(args)}' failed: {done.stderr.strip()}")
    return done.stdout


def worktree_lanes(root: Path) -> list[str]:
    """`<path>  <branch>` for each linked worktree; the main checkout, listed first, is left out."""
    entries = git(root, "worktree", "list", "--porcelain").strip().split("\n\n")[1:]
    lanes = []
    for entry in entries:
        fields = dict(line.partition(" ")[::2] for line in entry.splitlines())
        lanes.append(f"{fields['worktree']}  {fields.get('branch', '(detached)').removeprefix('refs/heads/')}")
    return lanes


def gh_command(value: str) -> list[str]:
    # Windows paths split as POSIX words lose their backslashes; Windows accepts forward slashes instead.
    return shlex.split(value.replace("\\", "/") if os.name == "nt" else value)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Group NemTilbud's open issues for next-tickets.")
    parser.add_argument("--gh", default="gh", help="the command that runs the GitHub CLI (default: gh)")
    args = parser.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # titles hold any character
    try:
        root = Path(git(Path.cwd(), "rev-parse", "--show-toplevel").strip())
        tickets, warnings = gather(GitHub(gh_command(args.gh), root))
        listing = report(tickets, worktree_lanes(root))
    except Failure as failure:
        print(f"group_tickets: {failure}", file=sys.stderr)
        return 2
    print(listing)
    for warning in warnings:
        print(f"Warning: {warning}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
