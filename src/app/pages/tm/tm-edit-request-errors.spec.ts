import '@angular/compiler';

import { vi, describe, it, expect } from 'vitest';
import { Subscription, throwError } from 'rxjs';

import { TmEditComponent } from './tm-edit.component';

/**
 * #1145: a failed save must reach the user. TmEditComponent has too many
 * dependencies to construct, so only what the method under test touches is set.
 */
describe('TmEditComponent failed requests', () => {
  it('reports a failed project change and puts the previous project back', () => {
    const error = new Error('boom');
    const showRequestFailed = vi.fn();
    const component = Object.assign(Object.create(TmEditComponent.prototype), {
      threatModel: { id: 'tm-1', project_id: 'old' },
      canEdit: true,
      cdr: { detectChanges: vi.fn() },
      threatModelService: { patchThreatModel: () => throwError(() => error) },
      notificationService: { showRequestFailed },
      _subscriptions: new Subscription(),
    }) as TmEditComponent;

    component.onProjectChange('new');

    expect(showRequestFailed).toHaveBeenCalledWith(
      'save',
      'common.project',
      'Failed to update project',
      error,
    );
    expect(component.threatModel?.project_id).toBe('old');
  });
});
