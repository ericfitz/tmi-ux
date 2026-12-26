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

1. **The orchestrator's existing save queue holds the version and also sends the property edits
   (chosen).** It already sends one save at a time. Cell saves and property edits both increase the
   version, so two in flight at once would refuse each other.
2. A separate service with its own queue. A second queue under the first one, for no gain.
3. The version in `DfdStateStore`, sent by each caller. That store is shared by the whole app, so a
   late save on leaving could send another diagram's version.
4. An HTTP interceptor that remembers the last version per URL. The threat editor and the threat page
   also read diagrams: it would record a version the canvas never loaded, and hide the conflict.

## Design

**The version.** The orchestrator has one field, `_baseVersion: number | '*' | null`: the `version`
(not `update_vector`, which counts only cell changes) that the canvas is based on. It is set when
cells are put on the canvas from a GET: `loadDiagram()` and a resync, whose result carries it. Other
reads of the diagram do not touch it. With `null` (the server sent none) no header is sent.

- **Cell saves** send it when they are sent, not when they are queued, and then hold the version in the
  response.
- **Property edits** (name, description, the two flags) go through the same queue, before a waiting
  cell save, each one in turn. They send `*`: each replaces only its own field, so it loses nobody's
  cells and never needs the dialog. They hold the response's version only if it is the held one plus
  one. Otherwise someone else also wrote, and the next cell save must still find that out. The queue
  owns the request, so leaving the editor does not cancel it, and `AppPendingSavesService` tracks it.

`ApiService.patch` and the diagram PATCH methods of `ThreatModelService` take an optional version.

**Telling the two 409s apart.** `SaveResult` gets `errorCode`, the body's `error`. Only
`version_mismatch` is a conflict. Any other 409 is an active session, as now.

**On a conflict** the orchestrator:

- does nothing more if there are no unsaved changes: a refused thumbnail loses nothing;
- otherwise completes the refused save and the one that is waiting with `false` (a reopened diagram
  waits for them), marks its state read-only, so that no further save is sent, and emits
  `saveConflict$`.

The component makes the diagram read-only through `_mayEdit()` and opens the shared confirm dialog,
once, with `disableClose` and `closeOnNavigation: false` (browser Back must not discard the choice):

> **This diagram has changed**
> Someone else saved a newer version while you were editing, so your latest changes were not saved.
> [Load latest version] [Overwrite with mine]

- *Load latest*: `reload()`, which also refreshes the name, the description and the flags. Editing
  returns when it succeeds. If it fails, the dialog opens again.
- *Overwrite*: `_baseVersion` becomes `*`, editing returns and the canvas is saved. A retry or a newer
  save then overwrites too, until one succeeds and gives the number again.
- *After leaving the editor* the first button says *Discard my changes* and does nothing more.
  *Overwrite* works the same way: the canvas data outlives the editor. If it fails, the dialog opens
  again, because nothing else would tell the user.

**When this user ends a session**, the version held is older than the session's edits.
`endCollaboration` emits `leftActiveSession$` on success as well, so the existing lock, check and
reload run. The "session elsewhere" banner shows for a second or two.

## Defaults

- Two people renaming a diagram: the last one wins, as now.
- Shortcut: a save that reached the server but whose answer was lost is reported as someone else's
  change. Nothing is lost; the user picks "Overwrite". Upgrade if users report it.

## Tests

- Strategy: the version is sent and `errorCode` is passed on.
- Orchestrator: the version after a load, a resync, a save and a property edit (held plus one, and
  not); order of a property edit and a cell save; a conflict completes the waiting results, refuses
  further saves and emits `saveConflict$`, not `saveRefused$`; another 409 does the reverse; no event
  without unsaved changes; overwrite survives a failed save.
- Component: both choices, a failed reload, a conflict after leaving, one dialog for two refusals.
- By hand on k3s-rp once tmi#1388 is there: two browsers, each case.
