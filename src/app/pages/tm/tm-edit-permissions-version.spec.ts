import '@angular/compiler';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { of, Subject, Subscription, throwError } from 'rxjs';

import { LoadLatestError } from '@app/shared/utils/http-error.utils';
import { ThreatModel } from './models/threat-model.model';
import { TmEditComponent } from './tm-edit.component';

/** #1157: permissions are saved as a whole list, so a newer list must not be lost silently. */
describe('TmEditComponent permissions version check', () => {
  const theirs = [{ provider_id: 'theirs' }];
  const mine = [{ provider_id: 'mine' }];
  const closed$ = { current: new Subject<unknown>() };
  let patchThreatModel: ReturnType<typeof vi.fn>;
  let getThreatModelById: ReturnType<typeof vi.fn>;
  let component: TmEditComponent;

  beforeEach(() => {
    closed$.current = new Subject();
    patchThreatModel = vi.fn(() => of({ version: 6, authorization: mine, owner: {} }));
    getThreatModelById = vi.fn(() => of({ version: 9, authorization: theirs, owner: {} }));
    component = Object.assign(Object.create(TmEditComponent.prototype), {
      threatModel: { id: 'tm-1', version: 5, authorization: [], owner: {} },
      canEdit: true,
      _ownVersions: new Set<number>(),
      _subscriptions: new Subscription(),
      cdr: { detectChanges: vi.fn() },
      logger: { info: vi.fn(), debugComponent: vi.fn() },
      notificationService: { showRequestFailed: vi.fn() },
      authorizationPrepare: { prepareForApi: (permissions: unknown) => permissions },
      dialog: { open: () => ({ afterClosed: () => closed$.current }) },
      threatModelService: { patchThreatModel, getThreatModelById },
    }) as TmEditComponent;
  });

  function savePermissions(): void {
    component.openPermissionsDialog();
    closed$.current.next({ permissions: mine, owner: {} });
  }

  function saveProject(version: number): void {
    patchThreatModel.mockReturnValueOnce(of({ version } as ThreatModel));
    component.onProjectChange('p1');
  }

  it('sends the version held and keeps the one returned', () => {
    savePermissions();

    expect(patchThreatModel).toHaveBeenCalledWith('tm-1', { authorization: mine }, 5);
    expect(component.threatModel?.version).toBe(6);
  });

  it('counts its own saves of single fields, but not one that followed a save by someone else', () => {
    saveProject(6);
    expect(component.threatModel?.version).toBe(6);

    saveProject(8);
    expect(component.threatModel?.version).toBe(6);
  });

  it('counts its own saves that are answered out of order (#1171)', () => {
    saveProject(7);
    expect(component.threatModel?.version).toBe(5);

    saveProject(6);
    expect(component.threatModel?.version).toBe(7);
  });

  it('shows the stored permissions when the user wants the version that someone else saved', () => {
    patchThreatModel.mockReturnValue(throwError(() => new LoadLatestError()));

    savePermissions();

    expect(getThreatModelById).toHaveBeenCalledWith('tm-1', true);
    expect(component.threatModel?.authorization).toBe(theirs);
    expect(component.threatModel?.version).toBe(9);
  });
});
