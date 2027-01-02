# ADR 0013: Role guards keep using the cached profile when GET /me fails

- **Status:** Accepted
- **Date:** 2027-01-02
- **Decision by:** Eric Fitzgerald (human decision)
- **Related:** #1168, #1175

## Context

The guards of the administration and triage pages ask `GET /me` for the user's roles. If that
request fails, `AuthService.refreshUserProfile()` answers with the profile it already holds, so a
user whose role was just removed can still open those pages.

## Decision

Keep the fallback. The server checks every request of these pages, so no data leaks, and a short
outage does not lock administrators and reviewers out.

Refusing instead would also need another page to send people to: an administrator who is not a
reviewer lands on `/admin`, and would be redirected to it in a loop.
