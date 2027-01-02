import '@angular/compiler';
import '../../../../../testing/x6-jsdom';

import { Observable, of, Subject, Subscription, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { createTypedMockLoggerService } from '../../../../../testing/mocks';
import { DfdComponent } from './dfd.component';

describe('DfdComponent when a save meets a newer diagram (#1152)', () => {
  function setup() {
    const orchestrator = {
      getState: () => ({ initialized: false, hasUnsavedChanges: false }),
      initialize: vi.fn(() => of(true)),
      setReadOnlyMode: vi.fn(),
      disableAutoSave: vi.fn(),
      enableAutoSave: vi.fn(),
      updateDiagramMetadata: vi.fn(),
      reload: vi.fn<() => Observable<boolean>>(() => of(true)),
      whenSettled: vi.fn<() => Observable<boolean>>(() => of(false)),
      keepThumbnailForOverwrite: vi.fn<(capture: () => Promise<string | null>) => void>(),
      overwriteStoredDiagram: vi.fn<() => Observable<boolean>>(() => of(true)),
      saveProperties: vi.fn(() => of({ name: 'New' })),
      cellsLoaded$: new Subject(),
      saveRefused$: new Subject<void>(),
      saveConflict$: new Subject<void>(),
      saveFailed$: new Subject<void>(),
      state$: new Subject(),
      selectionChanged$: new Subject(),
      historyChanged$: new Subject(),
    };
    const cdr = { detectChanges: vi.fn() };
    const showRequestFailed = vi.fn();
    const leftActiveSession$ = new Subject<void>();
    const checkForExistingSession = vi.fn<() => Observable<object | null>>(() => of(null));
    const closed: Subject<{ confirmed: boolean } | undefined>[] = [];
    const dialog = {
      open: vi.fn(
        (_component: unknown, _config: { data: { cancelLabel: string; message: string } }) => {
          const result$ = new Subject<{ confirmed: boolean } | undefined>();
          closed.push(result$);
          return { afterClosed: () => result$ };
        },
      ),
    };
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      logger: createTypedMockLoggerService(),
      cdr,
      graphContainer: { nativeElement: document.createElement('div') },
      appDfdOrchestrator: orchestrator,
      collaborationService: {
        isCollaborating$: new Subject(),
        leavingSession$: new Subject<void>(),
        leftActiveSession$,
        checkForExistingSession,
      },
      appPersistenceCoordinator: { saveStatus$: new Subject() },
      notificationService: { showSaveRefused: () => of(undefined) },
      requestErrors: { showRequestFailed },
      dialog,
      threatModelId: 'tm',
      dfdId: 'diagram',
      isCollaborating: false,
      sessionElsewhere: null,
      _sessionWatch: null,
      _loadProblem: null,
      _saveConflict: null,
      _checkboxSaves: new Map(),
      _destroy$: new Subject<void>(),
      _subscriptions: new Subscription(),
      setupContextMenuHandlers: vi.fn(),
      setupPortClickHandlers: vi.fn(),
      _captureDiagramSvgThumbnail: () => Promise.resolve('thumbnail'),
    }) as {
      isReadOnlyMode: boolean;
      diagramName: string | null;
      includeInReport: boolean;
      loadingLatest: boolean;
      onIncludeInReportChange(event: { checked: boolean }): void;
      initializeWithPermission(permission: string): void;
      onDiagramNameChange(name: string): void;
      ngOnDestroy(): void;
    };
    component.initializeWithPermission('writer');
    orchestrator.setReadOnlyMode.mockClear();
    cdr.detectChanges.mockClear();

    const answer = (result?: { confirmed: boolean }): void => closed.at(-1)!.next(result);
    const cancelLabel = (): string => dialog.open.mock.calls.at(-1)![1].data.cancelLabel;
    const message = (): string => dialog.open.mock.calls.at(-1)![1].data.message;
    return {
      component,
      orchestrator,
      dialog,
      answer,
      cancelLabel,
      message,
      cdr,
      leftActiveSession$,
      checkForExistingSession,
      showRequestFailed,
    };
  }

  it('reports a failed save, also one that fails after the editor is left (#1175)', () => {
    const { component, orchestrator, showRequestFailed } = setup();
    component.ngOnDestroy();
    orchestrator.saveFailed$.next();
    expect(showRequestFailed).toHaveBeenCalledExactlyOnceWith(
      'save',
      'common.objectTypes.diagram',
      expect.any(String),
    );
  });

  it('locks the editor and asks once', () => {
    const { component, orchestrator, dialog } = setup();

    orchestrator.saveConflict$.next();
    orchestrator.saveConflict$.next();

    expect(component.isReadOnlyMode).toBe(true);
    expect(orchestrator.setReadOnlyMode).toHaveBeenLastCalledWith(true);
    expect(dialog.open).toHaveBeenCalledTimes(1);
    expect(dialog.open.mock.calls[0][1]).toMatchObject({
      disableClose: true,
      closeOnNavigation: false,
      data: {
        title: 'editor.saveConflict.title',
        message: 'editor.saveConflict.message',
        confirmLabel: 'editor.saveConflict.overwrite',
        cancelLabel: 'editor.saveConflict.loadLatest',
      },
    });
  });

  it('asks again when the dialog closes without a choice', () => {
    const { component, orchestrator, dialog, answer } = setup();

    orchestrator.saveConflict$.next();
    answer(undefined);

    expect(dialog.open).toHaveBeenCalledTimes(2);
    expect(orchestrator.reload).not.toHaveBeenCalled();
    expect(component.isReadOnlyMode).toBe(true);
  });

  it('keeps the canvas when a session ends while the dialog is open', () => {
    vi.useFakeTimers();
    try {
      const { component, orchestrator, leftActiveSession$ } = setup();

      orchestrator.saveConflict$.next();
      leftActiveSession$.next();
      vi.advanceTimersByTime(0);

      expect(orchestrator.reload).not.toHaveBeenCalled();
      expect(component.isReadOnlyMode).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the canvas when a save under way ends in a conflict after the session (#1171)', () => {
    vi.useFakeTimers();
    try {
      const { orchestrator, leftActiveSession$ } = setup();
      const settled$ = new Subject<boolean>();
      orchestrator.whenSettled.mockReturnValue(settled$);

      leftActiveSession$.next();
      vi.advanceTimersByTime(0);
      orchestrator.saveConflict$.next();
      settled$.next(false);

      expect(orchestrator.reload).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows progress and unlocks only once the reload succeeds', () => {
    const { component, orchestrator, answer } = setup();
    const reloaded$ = new Subject<boolean>();
    orchestrator.reload.mockReturnValue(reloaded$);

    orchestrator.saveConflict$.next();
    answer({ confirmed: false });
    expect(orchestrator.reload).toHaveBeenCalledTimes(1);
    expect(component.loadingLatest).toBe(true);
    expect(component.isReadOnlyMode).toBe(true);

    reloaded$.next(true);
    expect(component.loadingLatest).toBe(false);
    expect(component.isReadOnlyMode).toBe(false);
    expect(orchestrator.setReadOnlyMode).toHaveBeenLastCalledWith(false);
    expect(orchestrator.overwriteStoredDiagram).not.toHaveBeenCalled();
  });

  it('asks again, still locked, when the reload fails', () => {
    const { component, orchestrator, dialog, answer } = setup();
    orchestrator.reload.mockReturnValue(of(false));

    orchestrator.saveConflict$.next();
    answer({ confirmed: false });

    expect(dialog.open).toHaveBeenCalledTimes(2);
    expect(component.isReadOnlyMode).toBe(true);
  });

  it('unlocks before it overwrites, and can ask about a later conflict', () => {
    const { component, orchestrator, dialog, answer } = setup();
    let lockedAtOverwrite: unknown;
    orchestrator.overwriteStoredDiagram.mockImplementation(() => {
      lockedAtOverwrite = orchestrator.setReadOnlyMode.mock.lastCall?.[0];
      return of(false);
    });

    orchestrator.saveConflict$.next();
    answer({ confirmed: true });

    expect(lockedAtOverwrite).toBe(false);
    expect(component.isReadOnlyMode).toBe(false);
    expect(dialog.open).toHaveBeenCalledTimes(1);
    orchestrator.saveConflict$.next();
    expect(dialog.open).toHaveBeenCalledTimes(2);
  });

  it('asks again, keeping the canvas, when it cannot overwrite during a session (#1171)', () => {
    vi.useFakeTimers();
    try {
      const { component, orchestrator, dialog, answer, message, checkForExistingSession } = setup();
      checkForExistingSession.mockReturnValue(of({}));

      orchestrator.saveConflict$.next();
      orchestrator.saveRefused$.next();
      answer({ confirmed: true });
      checkForExistingSession.mockReturnValue(of(null));
      vi.advanceTimersByTime(0);

      expect(dialog.open).toHaveBeenCalledTimes(2);
      expect(message()).toBe('editor.saveConflict.overwriteFailed');
      expect(orchestrator.overwriteStoredDiagram).not.toHaveBeenCalled();
      expect(orchestrator.reload).not.toHaveBeenCalled();

      answer({ confirmed: true });
      expect(orchestrator.overwriteStoredDiagram).toHaveBeenCalledTimes(1);
      expect(component.isReadOnlyMode).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks again, keeping the canvas, when a session refuses the overwrite (#1171)', () => {
    vi.useFakeTimers();
    try {
      const { component, orchestrator, dialog, answer, message } = setup();
      orchestrator.overwriteStoredDiagram.mockImplementation(() => {
        orchestrator.saveRefused$.next();
        return of(false);
      });

      orchestrator.saveConflict$.next();
      answer({ confirmed: true });
      vi.advanceTimersByTime(0);

      expect(dialog.open).toHaveBeenCalledTimes(2);
      expect(message()).toBe('editor.saveConflict.overwriteFailed');
      expect(orchestrator.reload).not.toHaveBeenCalled();
      expect(component.isReadOnlyMode).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('after the editor is left', () => {
    it('offers to discard, which does nothing', () => {
      const { component, orchestrator, dialog, answer, cancelLabel } = setup();
      component.ngOnDestroy();

      orchestrator.saveConflict$.next();
      expect(cancelLabel()).toBe('editor.saveConflict.discard');
      answer({ confirmed: false });

      expect(orchestrator.reload).not.toHaveBeenCalled();
      expect(orchestrator.overwriteStoredDiagram).not.toHaveBeenCalled();
      expect(orchestrator.setReadOnlyMode).not.toHaveBeenCalled();
      expect(dialog.open).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['fails', () => of(false)],
      ['throws', () => throwError(() => new Error('boom'))],
    ])('asks again when the overwrite %s', (_, overwrite) => {
      const { component, orchestrator, dialog, answer, message, cdr } = setup();
      orchestrator.overwriteStoredDiagram.mockImplementation(overwrite);
      component.ngOnDestroy();

      orchestrator.saveConflict$.next();
      answer({ confirmed: true });

      expect(orchestrator.overwriteStoredDiagram).toHaveBeenCalledTimes(1);
      expect(dialog.open).toHaveBeenCalledTimes(2);
      expect(message()).toBe('editor.saveConflict.overwriteFailed');
      expect(orchestrator.setReadOnlyMode).not.toHaveBeenCalled();
      expect(cdr.detectChanges).not.toHaveBeenCalled();
    });

    it('asks again without a second message when the overwrite is refused (#1178)', () => {
      const { component, orchestrator, dialog, answer, showRequestFailed } = setup();
      orchestrator.overwriteStoredDiagram.mockImplementation(() => {
        orchestrator.saveFailed$.next();
        return of(false);
      });
      component.ngOnDestroy();

      orchestrator.saveConflict$.next();
      answer({ confirmed: true });

      expect(dialog.open).toHaveBeenCalledTimes(2);
      expect(showRequestFailed).not.toHaveBeenCalled();
    });

    it('does not ask when the save made on leaving stored the canvas', () => {
      const { component, orchestrator, dialog, answer } = setup();
      const overwritten$ = new Subject<boolean>();
      orchestrator.overwriteStoredDiagram.mockReturnValue(overwritten$);
      orchestrator.whenSettled.mockReturnValue(of(true));

      orchestrator.saveConflict$.next();
      answer({ confirmed: true });
      component.ngOnDestroy();
      overwritten$.next(false);

      expect(dialog.open).toHaveBeenCalledTimes(1);
    });

    it('renames the first button of an open dialog, and keeps a thumbnail', async () => {
      const { component, orchestrator, cancelLabel } = setup();

      orchestrator.saveConflict$.next();
      component.ngOnDestroy();

      expect(cancelLabel()).toBe('editor.saveConflict.discard');
      const capture = orchestrator.keepThumbnailForOverwrite.mock.calls[0][0];
      expect(await capture()).toBe('thumbnail');
    });
  });

  it('sends a property change through the save queue', () => {
    const { component, orchestrator } = setup();

    component.onDiagramNameChange('New');

    expect(orchestrator.saveProperties).toHaveBeenCalledWith({ name: 'New' });
    expect(component.diagramName).toBe('New');
  });

  it.each([
    ['answered', (save$: Subject<object>) => save$.next({ include_in_report: false })],
    ['refused', (save$: Subject<object>) => save$.error({ status: 409 })],
  ])('ignores the save of a checkbox toggled again before it is %s (#1171)', (_, respond) => {
    const { component, orchestrator } = setup();
    const first$ = new Subject<{ name: string }>();
    orchestrator.saveProperties
      .mockReturnValueOnce(first$)
      .mockReturnValueOnce(new Subject<{ name: string }>())
      .mockReturnValueOnce(new Subject<{ name: string }>());
    Object.assign(component, { includeInReport: true, _handleMetadataSaveError: vi.fn() });

    component.onIncludeInReportChange({ checked: false });
    component.onIncludeInReportChange({ checked: true });
    component.onIncludeInReportChange({ checked: false });
    orchestrator.updateDiagramMetadata.mockClear();
    respond(first$ as Subject<object>);

    expect(component.includeInReport).toBe(false);
    expect(orchestrator.updateDiagramMetadata).not.toHaveBeenCalled();
  });

  it('keeps a checkbox as set while its save waits', () => {
    const { component, orchestrator } = setup();
    let stored = { includeInReport: true };
    orchestrator.updateDiagramMetadata.mockImplementation((change: typeof stored) => {
      stored = { ...stored, ...change };
      orchestrator.state$.next(stored);
    });
    const saved$ = new Subject<{ name: string }>();
    orchestrator.saveProperties.mockReturnValue(saved$);
    orchestrator.state$.next(stored);

    component.onIncludeInReportChange({ checked: false });
    orchestrator.state$.next(stored);

    expect(component.includeInReport).toBe(false);
  });
});
