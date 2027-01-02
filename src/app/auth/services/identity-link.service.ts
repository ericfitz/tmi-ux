import { Injectable } from '@angular/core';
import { MonoTypeOperatorFunction, Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';

import { ApiService } from '@app/core/services/api.service';
import { LoggerService } from '@app/core/services/logger.service';
import { LeavingForSignInError } from '@app/shared/utils/http-error.utils';
import {
  IdentityLinkStartResponse,
  LinkedIdentity,
  MyIdentitiesResponse,
  PendingIdentityLinkResponse,
  StepUpRequiredError,
} from '../models/identity-link.types';

/**
 * Wraps the /me/identities* endpoints. When JwtInterceptor leaves the page for a step-up
 * sign-in, StepUpRequiredError is thrown so callers can run AuthService.initiateStepUp, which
 * returns to their own page. A canceled step-up passes through as the original 401.
 * All other HTTP errors pass through unchanged (callers branch on error.details.code).
 */
@Injectable({ providedIn: 'root' })
export class IdentityLinkService {
  /** Where the IdP round-trip redirects back to with link_pending={token}. */
  readonly linkCallbackUrl = `${window.location.origin}/oauth2/link/callback`;

  constructor(
    private api: ApiService,
    private logger: LoggerService,
  ) {}

  listIdentities(): Observable<MyIdentitiesResponse> {
    return this.api.get<MyIdentitiesResponse>('me/identities').pipe(this.mapStepUp());
  }

  startLink(idp: string): Observable<IdentityLinkStartResponse> {
    // POST with query params and no body (ApiService.post takes no params arg).
    const qs = new URLSearchParams({ idp, client_callback: this.linkCallbackUrl }).toString();
    return this.api
      .post<IdentityLinkStartResponse>(`me/identities/link/start?${qs}`, null)
      .pipe(this.mapStepUp());
  }

  getPending(token: string): Observable<PendingIdentityLinkResponse> {
    return this.api
      .get<PendingIdentityLinkResponse>(`me/identities/link/pending/${encodeURIComponent(token)}`)
      .pipe(this.mapStepUp());
  }

  confirmLink(token: string): Observable<LinkedIdentity> {
    return this.api
      .post<LinkedIdentity>('me/identities/link/confirm', { token })
      .pipe(this.mapStepUp());
  }

  unlink(id: string): Observable<void> {
    return this.api.delete<void>(`me/identities/${encodeURIComponent(id)}`).pipe(this.mapStepUp());
  }

  /** Rethrow a confirmed step-up as StepUpRequiredError; pass everything else through. */
  private mapStepUp<T>(): MonoTypeOperatorFunction<T> {
    return catchError<T, Observable<T>>((err: unknown) => {
      if (err instanceof LeavingForSignInError) {
        const challenge = err.headers?.get('WWW-Authenticate') ?? '';
        if (challenge.includes('insufficient_user_authentication')) {
          this.logger.info('Identity-link call requires step-up re-authentication');
          return throwError(() => new StepUpRequiredError());
        }
      }
      return throwError(() => err);
    });
  }
}
