/**
 * Route guard for pages that need a role.
 *
 * Asks the server for the profile (GET /me) and redirects users without the role to their
 * landing page, with a message. If that request fails, AuthService answers with the profile it
 * already holds, and so does this guard (ADR 0013): the server checks every request anyway.
 */

import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { LoggerService } from '../../core/services/logger.service';
import { NotificationService } from '../../shared/services/notification.service';
import { TranslocoService } from '@jsverse/transloco';
import { map, catchError, of } from 'rxjs';

/**
 * @param role The profile flag the user needs
 * @param pageKey Translation key of the page's name, for the message if the check fails
 */
function roleGuard(role: 'is_admin' | 'is_security_reviewer', pageKey: string): CanActivateFn {
  return () => {
    const authService = inject(AuthService);
    const router = inject(Router);
    const logger = inject(LoggerService);
    const notificationService = inject(NotificationService);
    const transloco = inject(TranslocoService);

    return authService.refreshUserProfile().pipe(
      map(userProfile => {
        if (userProfile[role]) return true;
        logger.warn('Access denied: the user lacks a role', { role });
        notificationService.showError(transloco.translate('auth.unauthorized.noPermission'));
        void router.navigate([authService.getLandingPage()]);
        return false;
      }),
      catchError(error => {
        notificationService.showRequestFailed(
          'load',
          pageKey,
          `Failed to verify the role ${role}`,
          error,
        );
        void router.navigate([authService.getLandingPage()]);
        return of(false);
      }),
    );
  };
}

/** Protects the administration pages. */
export const adminGuard = roleGuard('is_admin', 'admin.title');

/** Protects the triage pages, which are for security reviewers. */
export const reviewerGuard = roleGuard('is_security_reviewer', 'triage.title');
