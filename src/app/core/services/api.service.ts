/**
 * API Service
 *
 * This service provides a centralized interface for making HTTP requests to the TMI backend API.
 * It handles error processing, authentication integration, and request logging.
 *
 * Key functionality:
 * - Provides generic HTTP methods (GET, POST, PUT, DELETE) with consistent error handling
 * - Integrates with authentication service for automatic token handling via JWT interceptor
 * - Handles API errors with automatic retry logic and user-friendly error messages
 * - Logs all API requests for debugging and monitoring
 * - Supports query parameters and request body serialization
 * - Provides specialized error handling for authentication failures
 * - Uses environment configuration for base API URL
 * - Handles timeout and network connectivity issues gracefully
 */

import { HttpClient, HttpErrorResponse, HttpContext } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { defer, Observable, of, throwError, timer, TimeoutError } from 'rxjs';
import { catchError, finalize, retry, switchMap, timeout } from 'rxjs/operators';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';

import { LoggerService } from './logger.service';
import { environment } from '../../../environments/environment';
import { SKIP_ERROR_HANDLING } from '../tokens/http-context.tokens';
import {
  ValidationErrorDialogComponent,
  ValidationErrorData,
} from '../components/validation-error-dialog/validation-error-dialog.component';
import {
  ConfirmActionDialogComponent,
  ConfirmActionDialogData,
  ConfirmActionDialogResult,
} from '@app/shared/components/confirm-action-dialog/confirm-action-dialog.component';
import {
  extractHttpErrorDetails,
  isVersionMismatch,
  LoadLatestError,
} from '@app/shared/utils/http-error.utils';

/** Version a PUT or PATCH is based on: a resource version number, or '*' for any version */
export type IfMatch = number | '*';

/**
 * The version held after one of this client's own saves. If someone else saved in between,
 * the old one stays: what is on screen is still based on it, and the next check must fail.
 */
export function versionAfterSave(
  held: number | undefined,
  saved: number | undefined,
): number | undefined {
  return held !== undefined && saved === held + 1 ? saved : held;
}

/**
 * Service for making API requests
 * Uses environment configuration for API URL
 */
@Injectable({
  providedIn: 'root',
})
export class ApiService {
  private apiUrl = environment.apiUrl;
  private readonly SAVE_TIMEOUT = 45000; // 45 seconds for save operations
  private readonly DEFAULT_RETRY_DELAY = 1000; // 1 second fallback for 429 without Retry-After
  private readonly MAX_RETRY_DELAY = 30000; // Cap Retry-After at 30 seconds

  constructor(
    private http: HttpClient,
    private logger: LoggerService,
    private router: Router,
    private dialog: MatDialog,
  ) {
    // this.logger.info(`API Service initialized with endpoint: ${this.apiUrl}`);
  }

  /**
   * Build full URL from base API URL and endpoint
   * Normalizes slashes to prevent double-slashes or missing slashes
   * @param endpoint The API endpoint path
   * @returns Full URL with properly normalized slashes
   */
  private buildUrl(endpoint: string): string {
    // Remove trailing slash from apiUrl if present
    const baseUrl = this.apiUrl.endsWith('/') ? this.apiUrl.slice(0, -1) : this.apiUrl;

    // Ensure endpoint starts with a slash
    const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;

    return `${baseUrl}${normalizedEndpoint}`;
  }

  /**
   * Generic GET request
   * @param endpoint The API endpoint (without the base URL)
   * @param params Optional query parameters
   */
  get<T>(
    endpoint: string,
    params?: Record<string, string | number | boolean | ReadonlyArray<string | number | boolean>>,
  ): Observable<T> {
    const url = this.buildUrl(endpoint);

    // Request logging handled by JWT interceptor

    return this.http.get<T>(url, { params }).pipe(
      retry({
        count: 1,
        delay: (error: HttpErrorResponse) => this.getRetryDelay(error),
      }),
      // Response logging handled by JWT interceptor
      catchError((error: HttpErrorResponse) => this.handleError(error, 'GET', endpoint)),
    );
  }

  /**
   * GET request that returns text response (for non-JSON content types)
   * @param endpoint The API endpoint (without the base URL)
   * @param params Optional query parameters
   * @param accept Optional Accept header selecting the response media type
   */
  getText(
    endpoint: string,
    params?: Record<string, string | number | boolean | ReadonlyArray<string | number | boolean>>,
    accept?: string,
  ): Observable<string> {
    const url = this.buildUrl(endpoint);

    const headers = accept ? { Accept: accept } : undefined;

    return this.http.get(url, { params, headers, responseType: 'text' }).pipe(
      retry({
        count: 1,
        delay: (error: HttpErrorResponse) => this.getRetryDelay(error),
      }),
      catchError((error: HttpErrorResponse) => this.handleError(error, 'GET', endpoint)),
    );
  }

  /**
   * GET request that returns a Blob (for streamed file exports).
   * @param endpoint The API endpoint (without the base URL)
   * @param params Optional query parameters
   * @param accept Optional Accept header selecting the response media type
   */
  getBlob(
    endpoint: string,
    params?: Record<string, string | number | boolean | ReadonlyArray<string | number | boolean>>,
    accept?: string,
  ): Observable<Blob> {
    const url = this.buildUrl(endpoint);

    const headers = accept ? { Accept: accept } : undefined;

    return this.http.get(url, { params, headers, responseType: 'blob' }).pipe(
      retry({
        count: 1,
        delay: (error: HttpErrorResponse) => this.getRetryDelay(error),
      }),
      catchError((error: HttpErrorResponse) => this.handleError(error, 'GET', endpoint)),
    );
  }

  /**
   * Generic POST request
   * @param endpoint The API endpoint (without the base URL)
   * @param body The request body; pass null for operations that define no request body
   */
  post<T>(endpoint: string, body: Record<string, unknown> | null): Observable<T> {
    const url = this.buildUrl(endpoint);

    // Request logging handled by JWT interceptor

    return this.http.post<T>(url, body).pipe(
      // Response logging handled by JWT interceptor
      catchError((error: HttpErrorResponse) => this.handleError(error, 'POST', endpoint)),
    );
  }

  /**
   * Generic PUT request
   * @param endpoint The API endpoint (without the base URL)
   * @param body The request body
   * @param context Optional HttpContext for advanced request configuration
   */
  put<T>(
    endpoint: string,
    body: Record<string, unknown>,
    context?: HttpContext,
    ifMatch?: IfMatch,
  ): Observable<T> {
    const url = this.buildUrl(endpoint);

    // Request logging handled by JWT interceptor

    const options = {
      ...(context ? { context } : {}),
      ...(ifMatch === undefined ? {} : { headers: this._ifMatchHeader(ifMatch) }),
    };
    return this.http.put<T>(url, body, options).pipe(
      // Response logging handled by JWT interceptor
      catchError((error: HttpErrorResponse) => this.handleError(error, 'PUT', endpoint, context)),
    );
  }

  /**
   * Save a whole object or list that is based on a version the user has seen. If someone else
   * saved a newer one, ask: overwrite it, or load it (fails with LoadLatestError).
   * @param version The version held; without one the save goes through unchecked
   * @param send Sends the save with the given If-Match
   */
  saveVersioned<T>(
    version: number | undefined,
    send: (ifMatch: IfMatch) => Observable<T>,
  ): Observable<T> {
    return send(version ?? '*').pipe(
      catchError((error: unknown) =>
        isVersionMismatch(error)
          ? this._askToOverwrite().pipe(
              switchMap(overwrite =>
                overwrite ? send('*') : throwError(() => new LoadLatestError()),
              ),
            )
          : throwError(() => error),
      ),
    );
  }

  private _askToOverwrite(): Observable<boolean> {
    return defer(() => {
      const dialogRef = this.dialog.open<
        ConfirmActionDialogComponent,
        ConfirmActionDialogData,
        ConfirmActionDialogResult
      >(ConfirmActionDialogComponent, {
        width: '450px',
        disableClose: true,
        data: {
          title: 'common.saveConflictTitle',
          message: 'editor.saveConflict.message',
          confirmLabel: 'editor.saveConflict.overwrite',
          cancelLabel: 'editor.saveConflict.loadLatest',
        },
      });
      return dialogRef.afterClosed().pipe(
        // Closed without a choice, by a navigation or a change of the text direction: ask again
        switchMap(result => (result ? of(result.confirmed) : this._askToOverwrite())),
        // Whoever asked for the save is gone: an answer would do nothing
        finalize(() => dialogRef.close()),
      );
    });
  }

  private _ifMatchHeader(ifMatch: IfMatch): Record<string, string> {
    return { 'If-Match': ifMatch === '*' ? '*' : `"${ifMatch}"` };
  }

  /**
   * Generic DELETE request
   * @param endpoint The API endpoint (without the base URL)
   */
  delete<T>(endpoint: string): Observable<T> {
    const url = this.buildUrl(endpoint);

    // Request logging handled by JWT interceptor

    return this.http.delete<T>(url).pipe(
      // Response logging handled by JWT interceptor
      catchError((error: HttpErrorResponse) => this.handleError(error, 'DELETE', endpoint)),
    );
  }

  /**
   * Generic DELETE request with query parameters
   * @param endpoint The API endpoint (without the base URL)
   * @param params Optional query parameters
   */
  deleteWithParams<T>(
    endpoint: string,
    params?: Record<string, string | number | boolean | ReadonlyArray<string | number | boolean>>,
  ): Observable<T> {
    const url = this.buildUrl(endpoint);

    // Request logging handled by JWT interceptor

    return this.http.delete<T>(url, { params }).pipe(
      // Response logging handled by JWT interceptor
      catchError((error: HttpErrorResponse) => this.handleError(error, 'DELETE', endpoint)),
    );
  }

  /**
   * Generic PATCH request with JSON Patch operations
   * @param endpoint The API endpoint (without the base URL)
   * @param operations Array of JSON Patch operations
   * @param timeoutMs Optional timeout in milliseconds (defaults to SAVE_TIMEOUT for save operations)
   * @param ifMatch Optional version to send as If-Match; omitted when null or undefined
   */
  patch<T>(
    endpoint: string,
    operations: Array<{ op: string; path: string; value?: unknown }>,
    timeoutMs?: number,
    ifMatch?: IfMatch | null,
  ): Observable<T> {
    const url = this.buildUrl(endpoint);
    const requestTimeout = timeoutMs || this.SAVE_TIMEOUT;

    // Request logging handled by JWT interceptor

    return this.http
      .patch<T>(url, operations, {
        headers: {
          'Content-Type': 'application/json-patch+json',
          ...(ifMatch === null || ifMatch === undefined ? {} : this._ifMatchHeader(ifMatch)),
        },
      })
      .pipe(
        timeout(requestTimeout),
        // Response logging handled by JWT interceptor
        catchError((error: HttpErrorResponse | TimeoutError | Error) =>
          this.handleError(error, 'PATCH', endpoint),
        ),
      );
  }

  /**
   * Determines whether a failed GET request should be retried.
   * Retries on transient errors (5xx, network failures) and 429 rate limiting.
   * For 429, respects the Retry-After header if present.
   */
  private getRetryDelay(error: HttpErrorResponse): Observable<number> {
    if (error.status >= 500 || error.status === 0) {
      return timer(0);
    }

    if (error.status === 429) {
      const retryAfter = error.headers?.get('Retry-After');
      let delayMs = this.DEFAULT_RETRY_DELAY;

      if (retryAfter) {
        const seconds = Number(retryAfter);
        if (!isNaN(seconds)) {
          delayMs = seconds * 1000;
        } else {
          // Retry-After can be an HTTP-date
          const date = new Date(retryAfter).getTime();
          if (!isNaN(date)) {
            delayMs = Math.max(0, date - Date.now());
          }
        }
        delayMs = Math.min(delayMs, this.MAX_RETRY_DELAY);
      }

      this.logger.warn(`Rate limited (429), retrying after ${delayMs}ms`);
      return timer(delayMs);
    }

    return throwError(() => error);
  }

  /**
   * Standardized error handling with logging
   */
  private handleError(
    error: HttpErrorResponse | TimeoutError | Error,
    method: string,
    endpoint: string,
    context?: HttpContext,
  ): Observable<never> {
    let errorMessage = '';

    // Check if error handling should be skipped
    const skipErrorHandling = context?.get(SKIP_ERROR_HANDLING) ?? false;

    if (error instanceof TimeoutError) {
      // Request timeout
      errorMessage = `Request timeout for ${method} ${endpoint}`;
      this.logger.error(errorMessage, error);
    } else if (error instanceof HttpErrorResponse) {
      if (error.error instanceof ErrorEvent) {
        // Client-side error
        errorMessage = `Client Error: ${error.error.message}`;
        this.logger.error(errorMessage);
      } else {
        // Server-side error
        errorMessage = `Server Error: ${error.status} ${error.statusText} for ${method} ${endpoint}`;
        this.logger.error(errorMessage, error);

        // Only handle specific error types if not skipped
        // Note: 401 errors are handled exclusively by JwtInterceptor
        if (!skipErrorHandling) {
          if (error.status === 400) {
            // Handle validation errors
            this.handleValidationError(error);
          } else if (error.status === 403) {
            this.logger.warn('API returned 403 Forbidden. Redirecting to unauthorized page.');
            void this.router.navigate(['/unauthorized'], {
              queryParams: { currentUrl: this.router.url, reason: 'forbidden_api' },
            });
          }
        }

        // Log more details in debug mode
        this.logger.debugComponent('Api', 'Full error response', error);
      }
    } else {
      // Other errors (including generic Error instances)
      errorMessage = `Unexpected error during ${method} ${endpoint}: ${error.message}`;
      this.logger.error(errorMessage, error);
    }

    // Return an observable with the original error for HttpErrorResponse to preserve status codes,
    // or a user-facing error message for other error types
    if (error instanceof HttpErrorResponse) {
      return throwError(() => error);
    } else {
      return throwError(() => new Error(errorMessage));
    }
  }

  /**
   * Handle validation errors by showing a user-friendly dialog
   */
  private handleValidationError(error: HttpErrorResponse): void {
    try {
      const { error: validationError, errorDescription } = extractHttpErrorDetails(error);

      const dialogData: ValidationErrorData = {
        error: validationError || 'Unknown validation error',
        errorDescription: errorDescription || '',
      };

      this.dialog.open(ValidationErrorDialogComponent, {
        width: '500px',
        data: dialogData,
      });

      this.logger.debugComponent('Api', 'Showing validation error dialog', dialogData);
    } catch (parseError) {
      this.logger.error('Failed to parse validation error response', parseError);
    }
  }
}
