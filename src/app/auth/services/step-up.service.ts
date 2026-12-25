import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { Observable, from, of } from 'rxjs';
import { catchError, finalize, map, shareReplay, switchMap } from 'rxjs/operators';

import { LoggerService } from '../../core/services/logger.service';
import { SKIP_ERROR_HANDLING } from '../../core/tokens/http-context.tokens';
import { environment } from '../../../environments/environment';
import { PkceService } from './pkce.service';
import { StepUpOutcome, StepUpResponse } from '../models/step-up.models';
import { buildStepUpRequestParams, buildStepUpState } from '../utils/step-up.utils';
import { StepUpConfirmDialogComponent } from '../components/step-up-confirm-dialog/step-up-confirm-dialog.component';

/**
 * Orchestrates the OAuth2 step-up flow (tmi-ux#680).
 *
 * Deliberately has NO dependency on AuthService (the interceptor passes the
 * provider id in) to avoid an import cycle through the HTTP interceptor chain.
 *
 * Verifier persistence: PkceService.generatePkceParameters() internally calls
 * storeVerifier(), which writes the full PkceParameters object to sessionStorage
 * under the key 'pkce_verifier'. The callback's token exchange reads it via
 * PkceService.retrieveVerifier(). No additional persistence is needed here.
 */
@Injectable({ providedIn: 'root' })
export class StepUpService {
  private _inFlight$: Observable<StepUpOutcome> | null = null;

  /** Seam for tests: performs the top-level navigation to the IdP */
  navigateTo: (url: string) => void = url => {
    window.location.href = url;
  };

  constructor(
    private _http: HttpClient,
    private _router: Router,
    private _dialog: MatDialog,
    private _pkceService: PkceService,
    private _logger: LoggerService,
  ) {}

  /**
   * Initiate a step-up authentication flow for the given provider.
   * XHR/JSON-negotiated counterpart of AuthService.initiateStepUp (top-level redirect).
   *
   * Deduplicates concurrent callers: if a step-up is already in flight,
   * the same observable (via shareReplay(1)) is returned to all callers.
   *
   * @param providerId - The OAuth provider id (e.g. 'github', 'google')
   * @param loginHint - Email of the account to re-authenticate. Callers must pass
   *   it (this service deliberately has no AuthService dependency); without it a
   *   provider that cannot infer the subject re-authenticates the wrong account
   *   and the callback loops on "Wrong account" (#883).
   * @returns Observable<StepUpOutcome> emitting one of:
   *   - 'weak_complete'  — server short-circuited (user already step-up'd)
   *   - 'redirecting'    — user confirmed and browser is navigating to the IdP
   *   - 'cancelled'      — user dismissed the dialog, or an error occurred
   */
  public beginStepUp(providerId: string, loginHint?: string): Observable<StepUpOutcome> {
    if (this._inFlight$) {
      // The in-flight flow keeps the login_hint the first caller supplied. Every
      // caller reads it from the same auth profile, so a second caller cannot
      // currently disagree; if one ever could, the dedup would silently win.
      return this._inFlight$;
    }

    this._inFlight$ = from(this._pkceService.generatePkceParameters()).pipe(
      switchMap(pkceParams => {
        const state = buildStepUpState(this._router.url);
        localStorage.setItem('oauth_state', state);
        localStorage.setItem('oauth_provider', providerId);

        const params = buildStepUpRequestParams(
          state,
          pkceParams.codeChallenge,
          pkceParams.codeChallengeMethod,
          { loginHint },
        );

        return this._http.get<StepUpResponse>(`${environment.apiUrl}/oauth2/step_up`, {
          params,
          headers: { Accept: 'application/json' },
          context: new HttpContext().set(SKIP_ERROR_HANDLING, true),
        });
      }),
      switchMap(response => this._handleStepUpResponse(response)),
      catchError(error => {
        this._logger.error('Step-up initiation failed', error);
        this._clearStepUpStorage();
        return of('cancelled' as const);
      }),
      finalize(() => {
        this._inFlight$ = null;
      }),
      shareReplay(1),
    );

    return this._inFlight$;
  }

  private _handleStepUpResponse(response: StepUpResponse): Observable<StepUpOutcome> {
    if (response.result === 'step_up_weak_complete') {
      this._logger.info('Step-up completed via weak short-circuit', {
        provider: response.provider,
      });
      // No callback follows the weak short-circuit (cookies are rotated in
      // place), so the handoff state this flow wrote is now orphaned — clear it.
      this._clearStepUpStorage();
      return of('weak_complete' as const);
    }

    return this._dialog
      .open(StepUpConfirmDialogComponent)
      .afterClosed()
      .pipe(
        map((confirmed: boolean | undefined) => {
          if (confirmed && response.redirect_url) {
            this.navigateTo(response.redirect_url);
            return 'redirecting' as const;
          }
          if (confirmed && !response.redirect_url) {
            this._logger.warn('Step-up redirect confirmed but no redirect_url in response');
          }
          // Cancelled (or confirmed-without-url): no callback will consume the
          // handoff state, so clear it. Only the 'redirecting' path above keeps it.
          this._clearStepUpStorage();
          return 'cancelled' as const;
        }),
      );
  }

  /**
   * Remove the OAuth handoff state this flow wrote to storage. Called on every
   * terminal outcome EXCEPT 'redirecting' — the strong path needs oauth_state,
   * oauth_provider, and the PKCE verifier preserved for the /oauth2/callback
   * token exchange. Clearing on weak/cancel/error prevents a stale handoff from
   * colliding with a later login or identity-link flow that reuses these keys.
   */
  private _clearStepUpStorage(): void {
    localStorage.removeItem('oauth_state');
    localStorage.removeItem('oauth_provider');
    this._pkceService.clearVerifier();
  }
}
