# Issue tracker

Use `gh` to work with GitHub Issues in `chalmers-choir/csk-bookie`. Run commands from the repo root so `gh` picks up the Git remote.

- Publish a ticket or spec with `gh issue create --title "..." --body-file <path>`.
- Fetch a ticket with `gh issue view <number> --json number,title,body,labels,comments`.
- List tickets with `gh issue list`, using `--state` and `--label` to scope the results.
- Comment with `gh issue comment <number> --body-file <path>`.
- Add or remove labels with `gh issue edit <number> --add-label <label>` or `--remove-label <label>`.
- Close a ticket with `gh issue close <number> --comment "..."`.

## Pull requests as a triage surface

**PRs as a request surface: no.**

If enabled, use `gh pr view` and `gh pr diff` to inspect PRs, and `gh pr comment`, `gh pr edit`, and `gh pr close` to triage them. For the external queue, include authors with a GitHub author association of `CONTRIBUTOR`, `FIRST_TIME_CONTRIBUTOR`, or `NONE`. GitHub shares issue and PR numbers. Resolve an ambiguous number with `gh pr view` and fall back to `gh issue view`.

## Wayfinding

- Use one issue labelled `wayfinder:map` for notes, decisions, and open questions.
- Link tickets as GitHub sub-issues and label each `wayfinder:<type>` (`research`, `prototype`, `grilling`, or `task`). If sub-issues are unavailable, list the tickets in the map body and add `Part of #<map>` to each ticket.
- Use native issue dependencies for blockers. The GitHub API takes the blocker's numeric database ID, available from `gh api repos/chalmers-choir/csk-bookie/issues/<number> --jq .id`. If native dependencies are unavailable, use a `Blocked by: #<number>` line in the ticket body.
- Pick the first open, unassigned ticket in map order whose blockers are all closed. Claim it with `gh issue edit <number> --add-assignee @me`.
- Resolve the ticket by commenting with the result, closing it, and adding a short decision and ticket link to the map.
