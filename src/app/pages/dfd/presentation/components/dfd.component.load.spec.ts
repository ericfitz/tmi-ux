import '@angular/compiler';
import '../../../../../testing/x6-jsdom';

import { Observable, of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { createTypedMockLoggerService } from '../../../../../testing/mocks';
import { DfdComponent } from './dfd.component';

describe('DfdComponent when the diagram does not load', () => {
  function setup() {
    const orchestrator = {
      getState: () => ({ initialized: false }),
      initialize: vi.fn<() => Observable<boolean>>(),
      setReadOnlyMode: vi.fn(),
      disableAutoSave: vi.fn(),
      saveManually: vi.fn(),
      saveManuallyWithImage: vi.fn(),
    };
    const notificationService = { showDiagramLoadFailed: vi.fn(() => of(undefined)) };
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
    expect(orchestrator.saveManually).not.toHaveBeenCalled();
    expect(orchestrator.saveManuallyWithImage).not.toHaveBeenCalled();
  });
});
