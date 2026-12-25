# DFD Undo from a Last-Committed Copy: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** History finds what an edit changed by comparing the diagram with a saved copy, so no edit site supplies the state before the edit.

**Architecture:** A plain class, `CommittedDiagram`, holds the copy and does the comparing. `AppHistoryService` owns it, together with pending recordings and gestures. The orchestrator turns completed operations and mouse or touch releases into recordings; loads, undo and collaborators' changes update the copy without recording.

**Tech Stack:** Angular 22, TypeScript, RxJS, AntV X6 v3, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-dfd-undo-committed-copy-design.md`

## Global Constraints

- Paths are relative to `src/app/pages/dfd/` unless they start with `src/`, `docs/` or `package.json`.
- An effect writes only `filter`, never a saved attribute.
- The history entry format, `restore-cells`, autosave and `infra-websocket-persistence.strategy.ts` keep their contracts.
- Undo, redo, load, remote changes and preference changes never add an entry of their own.
- Undo in a collaboration session stays with the server.
- Use the pnpm scripts: `pnpm run test <spec path>` for one file. Done gate: every part of `pnpm run verify`.
- Private members start with `_`, observables end with `$`, explicit return types, JSDoc on public members, no `console.log`.
- Tests use a real X6 `Graph` where the graph's behavior matters. Extend the fixture in `application/undo-redo-roundtrip.spec.ts`; do not write a second one.
- Commits: `fix:` or `refactor:` with `(#1130)`.

## Review Focus

1. A press in the diagram whose release lands outside the browser window: the next release anywhere records the change. (Task 4)
2. A collaborator's message that arrives between an edit and its deferred recording: both changes survive, and only the local one is undoable. (Task 3)
3. Closing the page right after an edit: the edit is recorded before the save-on-close check. (Task 5)
4. Viewing in read-only mode while a collaborator edits: clicks record nothing. (Task 4)
5. An undo right after an edit, before the deferred recording has run: it undoes that edit, not the one before. (Task 3)

---

### Task 1: Effects write only `filter`

**Files:**

- Modify: `infrastructure/adapters/infra-x6-selection.adapter.ts` (`applySelectionEffect`, `removeSelectionEffect`)
- Modify: `infrastructure/services/infra-visual-effects.service.ts` (invalid embedding feedback, text box fade, `removeAllEffectsFromCell`)
- Modify: `constants/styling-constants.ts` (remove constants this leaves unused)
- Test: the two matching `.spec.ts` files

**Interfaces:**

- Produces: selection, hover, creation fade and invalid-drop feedback leave `normalizeCell(captureCellForHistory(cell))` unchanged at every moment, not only after they end. Method names and signatures do not change.

- [ ] **Step 1: Write the failing tests** with real cells on a real graph:
  - `keeps a colored edge's color and width when it is selected and deselected`: set `line/stroke` to `#ff0000` and `line/strokeWidth` to `4`; assert both values while selected and after deselecting.
  - `does not change saved properties` as an `it.each` over edge selection, node selection, hover, text box fade and invalid drop: the normalized snapshot equals the original during the effect and after it.
  - `shows an invalid drop as a red glow`: `body/filter` (`text/filter` for a text box) is a red drop shadow during the effect and `none` after.
- [ ] **Step 2: Run them.** Expected: the edge, text box and invalid-drop cases fail on `stroke`, `strokeWidth`, `fill` or `_originalStroke`.
- [ ] **Step 3: Implement.** Remove the stroke, width and fill writes, and the `_originalStroke` and `_originalStrokeWidth` metadata. The invalid-drop glow uses the existing filter helpers in `DFD_STYLING_HELPERS`. If the node is selected, restore the selection glow when the feedback ends.
- [ ] **Step 4: Run both spec files.** Expected: PASS. Update old assertions that expected the stroke or fill writes.
- [ ] **Step 5: Commit** `fix: keep an edge's color when it is selected (#1130)`

### Task 2: `CommittedDiagram`

**Files:**

- Create: `utils/committed-diagram.ts`
- Test: `utils/committed-diagram.spec.ts`

**Interfaces:**

- Consumes: `captureCellForHistory`, `normalizeCell`, `changedCellProperties`.
- Produces:

```ts
export interface DiagramDifference {
  /** Changed and added cells, as they are now. */
  cells: Cell[];
  /** Changed and removed cells, as they were. */
  previousCells: Cell[];
}
export class CommittedDiagram {
  constructor(graph: Graph); // starts as the graph's state
  sync(): void; // the copy becomes the graph's state
  commit(): DiagramDifference | null; // difference from the copy, then sync(); null if none
  applyUnrecorded(change: () => void): void; // runs `change` and makes the same changes to the copy
}
```

- [ ] **Step 1: Write the failing tests**
  - `commit` returns null with no change, and for changes only to `zIndex`, `tools`, `filter` or port visibility.
  - `commit` returns a moved node in both lists, an added cell only in `cells`, and a removed node with its edges only in `previousCells`. A second `commit` returns null.
  - After `applyUnrecorded`, a following `commit` returns null when the callback recolors, adds, removes, or unembeds a cell.
  - `leaves a half-finished drag uncommitted`: move a node, recolor it inside `applyUnrecorded`, then `commit`: `previousCells[0]` has the original position and the new color; `cells[0]` has the new position and the new color.
  - The same when the callback also sets the node's position back to the original: a following move commits from the original position.
  - `applyUnrecorded` that throws still makes the partial change to the copy, then rethrows.
- [ ] **Step 2: Run them.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Compare with `ObjectExt.isEqual` on normalized cells. In `applyUnrecorded`, snapshot before and after in a `finally`. For each cell that differs: removed, delete it from the copy; added, put it in the copy; changed, lay `changedCellProperties(after, before)` over the copy's cell, deleting the properties that are null. Skip a changed cell that is not in the copy: it is a local addition not yet recorded. Add the comment `shortcut: compares the whole diagram on every edit, upgrade when an edit on a real diagram lags`.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `refactor: add a last-committed copy of the diagram (#1130)`

### Task 3: Recording in `AppHistoryService`

**Files:**

- Modify: `application/services/app-history.service.ts`, `application/services/test-helpers/mock-services.ts`
- Modify: `application/undo-redo-roundtrip.spec.ts` (it passes the constructor argument this task removes)
- Test: `application/services/app-history.service.spec.ts`

**Interfaces:**

- Consumes: Task 2.
- Produces, on `AppHistoryService`:

```ts
/** Ask for the current edit to be recorded once the running code has finished. */
record(operationType: HistoryOperationType, description: string, operationId?: string): void;
/** Record now if asked to. Does nothing during a gesture. */
flushPending(): void;
/** Run a change that is not the user's edit; it is never recorded. */
applyUnrecorded(change: () => void): void;
beginGesture(): void;
/** Ends the gesture and asks for a recording. Harmless when none is running. */
endGesture(): void;
readonly isGestureActive: boolean;
```

`addHistoryEntry` stays, called by the recording. `initialize` creates the `CommittedDiagram` from `operationContext.graph`.

- [ ] **Step 1: Write the failing tests** (fake timers, real graph)
  - `record` adds no entry until the current task ends; three calls in one task give one entry with the first call's type, description and `operationId`.
  - An entry's `providerId` is the operation context's, and `metadata.affectedCellIds` lists every cell in the entry.
  - During a gesture, `record` and `flushPending` add nothing; `endGesture` gives one entry with the requested type. With no request the type is `change-properties` and the description `Edit Diagram`.
  - `endGesture` followed by `record` in the same task gives the type and description passed to `record`.
  - `endGesture` without `beginGesture` records an outstanding difference.
  - `undo` straight after `record` undoes that edit, including when it is the only one. Undo and redo add no entry.
  - A failed undo leaves a copy equal to the graph.
  - `applyUnrecorded` records a pending edit first, then changes the graph; only the local edit is in the entry.
  - `undoUntilOperationId` straight after `record` also undoes the pending edit.
  - A rollback during a gesture leaves the dragged node's original position in the copy.
  - `clear()` drops a pending recording and syncs the copy.
- [ ] **Step 2: Run them.** Expected: FAIL, `record is not a function`.
- [ ] **Step 3: Implement.** Defer with one `setTimeout(0)` per batch, cleared in `ngOnDestroy`. `Edit Diagram` is a fallback chosen when recording, never a stored request, because a release comes before the click that makes the edit. `undo` and `redo` flush before they check `canUndo` or `canRedo`, and `undoUntilOperationId` before it counts. They sync in `finalize`; during a gesture the restore runs inside `applyUnrecorded` instead, so a half-finished drag does not become the starting point. They do not check for a gesture: rolling back a rejected operation calls `undo()` too. Remove `_cancelDragTracking` and the `AppOperationStateManager` dependency.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `refactor: record history by comparing with the committed copy (#1130)`

### Task 4: Wire operations, gestures, loads and collaborators

**Files:**

- Modify: `application/services/app-dfd-orchestrator.service.ts`, `application/services/app-remote-operation-handler.service.ts`, `application/services/app-diagram-loading.service.ts`, `infrastructure/adapters/infra-x6-graph.adapter.ts` (`edge:connected`)
- Test: their spec files, and `application/undo-redo-roundtrip.spec.ts`

**Interfaces:**

- Consumes: Task 3.
- Produces: every completed `user-interaction` operation is recorded, whether or not it succeeded or set `includeInHistory`.

- [ ] **Step 1: Write the failing tests.** First replace the round-trip fixture's own `operationCompleted$` subscriber with a real `AppDfdOrchestrator` on partial mocks, so the tests drive the shipped wiring.
  - Round trip, one entry each, undone and redone to the exact cells: paste of two nodes and their edge; container drag with two children; data-asset edit; metadata edit; deletion where one of two cells fails (the entry holds the one deleted).
  - `a drag that pauses is one entry`: press, move, wait 1000 ms, move, release. One entry, with the original and final positions, and one `sendDiagramOperation` call.
  - Release dispatched on `document`, outside the container, ends the gesture. A lost release followed by any later release records the change once.
  - A `dblclick` that removes a vertex gives one entry.
  - Mid-drag, a collaborator (a) recolors, (b) unembeds, (c) deletes the dragged node, and (d) deletes the node at the other end of its edge. For (a) and (b): one entry with the move only, and undo keeps their change. For (c) and (d): no error, and the deleted cell is in no entry.
  - Drawing an edge gives one entry of type `add-edge`.
  - A remote batch, a load and a resync add no entry; the next edit's entry holds only that edit.
  - A load that throws after clearing the graph leaves nothing to record: the next click gives no entry.
  - After the orchestrator is destroyed, a release on `document` does nothing.
  - In read-only mode, neither a gesture nor an operation records. The undo and redo commands do nothing during a gesture.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement**
  - `_handleOperationCompleted` calls `record` with `_mapToHistoryOperationType` and `_generateOperationDescription`, when the source is `user-interaction`, the diagram is not read-only, and no undo or remote change is being applied. Pass `result.affectedCellIds.length` as the count. Remove `_shouldRecordInHistory`, `_createHistoryEntry`, `_handleDragCompletion` and its helpers, and the `dragCompletions$` subscription.
  - Add the listeners in the orchestrator and remove them in a new `ngOnDestroy`. Nothing calls `destroy()`, and the component must not start to: it disposes the graph while the thumbnail save still needs it. Capture phase, because X6's vertex handles stop the event: `mousedown` and `touchstart` on the container call `beginGesture`; `mouseup`, `touchend` and `touchcancel` on `document`, and `dblclick` on the container, call `endGesture`. In read-only mode they do nothing.
  - `_executeUndoRedo` returns a successful empty result during a gesture. Its cleanup needs no wrapper: it runs before the history service syncs.
  - `_handleBatchedRemoteOperations` runs its whole body inside one `applyUnrecorded`.
  - `loadCellsIntoGraph` calls `historyService.clear()` in its `finally`, after every change to the graph. Today a load that throws skips it, and the next click would record the missing cells as deletions and send them to collaborators.
  - `edge:connected` emits `edgeAdded$` at once instead of after 50 ms, or the release records the edge first under the fallback name. The z-order and port updates stay deferred.
- [ ] **Step 4: Run the four spec files.** Expected: PASS.
- [ ] **Step 5: Commit** `fix: record each drag, paste and deletion as one undo step (#1130)`

### Task 5: Edit sites call `record`

**Files:**

- Modify: `presentation/components/dfd.component.ts`
- Test: a new `presentation/components/dfd.component.history.spec.ts`, using the prototype-instance pattern of `dfd.component.layout.spec.ts` with a real graph and `AppHistoryService`

**Interfaces:**

- Consumes: `record`, `applyUnrecorded` and `flushPending`, through `appDfdOrchestrator.getHistoryService()`.

- [ ] **Step 1: Write the failing tests**
  - Icon set, removed and moved on two selected cells: one entry holding both.
  - Layout lock, unlock and port label: one entry each, undone and redone exactly.
  - Dropping a node into an auto-fit container: one entry holding the node, the container and its rearranged children.
  - A change to the shape-border preference: no entry, and the next edit's entry holds only that edit.
  - Destroying the component right after an edit still saves it.
- [ ] **Step 2: Run them.** Expected: FAIL on entry counts.
- [ ] **Step 3: Implement.** Replace the operations that only record (`updates: {}`, and the icon operations whose change is already on the graph) with `record`. The icon operations' `updates` only rewrite `_arch` data the handler has already set. Types: `change-properties`, except `change-label` for a port label. `_runLayoutCycle` keeps its guard and calls `record('batch', 'Auto-layout')` when something changed. Remove `_captureLayoutHistoryStates`. Wrap the preference handler's graph changes in `applyUnrecorded`. Call `flushPending()` first in `ngOnDestroy`.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `fix: record icon, layout and port label edits from the diagram (#1130)`

### Task 6: Remove what nothing uses

**Files:**

- Modify: the files under "What goes away" in the spec, and their specs
- Delete: `infrastructure/adapters/infra-x6-graph-drag-tracking.adapter.spec.ts`, once each case it covers has a counterpart in Task 4's tests
- Modify: `package.json` (version)

- [ ] **Step 1:** For each name under "What goes away", run `rg -n '<name>' src e2e`, then delete the definition, its callers' arguments and its tests. Keep any name that still has a caller, and list it in the report.
- [ ] **Step 2:** Remove `previousCellState`, `previousState`, `currentState` and `includeInHistory` from the types, so the compiler finds what is left. In the executors, remove only the capturing; `affectedCellIds` stays.
- [ ] **Step 3:** Replace comments that describe the old rule, starting with `captureCellForHistory` in `utils/cell-extraction.util.ts`.
- [ ] **Step 4:** Commit, then set the version that `BASE_REF=main HEAD_REF=<branch> bash scripts/pr-version-target.sh` prints.
- [ ] **Step 5:** Run every part of `pnpm run verify`. Expected: every part exits 0.
- [ ] **Step 6: Commit** `refactor: remove hand-supplied undo state and drag tracking (#1130)`

## After the last task

- Run `pnpm test:e2e:workflows`, and compare any failure with a run on main.
- Tick the closed items on #1130: the first item, pasted edges, one drag as several steps, the drag pause, and the partly failed deletion.
- For Eric, by hand in two browsers: the checks at the end of the spec.
