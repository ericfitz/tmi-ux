import '@angular/compiler';

import { vi, describe, it, expect } from 'vitest';
import { Subject, throwError } from 'rxjs';

import { DfdComponent } from './dfd.component';

/** #1145: a failed save must reach the user, and the page must not show it as saved. */
describe('DfdComponent failed requests', () => {
  it('reports a failed include-in-report change and unticks the box again', () => {
    const error = new Error('boom');
    const showRequestFailed = vi.fn();
    const component = Object.assign(Object.create(DfdComponent.prototype), {
      threatModelId: 'tm-1',
      dfdId: 'd-1',
      isReadOnlyMode: false,
      isCollaborating: false,
      includeInReport: false,
      cdr: { detectChanges: vi.fn() },
      threatModelService: { patchDiagramProperties: () => throwError(() => error) },
      requestErrors: { showRequestFailed },
      _destroy$: new Subject<void>(),
    }) as DfdComponent;

    component.onIncludeInReportChange({ checked: true });

    expect(showRequestFailed).toHaveBeenCalledWith(
      'save',
      'common.includeInReport',
      'Failed to update diagram include_in_report',
      error,
    );
    expect(component.includeInReport).toBe(false);
  });
});
