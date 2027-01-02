import '@angular/compiler';

import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { DashboardComponent } from './dashboard.component';

describe('DashboardComponent loading the list', () => {
  it('does not take a failed load for an empty list, until a retry succeeds (#1168)', () => {
    const fetchThreatModels = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new Error('boom')))
      .mockReturnValueOnce(of({ threat_models: [], total: 0 }));
    const component = Object.assign(Object.create(DashboardComponent.prototype), {
      cdr: { detectChanges: vi.fn() },
      threatModelService: { fetchThreatModels },
      notificationService: { showRequestFailed: vi.fn() },
      applyLocalSearch: vi.fn(),
      filters: {
        name: '',
        description: '',
        owner: '',
        securityReviewer: '',
        issueUri: '',
        statuses: [],
      },
      threatModels: [],
      pageIndex: 0,
      pageSize: 25,
    }) as DashboardComponent;

    component.loadData();
    expect(component.loadFailed).toBe(true);

    component.loadData();
    expect(component.loadFailed).toBe(false);
  });
});
