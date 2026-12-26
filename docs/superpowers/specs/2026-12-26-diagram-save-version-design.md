# Version check on diagram saves (#1152)

## Why

A diagram save replaces all cells and does not say which version it is based on. A save from an
older canvas silently overwrites newer work: another person editing alone, or a session this user
never joined.

**Human decision (Eric, 2026-12-26):** when a save is refused because the diagram changed
meanwhile, saving stops and a dialog lets the user choose: load the latest version, which discards
their unsaved edits, or overwrite it with theirs.

## Scope

In: every diagram write from the DFD editor (cells, thumbnail, name, description, the two flags).
Out, in a follow-up issue: the other objects saved with PUT or PATCH, and the import's diagram PUT.
They must send a version before the server requires it.

Not merged before ericfitz/tmi#1388 is deployed: today's CORS would block every save.

## Server contract (confirmed by the tmi agent, 2026-12-26)

- `If-Match: "<version>"` on PATCH; `*` matches any version.
- A stale version answers 409 with `error: "version_mismatch"`; an active session answers 409 with
  `error: "conflict"`.
- The body of a successful PATCH has the new `version`. Every write increases it by one, session
  edits included.

## Approaches

1. **One owner of the version, which also sends the writes one at a time (chosen).** Cell saves and
   property edits both increase the version, so two in flight at once would refuse each other.
2. Version in `DfdStateStore`, sent by each caller. Smaller, but the name field and an autosave can
   conflict with each other.
3. An HTTP interceptor that remembers the last version per URL. Covers every object, but the threat
   editor and the threat page also read diagrams: it would record a version the canvas never loaded,
   and hide the conflict.

## Design

**`AppDiagramVersionService`** (new, provided with the editor's other services) holds the version the
canvas is based on, and a queue of writes.

- `loaded(version)`: called where cells are put on the canvas from a GET: the first load and the
  resync. Not by other reads of the diagram.
- `write(send, mode)`: runs `send(ifMatch)` after earlier writes have finished.
  - `based-on` (cell saves): sends the held version; on success holds the version in the response.
  - `overwrite` (the user's choice in the dialog): sends `*`; on success holds the version in the
    response.
  - `independent` (name, description, flags): sends `*`, because it replaces only its own field and
    loses nobody's work, so it never needs the dialog. On success it holds the response's version
    only if that is the held version plus one. Otherwise someone else also wrote, and the next cell
    save must still find that out.
- With no version held (a server that sends none), no header is sent.

`ApiService.patch` takes an optional `ifMatch`; the three diagram PATCH methods of
`ThreatModelService` pass it on.

**Telling the two 409s apart.** `SaveResult` gets `errorCode`, the body's `error`. Only
`version_mismatch` opens the dialog. Any other 409 is treated as an active session, as now.

**On a mismatch** the orchestrator drops the save that is waiting (it would be refused too) and emits
`saveConflict$`. The component makes the diagram read-only, through `_mayEdit()`, so nothing more is
edited or saved, and opens the shared confirm dialog, which cannot be dismissed:

> **This diagram has changed**
> Someone else saved a newer version while you were editing, so your latest changes were not saved.
> [Load latest version] [Overwrite with mine]

- *Load latest*: `reload()`. Editing returns when it succeeds. If it fails, the dialog opens again.
- *Overwrite*: editing returns and the canvas is saved with `overwrite`. If that fails, the normal
  handling of a failed save applies and the canvas keeps the unsaved mark.
- If a session is joined while the dialog is open, it closes: the session's state replaces the canvas.

**On leaving the editor** the save runs after the canvas is gone. The dialog then offers *Discard my
changes* (nothing more to do) and *Overwrite with mine*, which sends the same cells again.

**When this user ends a session**, the version held is older than the session's edits. The other
endings already lock the diagram and reload it; this one reloads it too, read-only until done and
without the "session elsewhere" banner. If the reload fails, that path's check continues to retry.

## Defaults

- Two people renaming a diagram: the last one wins, as now.
- Shortcut: a save that reached the server but whose answer was lost is reported as someone else's
  change. Nothing is lost; the user picks "Overwrite". Upgrade if users report it.

## Tests

- Version service: order of writes, the header per mode, the plus-one rule, a failed write does not
  block the next.
- Strategy: `errorCode` is passed on. Orchestrator: a mismatch drops the waiting save and emits
  `saveConflict$`, not `saveRefused$`; another 409 does the reverse.
- Component: both choices, a failed reload, leaving, and the reload after ending a session.
- By hand on k3s-rp once tmi#1388 is there: two browsers, each case.
