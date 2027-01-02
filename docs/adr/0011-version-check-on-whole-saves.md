# ADR 0011: Saves of a whole object or list check the version, and the user settles a conflict

- **Status:** Accepted
- **Date:** 2027-01-01
- **Decision by:** Eric Fitzgerald (human decision)
- **Related:** #1152, #1157

## Context

The server gives threat models, threats, assets, documents, diagrams, teams, projects, survey
responses and add-ons a version, and refuses a write whose `If-Match` names an older one (409
`version_mismatch`). Only diagram saves sent it. Every other save replaced whatever was stored, so
two people, or a person and an automation, could lose each other's work without noticing. The server
can also be set to require `If-Match` (`TMI_REQUIRE_IF_MATCH`), which the client was not ready for.

## Decision

- A save that sends a whole object or a whole list (a threat, asset, document or survey draft; the
  permissions of a threat model; the members, responsible parties, relations, metadata and details of
  a team or project; an add-on) sends the version it is based on. On a mismatch the client shows the
  diagram editor's choice: load the latest version, or overwrite it.
- A save of a single field (name, status, reviewer, project) sends `If-Match: *`: the last one wins.

Rejected: checking single fields too. Two people who change different fields do not conflict, and
would be asked anyway.

## Consequences

- `ApiService.saveVersioned` sends the version, asks, and resends. When the user wants the latest
  version it fails with `LoadLatestError`; the caller reloads and shows no failure.
- Repositories, notes, surveys, webhooks, settings, quotas and the triage endpoints have no version
  in the API, so their last save still wins.
- The client's own single-field saves raise the version. `versionAfterSave` follows only a step of
  one, so a save by someone else in between still counts as a conflict.
- A version-checked threat model PATCH (permissions) is not retried automatically (human decision,
  2027-01-01, #1171): if only the answer was lost, the retry would conflict with the user's own
  save. Single-field saves, sent with `If-Match: *`, are still retried.
- Draft saves of a survey run one at a time; otherwise a second autosave could conflict with the
  first.
- The version after a save comes from the `ETag` (`SavedVersionInterceptor`), because the body of a
  threat model PATCH still has the old one (tmi#1391).
- A threat is loaded on its own before it is edited: the copy in a threat model has no version.
- A write by another client without `If-Match` does not raise the version (tmi#1391), so it is not
  noticed. Requiring `If-Match` on the server closes that.
