# Version check on diagram saves: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A diagram save from the editor is refused, and the user asked, when the stored diagram is newer than the canvas.

**Architecture:** `AppDfdOrchestrator` holds the version the canvas is based on and sends it as `If-Match` from its existing one-at-a-time save queue. Property edits join that queue. The component locks the editor and shows the shared confirm dialog on a conflict.

**Tech Stack:** Angular, RxJS, Vitest, Transloco.

**Spec:** `docs/superpowers/specs/2026-12-26-diagram-save-version-design.md`

## Global constraints

- `version` is the lock version. `update_vector` is a different counter; do not use it here.
- Header value: `"5"` with the double quotes for a number, `*` bare for any version.
- A conflict is `errorStatus === 409` and `errorCode === 'version_mismatch'`. Any other 409 is an active session.
- No header when the version is `null` or `undefined`.
- Do not push. The branch merges only after ericfitz/tmi#1388 is deployed.

## Review focus

- An edit made while the refused save was in flight: overwriting stores the canvas with that edit (Task 2).
- A failed overwrite followed by the autosave retry must not open the dialog again (Task 2).
- A rename while an autosave is in flight must not cause a conflict (Task 2).
- Closing the editor sends one or two saves; both refused must give one dialog (Task 3).
- Reopening the diagram after a refused leaving save must not hang (Task 2).

---

### Task 1: Send and read the version

**Files (each with its existing spec file):**
- `src/app/core/services/api.service.ts`
- `src/app/pages/tm/models/diagram.model.ts`, `src/app/pages/tm/services/threat-model.service.ts`
- `src/app/pages/dfd/application/services/app-persistence-coordinator.service.ts` (types only), `app-diagram.service.ts`, `app-diagram-resync.service.ts`
- `src/app/pages/dfd/infrastructure/strategies/infra-rest-persistence.strategy.ts`

**Produces:**
- `api.service.ts`: `export type IfMatch = number | '*'`; `patch<T>(endpoint, operations, timeoutMs?: number, ifMatch?: IfMatch | null)`
- `Diagram.version?: number`
- `patchDiagramCells(tmId, id, cells, ifMatch?)`, `patchDiagramWithImage(tmId, id, cells, imageData, ifMatch?)`, `patchDiagramProperties(tmId, id, properties, ifMatch?)`, each `IfMatch | null`
- `SaveOperation.ifMatch?: IfMatch | null`; `SaveResult.version?: number`; `SaveResult.errorCode?: string` (the error body's `error`, when it is a string)
- `DiagramData.version?: number`; the strategy's `LoadResult.data` has `version`, and also `timmy_enabled`, which it drops today
- `ResyncResult.diagram?: Diagram`: the diagram put on the canvas, on success

- [ ] **Step 1: Failing tests**
  - `ApiService.patch`: `ifMatch: 5` sends `If-Match: "5"`; `'*'` sends `*`; `null` sends no such header; `Content-Type` stays `application/json-patch+json`.
  - `ThreatModelService`: each of the three methods passes `ifMatch` on.
  - Strategy: `save({..., ifMatch: 5})` passes 5 to both PATCH methods; success gives `version` from the response; an `HttpErrorResponse` 409 with body `{ error: 'version_mismatch' }` gives `errorStatus: 409, errorCode: 'version_mismatch'`; `load` returns `version` and `timmy_enabled`.
  - Resync: a successful result has `diagram` equal to the one fetched.
- [ ] **Step 2:** `pnpm exec vitest run <the spec files>`: the new tests fail.
- [ ] **Step 3:** Implement the signatures above.
- [ ] **Step 4:** Same command passes, then `pnpm run verify` passes.
- [ ] **Step 5:** Commit: `fix: let diagram saves carry a version (#1152)`

---

### Task 2: The orchestrator holds the version and detects conflicts

**Files:**
- `src/app/pages/dfd/application/services/app-dfd-orchestrator.service.ts` and its spec
- `src/app/pages/dfd/application/undo-redo-roundtrip.spec.ts`

`ThreatModelService` becomes a constructor dependency, and the constructor subscribes to `resyncCompleted$`. Both specs build the service by hand (the first one twice) and their resync mocks have no `resyncCompleted$`: update them.

**Consumes:** everything Task 1 produces.

**Produces:**
- `saveProperties(properties: Parameters<ThreatModelService['patchDiagramProperties']>[2]): Observable<Diagram>`; errors with the HTTP error
- `get saveConflict$(): Observable<void>`
- `overwriteStoredDiagram(): Observable<boolean>`

**Rules:**
- `private _baseVersion: IfMatch | null = null`. Set from `loadDiagram()` and from every successful `resyncCompleted$` that has a `diagram`, in one subscription made in the constructor (`_setupEventIntegration`), so it runs before the one in `reload()`. That subscription also updates the name, description and both flags in the state.
- `_sendPendingSave` reads `_baseVersion` when it sends, for a REST save only. A successful REST save sets `_baseVersion` to `result.version ?? null`.
- `saveProperties` adds to a list that `_sendPendingSave` drains, one request at a time, before the pending cell save, under `_saveInFlight`. It calls `patchDiagramProperties(..., '*')`. It sets `_baseVersion` to the response's version only if `_baseVersion` is a number and the response is that number plus one. The result is an `AsyncSubject` tracked in `appPendingSaves`.
- On a conflict without unsaved changes: the result is `false` and nothing else happens. `_baseVersion` stays.
- On a conflict with unsaved changes: complete the refused save's and the waiting save's results with `false`; clear the waiting save; keep the thumbnail (`imageData`) of the newer of the two that has one; set `readOnly: true` with `_updateState`, not `setReadOnlyMode`; then emit `saveConflict$`, not `saveRefused$`; schedule no retry. The existing read-only guard in `_requestSave` then refuses further saves.
- `overwriteStoredDiagram()`: sets `_baseVersion = '*'` and returns `_requestSave('manual', { imageData: <the kept one>, retryOnFailure: true })`. After `ngOnDestroy` it first sets `readOnly: false` with `_updateState`: `setReadOnlyMode` would turn the canvas keyboard shortcuts back on outside the editor. While the editor exists it leaves `readOnly` alone; the component has unlocked it, or has another reason not to.

- [ ] **Step 1: Failing tests**, one per line:
  - the save after a load with version 5 sends 5; after its response has 6, the next sends 6
  - the save after a resync with version 9 sends 9, and the state has the new name
  - a WebSocket save sends no version and leaves the held one
  - a cell save requested while a property edit is in flight is sent after it, with the version from its response (held 5, response 6)
  - a property edit whose response is 8 while 5 is held leaves 5 held
  - a property edit requested while a cell save is in flight waits for it
  - unsubscribing from `saveProperties` does not cancel the request
  - 409 `version_mismatch` with unsaved changes and a waiting save: both results emit `false` and complete, `saveConflict$` emits once, `saveRefused$` does not, the state is read-only, nothing more is sent, and a further save errors
  - 409 `conflict`: `saveRefused$` emits, `saveConflict$` does not
  - 409 `version_mismatch` without unsaved changes emits neither
  - `overwriteStoredDiagram()` sends `*` with the canvas as it is now; after a response with 12 the next save sends 12
  - an overwrite that fails with status 0: the autosave retry sends `*` again
  - after `ngOnDestroy`, `overwriteStoredDiagram()` sends the canvas and the refused save's thumbnail with `*`, does not call the facade's `setReadOnlyMode`, and can be called again after a failure
- [ ] **Step 2:** `pnpm exec vitest run src/app/pages/dfd/application/services/app-dfd-orchestrator.service.spec.ts`: the new tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command passes, then `pnpm run verify` passes.
- [ ] **Step 5:** Commit: `fix: check the version on diagram saves (#1152)`

---

### Task 3: Ask the user, and reload after ending a session

**Files:**
- `src/app/pages/dfd/presentation/components/dfd.component.ts`; new `dfd.component.save-conflict.spec.ts` beside it, built like `dfd.component.load.spec.ts`
- `dfd.component.request-errors.spec.ts` (mocks `patchDiagramProperties`; must mock `saveProperties`) and `dfd.component.load.spec.ts` (two orchestrator mocks need `saveConflict$`)
- `src/app/core/services/dfd-collaboration.service.ts` and its spec
- `src/assets/i18n/*.json`: all locales

**Consumes:** `saveProperties`, `saveConflict$`, `overwriteStoredDiagram`, `reload()`.

**Rules:**
- The four property handlers call `appDfdOrchestrator.saveProperties(...)` instead of `threatModelService.patchDiagramProperties(...)`; the rest of each handler stays.
- `_mayEdit()` is also false while a conflict is open.
- One subscription to `saveConflict$` that survives `ngOnDestroy` (the orchestrator belongs to this component, so both are freed together). Its handler opens `ConfirmActionDialogComponent` with `disableClose: true`, `closeOnNavigation: false`, and does nothing while one is open. Confirm is *Overwrite*; cancel is the other button.
- While the editor exists: cancel calls `reload()` and unlocks on success; on failure the dialog opens again. Confirm unlocks, then calls `overwriteStoredDiagram()`; an error is logged, and the dialog does not open again: the editor shows why it is locked, or the normal handling of a failed save applies.
- After the editor is destroyed: cancel does nothing. Confirm calls `overwriteStoredDiagram()`; on `false` or an error the dialog opens again. No change detection after destroy.
- `endCollaboration` emits `_leftActiveSession$` on success, after `_updateState`. Correct the comment above `_leftActiveSession$`, which says the session may go on.

**Copy**, under `editor.saveConflict`:
- `title`: This diagram has changed
- `message`: Someone else saved a newer version while you were editing, so your latest changes were not saved.
- `loadLatest`: Load latest version
- `discard`: Discard my changes
- `overwrite`: Overwrite with mine

Translate all five in every other locale. Do not run `pnpm run check-i18n` (it rewrites the files); regenerate the usage file with `uv run scripts/build-i18n-usage-map.py`.

- [ ] **Step 1: Failing tests**
  - a conflict makes the editor read-only and opens the dialog with the two options above and the `loadLatest` label
  - cancel reloads, and editing returns only after `reload()` emits `true`
  - `reload()` emitting `false` opens the dialog again and editing stays locked
  - confirm unlocks before it calls `overwriteStoredDiagram()`
  - after `ngOnDestroy` the label is `discard`; cancel calls neither `reload` nor `overwriteStoredDiagram`; confirm calls `overwriteStoredDiagram`, and `false` opens the dialog again
  - a name change calls `saveProperties({ name })`
  - `endCollaboration` success emits `leftActiveSession$` once
- [ ] **Step 2:** `pnpm exec vitest run <the spec files>`: the new tests fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command passes, then `pnpm run verify` passes.
- [ ] **Step 5:** Commit: `fix: ask before a save overwrites a newer diagram (#1152)`
