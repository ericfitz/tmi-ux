# DFD undo: compare against the last-committed copy

Issue: #1130 (first item). Follows #1124, #1125, #1126 (PR #1129).
Status: approved by Eric, 2026-12-25.

## Why

An undo entry needs each cell's state before and after an edit. Today about a dozen edit sites copy
the cell before changing it, and three handlers rebuild the earlier state by hand after X6 has made
the change (drag, edge reconnect, drop into a container). A forgotten copy fails silently: undo does
nothing, or restores the wrong state. The same before/after pair decides what collaborators are sent.

Goal: a new kind of edit cannot bring this class of bug back, because no edit site supplies "before".

## Decisions

- **Human decision (Eric, 2026-12-25):** history keeps a copy of the whole diagram as of the last
  recorded edit and compares the diagram with it when an edit ends (approach A below).
- **Human decision (Eric, 2026-12-25):** a drag ends when the button is released, not after a pause.

## Approaches

- **A. Last-committed copy, whole diagram (chosen).** No site can forget a cell. Costs a comparison of
  the whole diagram per edit, and the copy must follow loads, undo and collaborators' changes.
- **B. `recordCellEdit(cells, change)` wrapper.** Nothing to keep in sync, but it cannot wrap edits X6
  makes itself, and a site can bypass it or list too few cells.
- **C. Last-committed copy, named cells.** Cheaper per edit, but a site can still leave out a cell.
- Listening to X6 change events was dropped: icon and lock edits are deliberately silent.

## Behavior

### The committed copy

- A map from cell id to the cell as `normalizeCell(captureCellForHistory(cell))` returns it, for every
  cell in the graph. One service owns it.
- **Recording** compares the graph with the copy and adds one history entry: `previousCells` holds the
  copy's version of each changed or removed cell, `cells` the graph's version of each changed or added
  cell. The copy then becomes the graph's state. No difference means no entry.
- The history entry format, `restore-cells`, autosave and the broadcast code keep their contracts.

### When recording happens

- The history service has one call, "record now, with this type and description". Edit sites that
  change the graph themselves call it directly. Operations from the user call it when they complete,
  including failed or partly failed ones: what they did change is recorded.
- Every user edit is recorded; there is no opt-in flag (`includeInHistory` goes away). **New behavior
  (human decision, Eric, 2026-12-25):** data-asset and cell-metadata edits, which are not recorded today, become undo steps and
  are autosaved and sent to collaborators like other edits.
- Requests made in the same turn of the event loop become one entry, so a paste, a multi-cell icon
  change or an auto-layout is one undo step. The entry takes the first request's type, description and
  operation id.
- A **gesture** runs from a press inside the graph container to the release anywhere (mouse or touch;
  a touch cancel or a double-click also ends one). While one runs, nothing is recorded. Its end asks for a
  recording, which runs after X6 and our own release handlers (embedding, auto-layout) have finished.
  A gesture is therefore one undo step and one message to collaborators, however long it pauses.
- The press listener is capture-phase: X6's vertex handles stop the event from propagating.
- A gesture with no request of its own uses one fixed type and description.

### Keeping the copy right

- **Load, resync, collaboration join:** the copy becomes the graph's state after the load has finished
  applying icons, colors and layout, where the history is cleared today.
- **Undo and redo:** record anything pending first, then restore, then run the cleanup that re-shades
  nested nodes, then the copy becomes the graph's state. A failed undo also refreshes the copy. The undo and redo commands are ignored during a
  gesture; the check is on the command. A rejected operation does not undo anything, it reloads the
  diagram ([ADR 0009](../../adr/0009-rejected-edit-reloads-diagram.md)).
- **A collaborator's change:** record anything pending first (nothing is, during a gesture), snapshot
  the graph, apply the change with its parent, shading and icon refresh, snapshot again, and make the
  same property changes to the copy. A half-finished drag is in both snapshots, so it is not taken for
  the starting point. A cleared parent, removed edges and re-shaded children need no special case.
- **Layout or borders redrawn because a view preference changed:** the copy becomes the graph's state
  and nothing is recorded or sent, as today. During a gesture this follows the collaborator rule.
- None of these ever adds an entry of its own.

### Selection and effects must not look like edits

The comparison ignores `filter`, port visibility, tools and z-order. One rule follows: an effect writes
only `filter`, never a saved attribute. Three effects break it today:

- **Edge selection** sets `line/stroke` and `line/strokeWidth`, and deselection writes the defaults
  over the user's color. This is an existing bug: selecting a colored edge loses its color. Edge
  selection uses the glow only, as nodes have since #654.
- **Text box creation fade** sets `body/fill`. It uses the glow only.
- **Invalid drop feedback** sets the stroke and restores it on a timer. It becomes a red glow instead of
  a red outline, and the saved `_originalStroke` data goes away.

## What goes away

- `previousCellState` everywhere: operation metadata, adapter events, facade and component parameters.
- `previousState` and `currentState` in operation results, with the executors' and the batch
  executor's code that builds them; `includeInHistory`.
- Drag tracking and its 150 ms timer; both `_handleDragCompletion` methods and their helpers;
  `dragCompletions$`, `dragCompleted$`, `nodeMoved$`, `nodeResized$`, `executeFinalizeDragOperation`,
  `_cancelDragTracking`.
- `_captureLayoutHistoryStates` and the empty `update-node` operations that exist only to record.
- `shouldTriggerHistoryOrPersistence` and its diff helpers: comparing normalized cells replaces it.
- Methods of `app-operation-state-manager.service.ts` with no caller outside specs:
  `shouldExcludeAttribute`, `shouldExcludeOperationType`, `get/setCurrentOperationType`,
  `getDefaultOptionsForOperation`, `executeAtomicTransaction`.

Each is confirmed unused with a search before it is deleted.

## Not in this change

The other #1130 items stay there: undo blocked behind a permanently missing node, bent edges inside a
restored boundary, live port attributes, `onParent`'s `previous` id, and the threat model items.
Undo in a collaboration session stays with the server.

This change does close these #1130 items: pasted edges not recorded, one drag as several undo steps,
the drag pause, and the partly failed deletion.

## Defaults chosen

- Undo and redo are ignored while the button is held.
- If a release is ever lost, recording waits for the next release anywhere.
- The history dialog no longer tells a move from a resize.
- `shortcut: the whole diagram is compared on every edit, upgrade when an edit on a real diagram lags.`

## State

The copy lives in memory, one per open editor, and is rebuilt by every load. Nothing is persisted, so
second runs and leftovers do not apply. Overlap is a remote change during a gesture, covered above.

## Tests

Unit tests against a real X6 graph where the graph's behavior matters:

1. Each edit kind undoes and redoes to the exact cell: color, label, icon set/remove/placement, layout
   lock/unlock, port label, data assets, metadata, drag (including a container with children), resize,
   vertices, reconnect, embed, unembed, add, delete, paste with edges. Each is one entry.
2. A drag that pauses, then continues, gives one entry and one message, with the final position only.
3. A collaborator recolors, and separately unembeds, the dragged node mid-drag: one entry with the move
   only; undo keeps their change and returns to the true start.
4. A collaborator deletes the dragged node or its edge's end mid-drag: no error, no entry reviving it.
5. Select, deselect, hover, creation fade and rejected drop give no entry, and a colored edge keeps its
   color and width.
6. Load, undo, redo, remote changes and preference changes add no entry, and the next edit records only
   itself.
7. A partly failed deletion records the cells it did delete.

By hand, in two browsers: drag with a pause while the other side recolors the node. Check the red glow
on a rejected drop, a double-click on a vertex, and a touch drag.
