## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues. Read `docs/agents/issue-tracker.md` when working with tickets.

### Triage labels

Use the default Matt Pocock triage labels. Read `docs/agents/triage-labels.md` when triaging an issue.

### Domain docs

The API and web apps share a single domain context. Read `docs/agents/domain.md` before exploring domain behavior or decisions.

## Changelog

For user-visible changes, add a short English entry under Unreleased in [CHANGELOG.md](CHANGELOG.md). Flag access, migration and configuration changes. At release time, move those entries to a dated version and prepend English staff and organizer notes in [WhatsNew.tsx](apps/web/src/features/changelog/WhatsNew.tsx). Keep the latest published version first. Keep notes inside the authenticated staff home and mark organizer-only sections.
