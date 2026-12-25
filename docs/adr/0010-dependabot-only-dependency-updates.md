# ADR 0010: Dependabot proposes dependency updates, and people merge them

- **Status:** Accepted
- **Date:** 2026-12-25
- **Decision by:** Eric Fitzgerald (human decision)
- **Supersedes:** [ADR 0004](0004-deps-bump-skill-pin.md)
- **Related:** #1128

## Context

Two workflows used the `ericfitz-deps-bot` GitHub App, which Eric removed. `deps-bump.yml` ran a
headless Claude agent when Dependabot alerts were open and opened a PR with the updates.
`dependabot-auto-merge.yml` merged Dependabot's patch and minor PRs. Neither can get a token now.

## Decision

Remove both workflows and the patch-checking script that only `deps-bump.yml` used. Dependabot opens
the update PRs (`.github/dependabot.yml`), and a person merges them. The `dependencies:bump` skill is
still available for a larger update, run by hand.

Rejected: a new App or access token for one or both workflows. Every PR needs a version bump by hand
(ADR 0008), so auto-merge would save little, and the token could write to the repository.

## Consequences

- Dependabot PRs wait until someone adds the version bump and merges them.
- Dependabot security updates stay on in the repository settings, so an alert with a fix gets a PR of
  its own. An alert that Dependabot cannot fix needs a person to notice it.
- No CI job runs an agent with a live Claude token any more.
