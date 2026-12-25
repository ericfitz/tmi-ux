# ADR 0008: The version is bumped by hand and checked in CI

- **Status:** Accepted
- **Date:** 2026-12-25
- **Decision by:** Eric Fitzgerald (human decision)
- **Supersedes:** the automatic bump on PRs introduced with #789

## Context

The `bump` job in `version-bump.yml` pushed the version commit to each PR with a token from the
`ericfitz-deps-bot` GitHub App. Eric removed that App. The built-in `GITHUB_TOKEN` cannot replace
it: its pushes do not re-trigger CI, so the required CodeQL check would be missing on the bumped
commit.

## Decision

Remove the `bump` job. The author sets `version` in `package.json` on the PR, and the `check-bump`
job, which used to cover only fork PRs, now runs on every PR and fails with the version to set.

## Consequences

- Dependabot PRs need a manual bump commit too.
- `check-bump` is not a required check, so a PR can still merge without a bump.
- `deps-bump.yml` and `dependabot-auto-merge.yml` also used the App and no longer work. They are not
  part of this decision and are tracked in a separate issue.
