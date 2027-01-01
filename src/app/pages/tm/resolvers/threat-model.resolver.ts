import { HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { ResolveFn, Router } from '@angular/router';
import { Observable, of, EMPTY } from 'rxjs';
import { map, catchError, tap } from 'rxjs/operators';
import { ThreatModel } from '../models/threat-model.model';
import { ThreatModelService } from '../services/threat-model.service';
import { ThreatModelAuthorizationService } from '../services/threat-model-authorization.service';
import { LoggerService } from '../../../core/services/logger.service';
import { NotificationService } from '../../../shared/services/notification.service';

/**
 * Resolver that loads threat model data before route activation
 * Ensures threat model is loaded and permissions are set before component initialization
 */
export const threatModelResolver: ResolveFn<ThreatModel | null> = (
  route,
  state,
): Observable<ThreatModel | null> => {
  const threatModelService = inject(ThreatModelService);
  const authorizationService = inject(ThreatModelAuthorizationService);
  const logger = inject(LoggerService);
  const router = inject(Router);
  const notificationService = inject(NotificationService);

  const threatModelId = route.paramMap.get('id');

  if (!threatModelId) {
    logger.error('No threat model ID provided in route');
    void router.navigate(['/dashboard']);
    return of(null);
  }

  // Check if we should force refresh (e.g., when coming back from DFD editor)
  const forceRefresh = route.queryParamMap.get('refresh') === 'true';

  logger.debugComponent('ThreatModelResolver', 'Resolving threat model data', {
    threatModelId,
    url: state.url,
    forceRefresh,
    routeParams: route.paramMap.keys.reduce(
      (acc, key) => {
        acc[key] = route.paramMap.get(key);
        return acc;
      },
      {} as Record<string, string | null>,
    ),
    queryParams: route.queryParamMap.keys.reduce(
      (acc, key) => {
        acc[key] = route.queryParamMap.get(key);
        return acc;
      },
      {} as Record<string, string | null>,
    ),
  });

  // Load threat model with forced refresh to ensure fresh authorization data
  // Note: ThreatModelService.getThreatModelById() already calls setAuthorization internally
  return threatModelService.getThreatModelById(threatModelId, forceRefresh).pipe(
    tap(threatModel => {
      if (threatModel) {
        // Log current user permission
        const userPermission = authorizationService.getCurrentUserPermission();
        logger.info('User permission determined', {
          threatModelId: threatModel.id,
          permission: userPermission,
        });
      }
    }),
    map(threatModel => threatModel || null),
    catchError((error: unknown) => {
      // ApiService shows the "unauthorized" page on 403, and JwtInterceptor signs out on 401
      const status = error instanceof HttpErrorResponse ? error.status : undefined;
      if (status === 401 || status === 403) {
        logger.warn('Not allowed to load threat model', { threatModelId, status });
        return EMPTY;
      }

      notificationService.showRequestFailed(
        'load',
        'common.objectTypes.threatModel',
        'Failed to resolve threat model',
        error,
      );
      void router.navigate(['/dashboard']);
      return EMPTY; // This will prevent the route from activating
    }),
  );
};
