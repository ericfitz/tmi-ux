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
      overwriteStoredDiagram: vi.fn<() => Observable<boolean>>(() => of(true)),
      saveProperties: vi.fn(() => of({ name: 'New' })),
      cellsLoaded$: new Subject(),
      saveRefused$: new Subject(),
      saveConflict$: new Subject<void>(),
      state$: new Subject(),
      selectionChanged$: new Subject(),
      historyChanged$: new Subject(),
    };
    const cdr = { detectChanges: vi.fn() };
    const closed: Subject<{ confirmed: boolean } | undefined>[] = [];
    const dialog = {
      open: vi.fn((_component: unknown, _config: { data: { cancelLabel: string } }) => {
        const result$ = new Subject<{ confirmed: boolean } | undefined>();
        closed.push(result$);
        return { afterClosed: () => result$ };
      }),
    };
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      logger: createTypedMockLoggerService(),
      cdr,
      graphContainer: { nativeElement: document.createElement('div') },
      appDfdOrchestrator: orchestrator,
      collaborationService: {
        isCollaborating$: new Subject(),
        leftActiveSession$: new Subject(),
      },
      appPersistenceCoordinator: { saveStatus$: new Subject() },
      dialog,
      threatModelId: 'tm',
      dfdId: 'diagram',
      isCollaborating: false,
      sessionElsewhere: null,
      _sessionWatch: null,
      _loadProblem: null,
      _saveConflict: null,
      _destroy$: new Subject<void>(),
      _subscriptions: new Subscription(),
      setupContextMenuHandlers: vi.fn(),
      setupPortClickHandlers: vi.fn(),
    }) as {
      isReadOnlyMode: boolean;
      diagramName: string | null;
      initializeWithPermission(permission: string): void;
      onDiagramNameChange(name: string): void;
      ngOnDestroy(): void;
    };
    component.initializeWithPermission('writer');
    orchestrator.setReadOnlyMode.mockClear();
    cdr.detectChanges.mockClear();

    const answer = (result?: { confirmed: boolean }): void => closed.at(-1)!.next(result);
    const cancelLabel = (): string => dialog.open.mock.calls.at(-1)![1].data.cancelLabel;
    return { component, orchestrator, dialog, answer, cancelLabel, cdr };
  }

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

  it.each([
    ['cancel', { confirmed: false }],
    ['a close with no choice', undefined],
  ])('unlocks only once the reload after %s succeeds', (_, result) => {
    const { component, orchestrator, answer } = setup();
    const reloaded$ = new Subject<boolean>();
    orchestrator.reload.mockReturnValue(reloaded$);

    orchestrator.saveConflict$.next();
    answer(result);
    expect(orchestrator.reload).toHaveBeenCalledTimes(1);
    expect(component.isReadOnlyMode).toBe(true);

    reloaded$.next(true);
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
      const { component, orchestrator, dialog, answer, cdr } = setup();
      orchestrator.overwriteStoredDiagram.mockImplementation(overwrite);
      component.ngOnDestroy();

      orchestrator.saveConflict$.next();
      answer({ confirmed: true });

      expect(orchestrator.overwriteStoredDiagram).toHaveBeenCalledTimes(1);
      expect(dialog.open).toHaveBeenCalledTimes(2);
      expect(orchestrator.setReadOnlyMode).not.toHaveBeenCalled();
      expect(cdr.detectChanges).not.toHaveBeenCalled();
    });

    it('renames the first button of an open dialog', () => {
      const { component, orchestrator, cancelLabel } = setup();

      orchestrator.saveConflict$.next();
      component.ngOnDestroy();

      expect(cancelLabel()).toBe('editor.saveConflict.discard');
    });
  });

  it('sends a property change through the save queue', () => {
    const { component, orchestrator } = setup();

    component.onDiagramNameChange('New');

    expect(orchestrator.saveProperties).toHaveBeenCalledWith({ name: 'New' });
    expect(component.diagramName).toBe('New');
  });
});
