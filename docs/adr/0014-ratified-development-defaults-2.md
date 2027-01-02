# ADR 0014: More defaults chosen during development, ratified

- **Status:** Accepted
- **Date:** 2027-01-02
- **Decision by:** Eric Fitzgerald (human decision)
- **Related:** [ADR 0012](0012-ratified-development-defaults.md), #1041, #1175, #1178

## Context

Defaults chosen after ADR 0012, and one change (#1179) that replaced a decision in it before Eric
was asked.

## Decision

Eric confirmed all of them on 2027-01-02.

- An autosave retry that comes due during a drag waits until the drag ends, checking every 5 s. A
  failed save could otherwise stay unsaved, without a message, when the drag ends without an edit.
  During a session the retry is still dropped. This replaces the line about it in ADR 0012.
- Anyone who opens /triage without the reviewer role sees the "no permission" message, as on the
  administration pages. Normal sign-in never leads there.
- `e2e:bed` uses the newest local tmi/tmi-server image, one bed at a time, without a lock or pinned
  Redis and Postgres images: one developer, one machine, and nothing is kept.
- A diagram operation that fails locally is only logged: nothing is lost, and the canvas shows that
  nothing happened.
- The footer that shows for one frame on a refresh of a diagram's address stays (#1041): hiding it
  would take the footer away from every other page for a frame.

## Consequences

- These are decisions, not open questions: changing one needs Eric's approval.
