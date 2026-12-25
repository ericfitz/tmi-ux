# DFD undo: compare against the last-committed copy

Issue: #1130 (first item). Follows #1124, #1125, #1126 (PR #1129).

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

- An edit asks for a recording by completing an operation with `includeInHistory` and source
  `user-interaction`. A failed or partly failed operation asks too: what it did change is recorded.
- Requests made in the same turn of the event loop become one entry, so a paste, a multi-cell icon
  change or an auto-layout is one undo step. The entry takes the first request's type, description and
  operation id.
- A **gesture** runs from a press inside the graph container to the release anywhere (mouse or touch),
  a touch cancel, or the window losing focus. While one runs, nothing is recorded. Its end asks for a
  recording, which runs after X6 and our own release handlers (embedding, auto-layout) have finished.
  A gesture is therefore one undo step and one message to collaborators, however long it pauses.
- A gesture with no request of its own takes its type and description from the difference: moved,
  resized, or edge vertices changed.
- A change X6 marks as made by the user (`ui`) outside a gesture, such as removing a vertex by
  double-click, also asks for a recording.

### Keeping the copy right

- **Load, resync, collaboration join:** the copy becomes the graph's state after the load has finished
  applying icons, colors and layout, where the history is cleared today.
- **Undo and redo:** record anything pending first, then restore, then the copy becomes the graph's
  state. A failed undo also refreshes the copy. Undo and redo are ignored during a gesture.
- **A collaborator's change, no gesture:** record anything pending first, apply the change, then the
  copy becomes the graph's state.
- **A collaborator's change during a gesture:** update only the cells in the message, from the graph
  after the change and its icon refresh. For position, size, vertices, parent, source and target, a
  property the message did not carry keeps the copy's value, so a half-finished drag is not taken for
  the starting point. Cells the change removed, including edges removed with their node, leave the copy.
- Neither undo, redo nor a collaborator's change ever adds an entry.

### Selection and effects must not look like edits

The comparison ignores `filter`, port visibility, tools and z-order. Three effects write other,
saved attributes:

- **Edge selection** sets `line/stroke` and `line/strokeWidth`, and deselection writes the defaults
  over the user's color. This is an existing bug: selecting a colored edge loses its color. Edge
  selection uses the glow (`filter`) only, as nodes have since #654.
- **Text box creation fade** sets `body/fill`. It uses the `filter` only.
- **Invalid drop feedback** sets the stroke during a drag. It must be restored exactly before the
  gesture's recording, including when the node had no stroke of its own.

## What goes away

- `previousCellState` everywhere: operation metadata, adapter events, facade and component parameters.
- `previousState` and `currentState` as inputs to history, and the executors' capturing for it.
- Drag tracking and its 150 ms timer, `_handleDragCompletion` and its geometry helpers.
- `_captureLayoutHistoryStates`, and the empty `update-node` batches that exist only to carry it.

## Not in this change

The other #1130 items stay there: undo blocked behind a permanently missing node, bent edges inside a
restored boundary, live port attributes, `onParent`'s `previous` id, and the threat model items.
Undo in a collaboration session stays with the server.

This change does close these #1130 items: pasted edges not recorded, one drag as several undo steps,
the drag pause, and the partly failed deletion.

## Defaults chosen

- Undo and redo are ignored while the button is held.
- Losing window focus ends a gesture; whatever moves after that is recorded at the next release.
- `shortcut: the whole diagram is compared on every edit, upgrade when an edit on a real diagram lags.`

## State

The copy lives in memory, one per open editor, and is rebuilt by every load. Nothing is persisted, so
second runs and leftovers do not apply. Overlap is a remote change during a gesture, covered above.

## Tests

Unit tests against a real X6 graph where the graph's behavior matters:

1. Each edit kind undoes and redoes to the exact cell: color, label, icon set/remove/placement, layout
   lock/unlock, drag, resize, vertices, reconnect, embed, unembed, add, delete, paste with edges.
2. An edit that supplies nothing but its request is recorded correctly (the regression test for the
   bug class).
3. A drag that pauses, then continues, gives one entry and one message, with the final position only.
4. A container drag with children gives one entry.
5. A collaborator recolors the dragged node mid-drag, with and without position in the message: one
   entry with the move only; undo keeps their color and returns to the true start.
6. A collaborator deletes the dragged node or its edge's end mid-drag: no error, no entry reviving it.
7. Select, deselect, hover, creation fade and rejected drop give no entry, and a colored edge keeps its
   color and width.
8. Load, undo, redo and remote changes add no entry, and the next edit records only itself.
9. A partly failed deletion records the cells it did delete.

By hand, in two browsers: drag with a pause while the other side recolors the node.
