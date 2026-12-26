import '@angular/compiler';

import { describe, expect, it, vi } from 'vitest';

import { DashboardComponent } from './dashboard.component';

describe('DashboardComponent after an import', () => {
  it.each([
    [true, 'threatModels.importPartial', ['warning-snackbar']],
    [false, 'threatModels.importSuccess', undefined],
  ])('reports whether parts failed (hasFailures: %s)', (hasFailures, key, panelClass) => {
    const snackBar = { open: vi.fn() };
    const router = { navigate: vi.fn() };
    const component = Object.assign(Object.create(DashboardComponent.prototype), {
      snackBar,
      router,
      transloco: { translate: (translated: string) => translated },
    }) as { navigateToImportedModel(model: object, hasFailures: boolean): void };

    component.navigateToImportedModel({ id: 'tm', name: 'Model' }, hasFailures);

    expect(snackBar.open).toHaveBeenCalledWith(
      key,
      'common.close',
      expect.objectContaining({ duration: hasFailures ? 8000 : 3000 }),
    );
    expect(snackBar.open.mock.calls[0][2].panelClass).toEqual(panelClass);
    expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm']);
  });
});
