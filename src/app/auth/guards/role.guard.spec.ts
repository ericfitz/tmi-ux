import '@angular/compiler';

import {
  EnvironmentInjector,
  createEnvironmentInjector,
  runInInjectionContext,
} from '@angular/core';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { Observable, firstValueFrom, of, throwError } from 'rxjs';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { partialMock } from '@testing/partial-mock';

import { adminGuard, reviewerGuard } from './role.guard';
import { AuthService } from '../services/auth.service';
import { LoggerService } from '../../core/services/logger.service';
import { NotificationService } from '../../shared/services/notification.service';

describe.each([
  ['adminGuard', adminGuard, 'is_admin', 'is_security_reviewer', 'admin.title'],
  ['reviewerGuard', reviewerGuard, 'is_security_reviewer', 'is_admin', 'triage.title'],
] as const)('%s', (_name, guard, role, otherRole, pageKey) => {
  const authService = { refreshUserProfile: vi.fn(), getLandingPage: () => '/intake' };
  const router = { navigate: vi.fn() };
  const notifications = { showError: vi.fn(), showRequestFailed: vi.fn() };
  let injector: EnvironmentInjector;

  beforeEach(() => {
    vi.clearAllMocks();
    injector = createEnvironmentInjector(
      [
        { provide: AuthService, useValue: authService },
        { provide: Router, useValue: router },
        { provide: LoggerService, useValue: { warn: vi.fn() } },
        { provide: NotificationService, useValue: notifications },
        { provide: TranslocoService, useValue: { translate: (key: string) => key } },
      ],
      partialMock<EnvironmentInjector>({ get: () => null }),
    );
  });

  afterEach(() => injector.destroy());

  function run(profile$: Observable<unknown>): Promise<unknown> {
    authService.refreshUserProfile.mockReturnValue(profile$);
    return runInInjectionContext(injector, () =>
      firstValueFrom(
        guard(
          partialMock<ActivatedRouteSnapshot>({}),
          partialMock<RouterStateSnapshot>({}),
        ) as Observable<unknown>,
      ),
    );
  }

  it('lets a user with the role in, without a message', async () => {
    expect(await run(of({ [role]: true }))).toBe(true);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(notifications.showError).not.toHaveBeenCalled();
  });

  it.each([{ [role]: false }, {}, { [otherRole]: true }])(
    'redirects the user %o and says why',
    async profile => {
      expect(await run(of(profile))).toBe(false);
      expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/intake']);
      expect(notifications.showError).toHaveBeenCalledExactlyOnceWith(
        'auth.unauthorized.noPermission',
      );
    },
  );

  it('redirects and reports a failed check', async () => {
    const error = new Error('Network error');
    expect(await run(throwError(() => error))).toBe(false);
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/intake']);
    expect(notifications.showRequestFailed).toHaveBeenCalledExactlyOnceWith(
      'load',
      pageKey,
      expect.any(String),
      error,
    );
  });
});
