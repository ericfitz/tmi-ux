# ADR 0009: A rejected edit reloads the diagram

- **Status:** Accepted
- **Date:** 2026-12-25
- **Decision by:** Eric Fitzgerald (human decision)

## Context

When the server rejected a diagram edit in a collaboration session, the editor meant to undo that
edit and everything after it, and to reload the diagram only if that failed. The undo never ran:
`InfraWebsocketCollaborationAdapter` sends each edit under a fresh operation ID, and history never
stores that ID, so the rejected entry was never found and the diagram was always reloaded.

## Decision

A rejected edit always reloads the diagram from the server. The code that undid only the rejected
edit is deleted. The limits on repeated rejections, after which the editor ends the collaboration
session, stay.

## Consequences

- A rejection clears the undo history.
- Edits made after the rejected one that the server has not accepted are lost in the reload, as
  before.
- The rejection that reaches a limit does not reload the diagram, so that edit stays on the canvas,
  as before.
