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
edit is deleted.

On the fourth rejection within a minute, the editor reloads the diagram, then leaves the
collaboration session and tells the user why. A participant only leaves. A host's editor ends the
session for everyone (human decision, 2026-12-25, #1134). The alternatives were to keep the host in
the session with a warning, or to ask the host.

## Consequences

- A rejection clears the undo history.
- Edits made after the rejected one that the server has not accepted are lost in the reload, as
  before.
- The reload comes before leaving, because a save outside a session sends the whole canvas and would
  store the rejected edit. If the reload fails, the user stays in the session.
- One host's repeated rejected edits disconnect every participant.
