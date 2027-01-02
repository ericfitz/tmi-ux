import '@angular/compiler';

import { vi, describe, it, expect } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, Subscription, throwError } from 'rxjs';

import { DfdComponent } from './dfd.component';

/** #1145: a failed save must reach the user, and the page must not show it as saved. */
describe('DfdComponent failed requests', () => {
  function setup(error: unknown) {
    const showRequestFailed = vi.fn();
    const showSaveRefused = vi.fn(() => of(undefined));
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      threatModelId: 'tm-1',
      dfdId: 'd-1',
      isReadOnlyMode: false,
      isCollaborating: false,
      includeInReport: false,
      cdr: { detectChanges: vi.fn() },
      logger: { error: vi.fn() },
      appDfdOrchestrator: {
        saveProperties: () => throwError(() => error),
        updateDiagramMetadata: vi.fn(),
      },
      requestErrors: { showRequestFailed },
      notificationService: { showSaveRefused },
      _enterSessionElsewhere: vi.fn(),
      _checkboxSaves: new Map(),
      _destroy$: new Subject<void>(),
    }) as DfdComponent;
    component.onIncludeInReportChange({ checked: true });
    return { component, showRequestFailed, showSaveRefused };
  }

  it('reports a failed include-in-report change and unticks the box again', () => {
    const error = new Error('boom');
    const { component, showRequestFailed, showSaveRefused } = setup(error);

    expect(showRequestFailed).toHaveBeenCalledWith(
      'save',
      'common.includeInReport',
      'Failed to update diagram include_in_report',
      error,
    );
    expect(showSaveRefused).not.toHaveBeenCalled();
    expect(component.includeInReport).toBe(false);
  });

  it('gives only the session message when a session refuses the change (#1138)', () => {
    const { component, showRequestFailed, showSaveRefused } = setup({ status: 409 });

    expect(showSaveRefused).toHaveBeenCalledTimes(1);
    expect(showRequestFailed).not.toHaveBeenCalled();
    expect(component.includeInReport).toBe(false);
  });

  it.each([
    ['is refused', () => of({ success: false, error: 'refused' })],
    ['throws', () => throwError(() => 'refused')],
  ])('reports a data asset change that %s, and unticks it again (#1149)', (_, executeOperation) => {
    const showRequestFailed = vi.fn();
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      cdr: { detectChanges: vi.fn() },
      logger: { error: vi.fn(), info: vi.fn() },
      appDfdOrchestrator: { getGraph: {}, executeOperation },
      dfdNodeType: {
        getCellDataAssets: () => [],
        isDataAssetChecked: (ticked: Map<string, Set<string>>, id: string) =>
          ticked.get('cell-1')!.has(id),
      },
      requestErrors: { showRequestFailed },
      _rightClickedCell: { id: 'cell-1', isEdge: () => false },
      _selectedCellDataAssets: new Map([['cell-1', new Set<string>()]]),
      _mayEdit: () => true,
    }) as DfdComponent;

    component.toggleDataAsset('asset-1', new Event('click'));

    expect(showRequestFailed).toHaveBeenCalledExactlyOnceWith(
      'save',
      'common.objectTypes.assets',
      'Failed to update data asset association',
      'refused',
    );
    expect(component.isDataAssetChecked('asset-1')).toBe(false);
  });

  it('reports a failed export (#1175)', () => {
    const showExportFailed = vi.fn(() => of(undefined));
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      logger: { error: vi.fn() },
      appDfdOrchestrator: {
        getState: () => ({ initialized: true }),
        exportDiagram: () => throwError(() => new Error('boom')),
      },
      notificationService: { showExportFailed },
    }) as DfdComponent;

    component.onExport('png');

    expect(showExportFailed).toHaveBeenCalledTimes(1);
  });

  it.each([
    [500, 1],
    [403, 0],
  ])('reports once that the threat editor did not open on a %s (#1168)', (status, messages) => {
    const showThreatError = vi.fn(() => of(undefined));
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      threatModelId: 'tm',
      threatModelService: {
        getThreatModelById: () => throwError(() => new HttpErrorResponse({ status })),
      },
      notificationService: { showThreatError },
      _subscriptions: new Subscription(),
      _rightClickedCell: { id: 'cell-1' },
      _mayEdit: () => true,
    }) as DfdComponent;

    component.openThreatEditor();

    expect(showThreatError).toHaveBeenCalledTimes(messages);
  });
});
