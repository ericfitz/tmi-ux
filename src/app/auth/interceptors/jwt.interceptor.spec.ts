import '@angular/compiler';

import {
  HttpRequest,
  HttpHandler,
  HttpErrorResponse,
  HttpContext,
  HttpHeaders,
} from '@angular/common/http';
import { Injector } from '@angular/core';
import { of, throwError } from 'rxjs';
import { vi, beforeEach, describe, it, expect } from 'vitest';
import { partialMock } from '@testing/partial-mock';

import { JwtInterceptor } from './jwt.interceptor';
import { AuthService } from '../services/auth.service';
import { StepUpService } from '../services/step-up.service';
import { AuthSession } from '../models/auth.models';
import {
  IS_AUTH_RETRY,
  IS_LOGOUT_REQUEST,
  IS_STEPUP_RETRY,
  SKIP_ERROR_HANDLING,
} from '../../core/tokens/http-context.tokens';
import { createTypedMockLoggerService, type MockLoggerService } from '../../../testing/mocks';

// Mock the environment module
vi.mock('../../../environments/environment', () => ({
  environment: {
    apiUrl: 'http://localhost:8080',
    production: false,
  },
}));

import { isStepUpChallenge } from '../utils/step-up.utils';
import { LeavingForSignInError } from '../../shared/utils/http-error.utils';
import { environment } from '../../../environments/environment';

describe('JwtInterceptor', () => {
  let interceptor: JwtInterceptor;
  let authService: AuthService;
  let stepUpService: { beginStepUp: ReturnType<typeof vi.fn> };
  let loggerService: MockLoggerService;

  const mockAuthSession: AuthSession = {
    expiresIn: 3600,
    expiresAt: new Date(Date.now() + 3600000),
  };

  // Helper function to create mock requests
  const createMockRequest = (
    url: string,
    method = 'GET',
    includeClone = false,
    context?: HttpContext,
    body?: unknown,
  ): HttpRequest<unknown> => {
    const request: Record<string, unknown> = {
      url,
      method,
      headers: {
        keys: vi.fn().mockReturnValue([]),
        get: vi.fn().mockReturnValue(null),
      },
      context: context ?? new HttpContext(),
      ...(body !== undefined ? { body } : {}),
    };

    if (includeClone) {
      request['clone'] = vi.fn().mockImplementation((options: { context?: HttpContext }) => {
        return {
          ...request,
          context: options.context ?? request['context'],
        };
      });
    }

    return partialMock<HttpRequest<unknown>>(request);
  };

  /** Create a PUT request to an admin URL (used in step-up tests). */
  const makeAdminRequest = (includeClone = true): HttpRequest<unknown> =>
    createMockRequest(`http://localhost:8080/admin/settings`, 'PUT', includeClone);

  beforeEach(() => {
    const mockAuthService = {
      forceRefreshToken: vi.fn(),
      handleAuthError: vi.fn(),
      logout: vi.fn(),
      userProfile: { provider: 'github', email: 'charlie@tmi.local' },
      // Mirrors the real accessor, which is where the step-up login_hint comes from.
      userEmail: 'charlie@tmi.local',
    };

    authService = partialMock<AuthService>(mockAuthService);
    stepUpService = { beginStepUp: vi.fn() };
    loggerService = createTypedMockLoggerService();

    const mockInjector = partialMock<Injector>({
      get: vi.fn().mockImplementation((token: unknown) => {
        if (token === StepUpService) {
          return stepUpService;
        }
        return authService;
      }),
    });

    interceptor = new JwtInterceptor(mockInjector, loggerService);
  });

  describe('Core Functionality', () => {
    it('should be created', () => {
      expect(interceptor).toBeTruthy();
    });

    it('should pass through API requests without modifying headers', async () => {
      const mockRequest = createMockRequest(`${environment.apiUrl}/test`, 'GET');

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(of({ data: 'test' })),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe(() => {
          expect(mockHandler.handle).toHaveBeenCalledWith(mockRequest);
          resolve();
        });
      });
    });

    it('should pass through non-API requests unchanged', async () => {
      const mockRequest = {
        url: 'https://external-api.com/test',
        context: new HttpContext(),
      } as unknown as HttpRequest<unknown>;

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(of({ data: 'test' })),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe(() => {
          expect(mockHandler.handle).toHaveBeenCalledWith(mockRequest);
          resolve();
        });
      });
    });

    it('should pass through public API endpoints unchanged', async () => {
      const mockRequest = createMockRequest(`${environment.apiUrl}/oauth2/authorize/github`);

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(of({ data: 'login response' })),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe(() => {
          expect(mockHandler.handle).toHaveBeenCalledWith(mockRequest);
          resolve();
        });
      });
    });

    it('should pass through auth exchange endpoints unchanged', async () => {
      const mockRequest = createMockRequest(`${environment.apiUrl}/oauth2/token/google`);

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(of({ data: 'exchange response' })),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe(() => {
          expect(mockHandler.handle).toHaveBeenCalledWith(mockRequest);
          resolve();
        });
      });
    });

    it('should pass through auth authorize endpoints unchanged', async () => {
      const mockRequest = createMockRequest(`${environment.apiUrl}/oauth2/authorize/github`);

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(of({ data: 'authorize response' })),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe(() => {
          expect(mockHandler.handle).toHaveBeenCalledWith(mockRequest);
          resolve();
        });
      });
    });

    it('should pass through root health check endpoint unchanged', async () => {
      const mockRequest = createMockRequest(environment.apiUrl);

      const mockHandler = partialMock<HttpHandler>({
        handle: vi
          .fn()
          .mockReturnValue(of({ status: { code: 'OK', time: '2025-07-28T00:58:26.207Z' } })),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe(() => {
          expect(mockHandler.handle).toHaveBeenCalledWith(mockRequest);
          resolve();
        });
      });
    });

    it('should handle 401 errors with refresh and retry success', async () => {
      vi.mocked(authService.forceRefreshToken).mockReturnValueOnce(of(mockAuthSession));

      const mockRequest = createMockRequest(`${environment.apiUrl}/test`, 'GET', true);

      const unauthorizedError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/test`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi
          .fn()
          .mockReturnValueOnce(throwError(() => unauthorizedError))
          .mockReturnValueOnce(of({ data: 'success' })),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe({
          next: response => {
            expect(response).toEqual({ data: 'success' });
            expect(loggerService.warn).toHaveBeenCalledWith(
              'Received 401 Unauthorized - attempting cookie-based token refresh',
            );
            expect(loggerService.info).toHaveBeenCalledWith(
              'Token refresh successful - retrying original request',
            );
            expect(authService.forceRefreshToken).toHaveBeenCalledTimes(1);
            expect(mockHandler.handle).toHaveBeenCalledTimes(2);
            resolve();
          },
          error: () => {
            expect(true).toBe(false); // Should not error
          },
        });
      });
    });

    it('should trigger full logout on refresh failure', async () => {
      vi.mocked(authService.forceRefreshToken).mockReturnValueOnce(
        throwError(() => new Error('Token refresh failed')),
      );

      const mockRequest = createMockRequest(`${environment.apiUrl}/test`, 'GET', true);

      const unauthorizedError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/test`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => unauthorizedError)),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe({
          next: () => {
            expect(true).toBe(false); // Should not succeed
          },
          error: error => {
            expect(error).toBeInstanceOf(HttpErrorResponse);
            expect(error.status).toBe(401);
            expect(loggerService.warn).toHaveBeenCalledWith(
              'Received 401 Unauthorized - attempting cookie-based token refresh',
            );
            expect(loggerService.error).toHaveBeenCalledWith(
              'Token refresh failed - triggering logout',
              expect.any(Error),
            );
            expect(authService.handleAuthError).toHaveBeenCalledWith({
              code: 'token_refresh_failed',
              message: 'Unable to refresh authentication token',
              retryable: false,
            });
            expect(authService.logout).toHaveBeenCalled();
            resolve();
          },
        });
      });
    });

    it.each([
      [500, false],
      [401, true],
    ])('answers a %s of the retry after a refresh, signing out: %s (#1168)', (status, signsOut) => {
      vi.mocked(authService.forceRefreshToken).mockReturnValueOnce(of(mockAuthSession));
      const url = `${environment.apiUrl}/test`;
      const fail = (code: number) => throwError(() => new HttpErrorResponse({ status: code, url }));
      const handler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValueOnce(fail(401)).mockReturnValueOnce(fail(status)),
      });
      const onError = vi.fn();

      interceptor.intercept(new HttpRequest('GET', url), handler).subscribe({ error: onError });

      expect(onError.mock.calls[0][0].status).toBe(status);
      expect(handler.handle).toHaveBeenCalledTimes(2);
      expect(vi.mocked(authService.logout).mock.calls).toHaveLength(signsOut ? 1 : 0);
    });

    it('should trigger logout on 401 if request is already a retry (prevents infinite loop)', async () => {
      const retryContext = new HttpContext().set(IS_AUTH_RETRY, true);
      const mockRequest = createMockRequest(
        `${environment.apiUrl}/test`,
        'GET',
        true,
        retryContext,
      );

      const unauthorizedError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/test`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => unauthorizedError)),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe({
          next: () => {
            expect(true).toBe(false); // Should not succeed
          },
          error: error => {
            expect(error.status).toBe(401);
            expect(authService.forceRefreshToken).not.toHaveBeenCalled();
            expect(loggerService.warn).toHaveBeenCalledWith(
              '401 on retry request - triggering logout',
              expect.objectContaining({
                url: `${environment.apiUrl}/test`,
                method: 'GET',
              }),
            );
            expect(authService.logout).toHaveBeenCalled();
            resolve();
          },
        });
      });
    });

    it('should invoke beginStepUp on step-up 401 (insufficient_user_authentication) and propagate error on cancel', async () => {
      stepUpService.beginStepUp.mockReturnValue(of('cancelled'));

      const mockRequest = createMockRequest(`${environment.apiUrl}/me/identities`, 'GET', true);

      const stepUpError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/me/identities`,
        headers: new HttpHeaders({
          'WWW-Authenticate': 'Bearer error="insufficient_user_authentication"',
        }),
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => stepUpError)),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe({
          next: () => {
            expect(true).toBe(false); // Should not succeed
          },
          error: error => {
            // The original step-up error propagates unchanged when cancelled.
            expect(error).toBe(stepUpError);
            expect(error.status).toBe(401);
            // beginStepUp was invoked, but no refresh or logout.
            expect(stepUpService.beginStepUp).toHaveBeenCalledTimes(1);
            expect(authService.forceRefreshToken).not.toHaveBeenCalled();
            expect(authService.logout).not.toHaveBeenCalled();
            // Original request was handled exactly once (no retry on cancel).
            expect(mockHandler.handle).toHaveBeenCalledTimes(1);
            resolve();
          },
        });
      });
    });

    it('should handle 403 Forbidden errors', async () => {
      const mockRequest = createMockRequest(`${environment.apiUrl}/test`, 'GET', true);

      const forbiddenError = new HttpErrorResponse({
        status: 403,
        statusText: 'Forbidden',
        url: `${environment.apiUrl}/test`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => forbiddenError)),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe({
          next: () => {
            expect(true).toBe(false); // Should not succeed
          },
          error: error => {
            expect(error).toBeInstanceOf(HttpErrorResponse);
            expect(error.status).toBe(403);
            expect(authService.handleAuthError).toHaveBeenCalledWith({
              code: 'forbidden',
              message: 'You do not have permission to access this resource',
              retryable: false,
            });
            resolve();
          },
        });
      });
    });
  });

  describe('Retry Logic Edge Cases (Security)', () => {
    it('should preserve POST request body when retrying after 401', async () => {
      vi.mocked(authService.forceRefreshToken).mockReturnValueOnce(of(mockAuthSession));

      const postBody = { name: 'test-model', description: 'important data' };
      const mockRequest = createMockRequest(
        `${environment.apiUrl}/threat-models`,
        'POST',
        true,
        undefined,
        postBody,
      );

      const unauthorizedError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/threat-models`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi
          .fn()
          .mockReturnValueOnce(throwError(() => unauthorizedError))
          .mockReturnValueOnce(of({ data: 'created' })),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: () => {
            // Verify the retry request was cloned from original (preserves body)
            expect(mockRequest.clone).toHaveBeenCalledTimes(1);
            // The clone is called with only context (no setHeaders)
            const retryCloneArgs = vi.mocked(mockRequest.clone).mock.calls[0][0];
            expect(retryCloneArgs.context).toBeDefined();
            expect(retryCloneArgs.context!.get(IS_AUTH_RETRY)).toBe(true);
            expect(retryCloneArgs).not.toHaveProperty('setHeaders');
            // The clone is called on the ORIGINAL request, so body is preserved
            expect(mockHandler.handle).toHaveBeenCalledTimes(2);
            resolve();
          },
          error: () => {
            expect(true).toBe(false);
          },
        });
      });
    });

    it('should set IS_AUTH_RETRY context on retried request to prevent infinite loop', async () => {
      vi.mocked(authService.forceRefreshToken).mockReturnValueOnce(of(mockAuthSession));

      const mockRequest = createMockRequest(`${environment.apiUrl}/test`, 'GET', true);

      const unauthorizedError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/test`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi
          .fn()
          .mockReturnValueOnce(throwError(() => unauthorizedError))
          .mockReturnValueOnce(of({ data: 'success' })),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: () => {
            // Verify the retry clone was called with IS_AUTH_RETRY context
            const retryCloneArgs = vi.mocked(mockRequest.clone).mock.calls[0][0];
            expect(retryCloneArgs.context).toBeDefined();
            expect(retryCloneArgs.context!.get(IS_AUTH_RETRY)).toBe(true);
            expect(retryCloneArgs).not.toHaveProperty('setHeaders');
            resolve();
          },
          error: () => {
            expect(true).toBe(false);
          },
        });
      });
    });

    it('should emit unauthorized_after_refresh auth error on retry 401', async () => {
      const retryContext = new HttpContext().set(IS_AUTH_RETRY, true);
      const mockRequest = createMockRequest(
        `${environment.apiUrl}/test`,
        'GET',
        true,
        retryContext,
      );

      const unauthorizedError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/test`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => unauthorizedError)),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: () => {
            expect(true).toBe(false);
          },
          error: () => {
            expect(authService.handleAuthError).toHaveBeenCalledWith({
              code: 'unauthorized_after_refresh',
              message: 'Authentication failed after token refresh',
              retryable: false,
            });
            expect(authService.forceRefreshToken).not.toHaveBeenCalled();
            resolve();
          },
        });
      });
    });

    it('should pass through non-401/403 errors without retry or auth error emission', async () => {
      const mockRequest = createMockRequest(`${environment.apiUrl}/test`, 'GET', true);

      const serverError = new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error',
        url: `${environment.apiUrl}/test`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => serverError)),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: () => {
            expect(true).toBe(false);
          },
          error: error => {
            expect(error.status).toBe(500);
            expect(authService.forceRefreshToken).not.toHaveBeenCalled();
            expect(authService.handleAuthError).not.toHaveBeenCalled();
            resolve();
          },
        });
      });
    });

    it('should handle errors on public endpoints without retry logic', async () => {
      const mockRequest = createMockRequest(`${environment.apiUrl}/oauth2/callback`);

      const serverError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/oauth2/callback`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => serverError)),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: () => {
            expect(true).toBe(false);
          },
          error: error => {
            expect(error.status).toBe(401);
            expect(authService.forceRefreshToken).not.toHaveBeenCalled();
            expect(authService.handleAuthError).toHaveBeenCalledWith({
              code: 'unauthorized',
              message: 'Authentication required',
              retryable: true,
            });
            resolve();
          },
        });
      });
    });
  });

  describe('IS_LOGOUT_REQUEST handling', () => {
    it('should pass through logout requests without auth handling', async () => {
      const logoutContext = new HttpContext().set(IS_LOGOUT_REQUEST, true);
      const mockRequest = createMockRequest(
        `${environment.apiUrl}/me/logout`,
        'POST',
        false,
        logoutContext,
      );

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(of({ success: true })),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe({
          next: () => {
            expect(mockHandler.handle).toHaveBeenCalledWith(mockRequest);
            resolve();
          },
          error: () => {
            expect(true).toBe(false); // Should not error
          },
        });
      });
    });

    it('should not retry 401 on logout requests', async () => {
      const logoutContext = new HttpContext().set(IS_LOGOUT_REQUEST, true);
      const mockRequest = createMockRequest(
        `${environment.apiUrl}/me/logout`,
        'POST',
        false,
        logoutContext,
      );

      const unauthorizedError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/me/logout`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => unauthorizedError)),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe({
          next: () => {
            expect(true).toBe(false); // Should not succeed
          },
          error: () => {
            // Error passes through without refresh attempt or logout loop
            expect(authService.forceRefreshToken).not.toHaveBeenCalled();
            expect(authService.logout).not.toHaveBeenCalled();
            resolve();
          },
        });
      });
    });
  });

  describe('SKIP_ERROR_HANDLING handling', () => {
    it('should pass through requests with SKIP_ERROR_HANDLING without auth retry', async () => {
      const skipContext = new HttpContext().set(SKIP_ERROR_HANDLING, true);
      const mockRequest = createMockRequest(`${environment.apiUrl}/me`, 'GET', false, skipContext);

      const unauthorizedError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/me`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => unauthorizedError)),
      });

      await new Promise<void>(resolve => {
        const result$ = interceptor.intercept(mockRequest, mockHandler);
        result$.subscribe({
          next: () => {
            expect(true).toBe(false); // Should not succeed
          },
          error: () => {
            // Error passes through without refresh attempt or logout
            expect(authService.forceRefreshToken).not.toHaveBeenCalled();
            expect(authService.handleAuthError).not.toHaveBeenCalled();
            expect(authService.logout).not.toHaveBeenCalled();
            resolve();
          },
        });
      });
    });
  });

  describe('step-up challenge handling', () => {
    const makeStepUpError = (url: string): HttpErrorResponse =>
      new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url,
        headers: new HttpHeaders({
          'WWW-Authenticate': 'Bearer error="insufficient_user_authentication"',
        }),
      });

    it('should call beginStepUp and propagate original error when user cancels', async () => {
      stepUpService.beginStepUp.mockReturnValue(of('cancelled'));

      const mockRequest = makeAdminRequest();
      const stepUpError = makeStepUpError(`${environment.apiUrl}/admin/settings`);

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => stepUpError)),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: () => expect(true).toBe(false),
          error: error => {
            expect(error).toBe(stepUpError);
            expect(stepUpService.beginStepUp).toHaveBeenCalledTimes(1);
            expect(authService.forceRefreshToken).not.toHaveBeenCalled();
            expect(mockHandler.handle).toHaveBeenCalledTimes(1);
            resolve();
          },
        });
      });
    });

    it('should pass the user provider id and email to beginStepUp', async () => {
      stepUpService.beginStepUp.mockReturnValue(of('cancelled'));

      const mockRequest = makeAdminRequest();
      const stepUpError = makeStepUpError(`${environment.apiUrl}/admin/settings`);

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => stepUpError)),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: () => expect(true).toBe(false),
          error: () => {
            // mockAuthService.userProfile = { provider: 'github', email: 'charlie@tmi.local' }.
            // The email is the login_hint that keeps step-up on the same account (#883).
            expect(stepUpService.beginStepUp).toHaveBeenCalledWith('github', 'charlie@tmi.local');
            resolve();
          },
        });
      });
    });

    it('should retry the original request with IS_STEPUP_RETRY=true on weak_complete', async () => {
      stepUpService.beginStepUp.mockReturnValue(of('weak_complete'));

      const mockRequest = makeAdminRequest();
      const stepUpError = makeStepUpError(`${environment.apiUrl}/admin/settings`);

      const mockHandler = partialMock<HttpHandler>({
        handle: vi
          .fn()
          .mockReturnValueOnce(throwError(() => stepUpError))
          .mockReturnValueOnce(of({ data: 'settings updated' })),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: response => {
            expect(response).toEqual({ data: 'settings updated' });
            expect(stepUpService.beginStepUp).toHaveBeenCalledTimes(1);
            expect(authService.forceRefreshToken).not.toHaveBeenCalled();
            // handler called twice: original + retry
            expect(mockHandler.handle).toHaveBeenCalledTimes(2);
            // retry clone carries IS_STEPUP_RETRY=true
            const retryCloneArgs = vi.mocked(mockRequest.clone as ReturnType<typeof vi.fn>).mock
              .calls[0][0];
            expect(retryCloneArgs.context).toBeDefined();
            expect(retryCloneArgs.context.get(IS_STEPUP_RETRY)).toBe(true);
            resolve();
          },
          error: () => expect(true).toBe(false),
        });
      });
    });

    it('signs out when the retry after a step-up gets a plain 401 (#1168)', () => {
      const url = `${environment.apiUrl}/admin/settings`;
      const fail = (error?: object) =>
        throwError(() => new HttpErrorResponse({ status: 401, url, error }));
      stepUpService.beginStepUp.mockReturnValue(of('weak_complete'));
      const handler = partialMock<HttpHandler>({
        handle: vi
          .fn()
          .mockReturnValueOnce(fail({ error: 'insufficient_user_authentication' }))
          .mockReturnValueOnce(fail()),
      });
      const onError = vi.fn();

      interceptor.intercept(new HttpRequest('GET', url), handler).subscribe({ error: onError });

      expect(onError.mock.calls[0][0]).toBeInstanceOf(LeavingForSignInError);
      expect(handler.handle).toHaveBeenCalledTimes(2);
      expect(authService.logout).toHaveBeenCalledTimes(1);
      expect(authService.forceRefreshToken).not.toHaveBeenCalled();
    });

    it('should not call beginStepUp again when IS_STEPUP_RETRY is already set', async () => {
      const retryContext = new HttpContext().set(IS_STEPUP_RETRY, true);
      const mockRequest = createMockRequest(
        `${environment.apiUrl}/admin/settings`,
        'PUT',
        true,
        retryContext,
      );
      const stepUpError = makeStepUpError(`${environment.apiUrl}/admin/settings`);

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => stepUpError)),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: () => expect(true).toBe(false),
          error: error => {
            expect(error).toBe(stepUpError);
            expect(stepUpService.beginStepUp).not.toHaveBeenCalled();
            expect(mockHandler.handle).toHaveBeenCalledTimes(1);
            resolve();
          },
        });
      });
    });

    it('should use the refresh path (not beginStepUp) for plain 401 without step-up challenge', async () => {
      vi.mocked(authService.forceRefreshToken).mockReturnValueOnce(of(mockAuthSession));

      const mockRequest = makeAdminRequest();
      const plainError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: `${environment.apiUrl}/admin/settings`,
      });

      const mockHandler = partialMock<HttpHandler>({
        handle: vi
          .fn()
          .mockReturnValueOnce(throwError(() => plainError))
          .mockReturnValueOnce(of({ data: 'ok' })),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: response => {
            expect(response).toEqual({ data: 'ok' });
            expect(stepUpService.beginStepUp).not.toHaveBeenCalled();
            expect(authService.forceRefreshToken).toHaveBeenCalledTimes(1);
            resolve();
          },
          error: () => expect(true).toBe(false),
        });
      });
    });

    it('tells callers that the page is leaving when redirecting, and does not retry (#1175)', async () => {
      stepUpService.beginStepUp.mockReturnValue(of('redirecting'));

      const mockRequest = makeAdminRequest();
      const stepUpError = makeStepUpError(`${environment.apiUrl}/admin/settings`);

      const mockHandler = partialMock<HttpHandler>({
        handle: vi.fn().mockReturnValue(throwError(() => stepUpError)),
      });

      await new Promise<void>(resolve => {
        interceptor.intercept(mockRequest, mockHandler).subscribe({
          next: () => expect(true).toBe(false),
          error: error => {
            expect(error).toBeInstanceOf(LeavingForSignInError);
            // IdentityLinkService recognizes the challenge, and returns to its own page
            expect(isStepUpChallenge(error)).toBe(true);
            expect(mockHandler.handle).toHaveBeenCalledTimes(1);
            resolve();
          },
        });
      });
    });
  });
});
