import '@angular/compiler';

import { vi, describe, it, expect } from 'vitest';
import { of, Subject, throwError } from 'rxjs';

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
      threatModelService: { patchDiagramProperties: () => throwError(() => error) },
      requestErrors: { showRequestFailed },
      notificationService: { showSaveRefused },
      _enterSessionElsewhere: vi.fn(),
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
});
