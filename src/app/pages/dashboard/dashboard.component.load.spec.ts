import '@angular/compiler';

import { HttpErrorResponse } from '@angular/common/http';
import { NEVER, Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { createDefaultFilters } from './dashboard-filter.model';
import { DashboardComponent } from './dashboard.component';

describe('DashboardComponent requests', () => {
  function setup(threatModelService: object) {
    const snackBar = { open: vi.fn() };
    const component = Object.assign(Object.create(DashboardComponent.prototype), {
      cdr: { detectChanges: vi.fn() },
      logger: { error: vi.fn() },
      threatModelService,
      notificationService: { showRequestFailed: vi.fn() },
      snackBar,
      transloco: { translate: (key: string) => key },
      dialog: { open: () => ({ afterClosed: () => of({ confirmed: true }) }) },
      applyLocalSearch: vi.fn(),
      searchText: '',
      filters: createDefaultFilters(),
      threatModels: [],
      dataSource: { data: [] },
      pageIndex: 0,
      pageSize: 25,
    }) as DashboardComponent;
    return { component, snackBar };
  }

  it('does not take a failed load for an empty list, until a retry succeeds (#1168)', () => {
    const fetchThreatModels = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new Error('boom')))
      .mockReturnValueOnce(of({ threat_models: [], total: 0 }));
    const { component } = setup({ fetchThreatModels });

    component.loadData();
    expect(component.emptyPanel).toBe('loadFailed');

    component.loadData();
    expect(component.emptyPanel).toBe('noThreatModels');
  });

  it('ignores a late failure of an older load (#1175)', () => {
    const older = new Subject<never>();
    const fetchThreatModels = vi
      .fn()
      .mockReturnValueOnce(older)
      .mockReturnValueOnce(of({ threat_models: [], total: 0 }));
    const { component } = setup({ fetchThreatModels });

    component.loadData();
    component.loadData();
    older.error(new Error('boom'));

    expect(component.loadFailed).toBe(false);
  });

  it.each([
    ['while loading', { isLoadingThreatModels: true, loadFailed: true }, null],
    ['after a failed load with a search', { loadFailed: true, searchText: 'x' }, 'loadFailed'],
    ['without threat models', {}, 'noThreatModels'],
    ['without matches on the server', { searchText: 'x' }, 'noMatches'],
    ['without matches on the page', { threatModels: [{}], searchText: 'x' }, 'noMatches'],
    [
      'with a list',
      { threatModels: [{}], dataSource: { data: [{}] }, searchText: 'x', loadFailed: true },
      null,
    ],
  ])('shows the right panel %s (#1175)', (_case, state, panel) => {
    const { component } = setup({ fetchThreatModels: () => NEVER });
    Object.assign(component, state);
    expect(component.emptyPanel).toBe(panel);
  });

  it.each([
    [400, 0],
    [403, 0],
    [500, 1],
  ])('reports a failed delete on a %s once (#1175)', (status, messages) => {
    const { component, snackBar } = setup({
      deleteThreatModel: () => throwError(() => new HttpErrorResponse({ status })),
    });
    Object.assign(component, { threatModels: [{ id: 'tm', name: 'Model' }] });

    component.deleteThreatModel('tm', new MouseEvent('click'));

    expect(snackBar.open).toHaveBeenCalledTimes(messages);
  });
});
