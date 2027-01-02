import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { EMPTY, MonoTypeOperatorFunction, catchError, throwError } from 'rxjs';

/**
 * Extract a human-readable error message from any error type.
 * Handles Error, HttpErrorResponse, and unknown values safely.
 *
 * @param error The caught error value
 * @param fallback Optional fallback message when no message can be extracted
 * @returns A string error message
 */
export function getErrorMessage(error: unknown, fallback = 'Unknown error'): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (error instanceof HttpErrorResponse) {
    return extractHttpErrorMessage(error) || error.message || `HTTP ${error.status}`;
  }
  if (typeof error === 'string') {
    return error;
  }
  return fallback;
}

/**
 * The save was refused because someone else saved a newer version, and the user chose to
 * load that version. Nothing was stored: reload, and show no failure.
 */
export class LoadLatestError extends Error {
  constructor() {
    super('Not saved: the user chose to load the latest version');
  }
}

/** For callers that reload in any case: complete instead of failing with LoadLatestError. */
export function completeOnLoadLatest<T>(): MonoTypeOperatorFunction<T> {
  return catchError((error: unknown) =>
    error instanceof LoadLatestError ? EMPTY : throwError(() => error),
  );
}

/**
 * A 401 for which JwtInterceptor has signed the user out, or is leaving the page for a step-up
 * sign-in. Other 401s, such as a canceled step-up sign-in, have not told the user anything.
 */
export class LeavingForSignInError extends HttpErrorResponse {
  /** @param headers Those of a step-up challenge, by which IdentityLinkService recognizes it */
  constructor(url: string, message: string, headers?: HttpHeaders) {
    super({ status: 401, statusText: 'Unauthorized', url, headers, error: { message } });
  }
}

/**
 * The user already knows: 400 (dialog), 403 (page), a sign-in or a version conflict; a second
 * message is noise.
 */
export function isAlreadyReported(error: unknown): boolean {
  return (
    error instanceof LoadLatestError ||
    error instanceof LeavingForSignInError ||
    (error instanceof HttpErrorResponse && [400, 403].includes(error.status))
  );
}

/** Whether the server refused a save because its If-Match version is no longer the stored one. */
export function isVersionMismatch(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    error.status === 409 &&
    (error.error as { error?: unknown } | null)?.error === 'version_mismatch'
  );
}

/**
 * Extract detailed error message from HTTP error response
 * Checks common API error message formats from various backend frameworks
 *
 * @param error HttpErrorResponse to extract message from
 * @returns Extracted error message or null if no message found
 */
export function extractHttpErrorMessage(error: HttpErrorResponse): string | null {
  try {
    const errorBody = error.error as unknown;

    // Handle string error bodies (e.g., plain text responses)
    if (typeof errorBody === 'string') {
      return errorBody;
    }

    // Handle object error bodies with common field names
    if (errorBody && typeof errorBody === 'object') {
      const errorObj = errorBody as Record<string, unknown>;

      // Check common error message field names in order of preference
      return (
        (errorObj['message'] as string) ||
        (errorObj['error_description'] as string) ||
        (errorObj['detail'] as string) ||
        (errorObj['error'] as string) ||
        null
      );
    }

    return null;
  } catch {
    // If we can't parse the error body, return null
    return null;
  }
}

/**
 * Extract both error and error description from HTTP error response
 * Useful for validation errors that may have both a summary and detail
 *
 * @param error HttpErrorResponse to extract from
 * @returns Object with error and errorDescription fields
 */
export function extractHttpErrorDetails(error: HttpErrorResponse): {
  error: string | null;
  errorDescription: string | null;
} {
  try {
    const errorBody = error.error as unknown;

    if (errorBody && typeof errorBody === 'object') {
      const errorObj = errorBody as Record<string, unknown>;
      return {
        error: (errorObj['error'] as string) || (errorObj['message'] as string) || null,
        errorDescription:
          (errorObj['error_description'] as string) || (errorObj['detail'] as string) || null,
      };
    }

    // Handle string error bodies
    if (typeof errorBody === 'string') {
      return {
        error: errorBody,
        errorDescription: null,
      };
    }

    return {
      error: null,
      errorDescription: null,
    };
  } catch {
    return {
      error: null,
      errorDescription: null,
    };
  }
}
