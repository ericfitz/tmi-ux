import '@angular/compiler';
import '../../../../../testing/x6-jsdom';

import { Observable, of, Subject, Subscription, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTypedMockLoggerService } from '../../../../../testing/mocks';
import { DfdComponent } from './dfd.component';

describe('DfdComponent when the diagram does not load', () => {
  function setup() {
    const orchestrator = {
      getState: () => ({ initialized: false }),
      initialize: vi.fn<() => Observable<boolean>>(),
      setReadOnlyMode: vi.fn(),
      disableAutoSave: vi.fn(),
      saveWithThumbnail: vi.fn(),
      notLoadedCells: ['A', 'B', 'C', 'D'],
    };
    const notificationService = {
      showDiagramLoadFailed: vi.fn(() => of(undefined)),
      showDiagramCellsNotLoaded: vi.fn((_cells: string) => of(undefined)),
      dismissDiagramLoadProblem: vi.fn(),
    };
    const dfdCommand = { navigateAway: vi.fn() };
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      logger: createTypedMockLoggerService(),
      cdr: { detectChanges: vi.fn() },
      graphContainer: { nativeElement: document.createElement('div') },
      appDfdOrchestrator: orchestrator,
      notificationService,
      dfdCommand,
      threatModelId: 'tm',
      dfdId: 'diagram',
      _destroy$: new Subject<void>(),
      setupOrchestratorSubscriptions: vi.fn(),
      sessionElsewhere: null,
      _saveConflict: null,
    }) as {
      isReadOnlyMode: boolean;
      initializeWithPermission(permission: string): void;
      closeDiagram(): void;
    };
    return { component, orchestrator, notificationService, dfdCommand };
  }

  it.each([
    ['the load fails', () => of(false)],
    ['the start fails', () => throwError(() => new Error('boom'))],
  ])('tells the user, blocks editing, and closes without saving when %s', (_, initialize) => {
    const { component, orchestrator, notificationService, dfdCommand } = setup();
    orchestrator.initialize.mockImplementation(initialize);

    component.initializeWithPermission('writer');
    expect(notificationService.showDiagramLoadFailed).toHaveBeenCalledTimes(1);
    expect(component.isReadOnlyMode).toBe(true);
    expect(orchestrator.setReadOnlyMode).toHaveBeenLastCalledWith(true);

    component.closeDiagram();
    expect(dfdCommand.navigateAway).toHaveBeenCalledWith('tm');
    expect(orchestrator.saveWithThumbnail).not.toHaveBeenCalled();
  });

  it.each([
    ['writer', 'failed', false, 'showDiagramLoadFailed'],
    ['reader', 'failed', true, 'showDiagramLoadFailed'],
    ['writer', 'incomplete', false, 'showDiagramCellsNotLoaded'],
    ['reader', 'incomplete', true, 'showDiagramCellsNotLoaded'],
  ] as const)('blocks editing for a %s while a load is %s', (...args) => {
    const [permission, outcome, readOnlyAfter, message] = args;
    const { component, orchestrator, notificationService } = setup();
    const cellsLoaded$ = new Subject<string>();
    Object.assign(orchestrator, {
      cellsLoaded$,
      saveRefused$: new Subject(),
      saveConflict$: new Subject(),
      saveFailed$: new Subject(),
      state$: new Subject(),
      selectionChanged$: new Subject(),
      historyChanged$: new Subject(),
      enableAutoSave: vi.fn(),
    });
    orchestrator.initialize.mockReturnValue(of(true));
    Object.assign(component, {
      collaborationService: {
        isCollaborating$: new Subject(),
        leavingSession$: new Subject(),
        leftActiveSession$: new Subject(),
      },
      appPersistenceCoordinator: { saveStatus$: new Subject() },
      _subscriptions: new Subscription(),
      setupContextMenuHandlers: vi.fn(),
      setupPortClickHandlers: vi.fn(),
    });
    // The real one, not the stub `setup` puts on the instance
    delete (component as { setupOrchestratorSubscriptions?: unknown })
      .setupOrchestratorSubscriptions;

    component.initializeWithPermission(permission);
    cellsLoaded$.next(outcome);
    cellsLoaded$.next(outcome);
    expect(notificationService[message]).toHaveBeenCalledTimes(1);
    expect(component.isReadOnlyMode).toBe(true);
    expect(orchestrator.setReadOnlyMode).toHaveBeenLastCalledWith(true);

    if (outcome === 'incomplete')
      expect(notificationService[message]).toHaveBeenCalledWith('A, B, C, …');

    notificationService.dismissDiagramLoadProblem.mockClear();
    cellsLoaded$.next('loaded');
    expect(notificationService.dismissDiagramLoadProblem).toHaveBeenCalledTimes(1);
    expect(component.isReadOnlyMode).toBe(readOnlyAfter);
    expect(orchestrator.setReadOnlyMode).toHaveBeenLastCalledWith(readOnlyAfter);
  });
});

describe('DfdComponent outside a session that may still be running (#1138)', () => {
  function setup(permission: 'writer' | 'reader' = 'writer', joinCollaboration = false) {
    const orchestrator = {
      getState: () => ({ initialized: false }),
      initialize: vi.fn(() => of(true)),
      setReadOnlyMode: vi.fn(),
      disableAutoSave: vi.fn(),
      enableAutoSave: vi.fn(),
      reload: vi.fn(() => of(true)),
      whenSettled: () => of(true),
      cellsLoaded$: new Subject(),
      saveRefused$: new Subject<void>(),
      saveConflict$: new Subject(),
      saveFailed$: new Subject(),
      state$: new Subject(),
      selectionChanged$: new Subject(),
      historyChanged$: new Subject(),
    };
    const collaborationService = {
      isCollaborating$: new Subject<boolean>(),
      leavingSession$: new Subject<void>(),
      leftActiveSession$: new Subject<void>(),
      checkForExistingSession: vi.fn<() => Observable<object | null>>(() => of({})),
      joinCollaboration: vi.fn(() => of(true)),
      startOrJoinCollaboration: vi.fn<() => Observable<boolean>>(() => new Subject()),
    };
    const notificationService = { showSaveRefused: vi.fn(() => of(undefined)) };
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      logger: createTypedMockLoggerService(),
      cdr: { detectChanges: vi.fn() },
      graphContainer: { nativeElement: document.createElement('div') },
      appDfdOrchestrator: orchestrator,
      collaborationService,
      notificationService,
      dfdId: 'diagram',
      joinCollaboration,
      _awaitingSessionDiagram: false,
      appPersistenceCoordinator: { saveStatus$: new Subject() },
      sessionElsewhere: null,
      _sessionWatch: null,
      _rejoin: null,
      _loadProblem: null,
      _saveConflict: null,
      _destroy$: new Subject<void>(),
      _subscriptions: new Subscription(),
      setupContextMenuHandlers: vi.fn(),
      setupPortClickHandlers: vi.fn(),
    }) as {
      isReadOnlyMode: boolean;
      sessionElsewhere: { changesLost: boolean } | null;
      initializeWithPermission(permission: string): void;
      rejoinSession(): void;
    };
    component.initializeWithPermission(permission);
    return { component, orchestrator, collaborationService, notificationService };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['writer', false],
    ['reader', true],
  ] as const)(
    'stays read-only for a %s until the session has ended and the diagram reloaded',
    (permission, readOnlyAfter) => {
      vi.useFakeTimers();
      const { component, orchestrator, collaborationService } = setup(permission);
      const check = collaborationService.checkForExistingSession;

      collaborationService.leftActiveSession$.next();
      vi.advanceTimersByTime(0);
      expect(component.isReadOnlyMode).toBe(true);
      expect(component.sessionElsewhere).toEqual({ changesLost: false });

      check.mockReturnValueOnce(throwError(() => new Error('offline')));
      vi.advanceTimersByTime(15000);
      expect(component.sessionElsewhere).not.toBeNull();

      check.mockReturnValue(of(null));
      orchestrator.reload.mockReturnValueOnce(of(false));
      vi.advanceTimersByTime(15000);
      expect(component.sessionElsewhere).not.toBeNull();

      vi.advanceTimersByTime(15000);
      expect(component.sessionElsewhere).toBeNull();
      expect(component.isReadOnlyMode).toBe(readOnlyAfter);
      expect(orchestrator.setReadOnlyMode).toHaveBeenLastCalledWith(readOnlyAfter);

      check.mockClear();
      vi.advanceTimersByTime(60000);
      expect(check).not.toHaveBeenCalled();
    },
  );

  it('checks at once when the tab is shown again (#1130)', () => {
    vi.useFakeTimers();
    const { component, collaborationService } = setup();
    collaborationService.leftActiveSession$.next();
    vi.advanceTimersByTime(0);
    collaborationService.checkForExistingSession.mockReturnValue(of(null));

    document.dispatchEvent(new Event('visibilitychange'));

    expect(component.sessionElsewhere).toBeNull();
  });

  it('loads the stored diagram when the user leaves before the session has sent it (#1130)', () => {
    vi.useFakeTimers();
    const { component, orchestrator, collaborationService } = setup('writer', true);
    expect(orchestrator.reload).not.toHaveBeenCalled();

    collaborationService.leftActiveSession$.next();
    expect(orchestrator.reload).toHaveBeenCalledTimes(1);
    expect(component.isReadOnlyMode).toBe(true);
  });

  it('does not load it again when the user leaves after the session has sent it (#1130)', () => {
    vi.useFakeTimers();
    const { orchestrator, collaborationService } = setup('writer', true);

    orchestrator.cellsLoaded$.next('loaded');
    collaborationService.leftActiveSession$.next();
    expect(orchestrator.reload).not.toHaveBeenCalled();
  });

  it('loads it once when the connection fails, which is also reported as leaving (#1130)', () => {
    vi.useFakeTimers();
    const join$ = new Subject<boolean>();
    const { component, orchestrator, collaborationService } = setup('reader');
    collaborationService.startOrJoinCollaboration.mockReturnValue(join$);
    Object.assign(component, { joinCollaboration: true });
    component.initializeWithPermission('reader');

    collaborationService.leftActiveSession$.next();
    join$.error(new Error('no ticket'));
    expect(orchestrator.reload).toHaveBeenCalledTimes(1);
  });

  it('locks the editor while the session closes (#1157)', () => {
    vi.useFakeTimers();
    const { component, collaborationService } = setup();

    collaborationService.leavingSession$.next();
    expect(component.isReadOnlyMode).toBe(true);

    collaborationService.checkForExistingSession.mockReturnValue(of(null));
    collaborationService.leftActiveSession$.next();
    vi.advanceTimersByTime(0);
    expect(component.isReadOnlyMode).toBe(false);
  });

  it('says so when a save is refused, and rejoins the session', () => {
    const { component, collaborationService, notificationService, orchestrator } = setup();

    orchestrator.saveRefused$.next();
    expect(notificationService.showSaveRefused).toHaveBeenCalledTimes(1);
    expect(component.sessionElsewhere).toEqual({ changesLost: true });
    expect(component.isReadOnlyMode).toBe(true);

    component.rejoinSession();
    expect(collaborationService.joinCollaboration).toHaveBeenCalledTimes(1);
    collaborationService.isCollaborating$.next(true);
    expect(component.isReadOnlyMode).toBe(true);
    orchestrator.cellsLoaded$.next('loaded');
    expect(component.sessionElsewhere).toBeNull();
    expect(component.isReadOnlyMode).toBe(false);
  });
});

describe('DfdComponent when it is closed (#1130)', () => {
  function setup() {
    const saved$ = new Subject<boolean>();
    const orchestrator = {
      getState: () => ({ hasUnsavedChanges: true }),
      saveRefused$: new Subject<void>(),
      saveWithThumbnail: vi.fn(() => saved$),
    };
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      logger: createTypedMockLoggerService(),
      isReadOnlyMode: false,
      appDfdOrchestrator: orchestrator,
      dfdCommand: { navigateAway: vi.fn() },
      _destroy$: new Subject<void>(),
      _subscriptions: new Subscription(),
    }) as {
      onSaveManually(): void;
      closeDiagram(): void;
      commitOpenEditor(): void;
      ngOnDestroy(): void;
    };
    return { component, orchestrator };
  }

  it('saves once with the close button', () => {
    const { component, orchestrator } = setup();
    component.closeDiagram();
    component.ngOnDestroy();
    expect(orchestrator.saveWithThumbnail).toHaveBeenCalledTimes(1);
  });

  it('saves later edits although a manual save is still running', () => {
    const { component, orchestrator } = setup();
    orchestrator.getState = () => ({ hasUnsavedChanges: true, initialized: true });
    component.onSaveManually();
    component.ngOnDestroy();
    expect(orchestrator.saveWithThumbnail).toHaveBeenCalledTimes(2);
  });

  it('takes the focus from an open label editor on Back, which commits it', () => {
    const editor = document.body.appendChild(document.createElement('textarea'));
    editor.focus();
    setup().component.commitOpenEditor();
    expect(document.activeElement).not.toBe(editor);
    editor.remove();
  });
});

describe('DfdComponent cell metadata', () => {
  it('cleans the text and drops an entry that has none left (#1130)', () => {
    const executeOperation = vi.fn(() => of({ success: true }));
    const result = [
      { key: 'a\u200Bb', value: 'c\td' },
      { key: 'empty', value: '\u200B' },
    ];
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      logger: createTypedMockLoggerService(),
      hasExactlyOneSelectedCell: true,
      appDfdOrchestrator: {
        getState: () => ({ initialized: true }),
        getSelectedCells: () => ['cell'],
        getGraph: {
          getCellById: () => ({ id: 'cell', getData: () => ({}), isEdge: () => false }),
        },
        executeOperation,
      },
      dfdDialog: { openMetadata: () => ({ afterClosed: () => of(result) }) },
    }) as { onEditMetadata(): void };

    component.onEditMetadata();

    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        updates: { properties: { _metadata: [{ key: 'ab', value: 'c d' }] } },
      }),
    );
  });
});
