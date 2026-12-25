/**
 * HTTP Logging Interceptor Tests
 */

import '@angular/compiler';

import { HttpRequest, HttpResponse, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { throwError, of } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { LoggerService } from '../services/logger.service';
import { HttpLoggingInterceptor } from './http-logging.interceptor';

// Test fixture URL - arbitrary value for testing interceptor logging behavior
const TEST_API_URL = 'http://test.example.com/api/test';

describe('HttpLoggingInterceptor', () => {
  let interceptor: HttpLoggingInterceptor;
  let loggerService: any;
  let serverConnectionService: any;
  let httpHandler: any;

  beforeEach(() => {
    const loggerServiceMock = {
      debugComponent: vi.fn(),
      error: vi.fn(),
    };

    const serverConnectionServiceMock = {
      triggerReactiveHealthCheck: vi.fn(),
    };

    // Create interceptor directly without TestBed for simpler testing
    loggerService = loggerServiceMock;
    serverConnectionService = serverConnectionServiceMock;
    interceptor = new HttpLoggingInterceptor(loggerService, serverConnectionService);

    httpHandler = {
      handle: vi.fn(),
    };
  });

  it('should be created', () => {
    expect(interceptor).toBeTruthy();
  });

  describe('Request Logging', () => {
    it('should log API requests with component debug logging', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockResponse = new HttpResponse({ status: 200, body: { success: true } });

      httpHandler.handle.mockReturnValue(of(mockResponse));

      interceptor.intercept(mockRequest, httpHandler).subscribe();

      expect(loggerService.debugComponent).toHaveBeenCalledWith(
        'api',
        `GET request to ${TEST_API_URL}:`,
        expect.objectContaining({
          url: TEST_API_URL,
          headers: expect.any(Object),
        }),
      );
    });

    it('should log API responses with component debug logging', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockResponse = new HttpResponse({
        status: 200,
        body: { success: true },
        statusText: 'OK',
      });

      httpHandler.handle.mockReturnValue(of(mockResponse));

      interceptor.intercept(mockRequest, httpHandler).subscribe();

      expect(loggerService.debugComponent).toHaveBeenCalledWith(
        'api',
        `GET response from ${TEST_API_URL}:`,
        expect.objectContaining({
          status: 200,
          statusText: 'OK',
        }),
      );
    });
  });

  describe('Error Categorization', () => {
    it('should categorize 401 errors as "Auth error"', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockError = new HttpErrorResponse({
        status: 401,
        statusText: 'Unauthorized',
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({
        error: () => {
          expect(loggerService.error).toHaveBeenCalledWith(
            `Auth error: 401 Unauthorized for GET ${TEST_API_URL}`,
            mockError,
          );
        },
      });
    });

    it('should categorize 403 errors as "Auth error"', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockError = new HttpErrorResponse({
        status: 403,
        statusText: 'Forbidden',
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({
        error: () => {
          expect(loggerService.error).toHaveBeenCalledWith(
            `Auth error: 403 Forbidden for GET ${TEST_API_URL}`,
            mockError,
          );
        },
      });
    });

    it('should categorize 400 errors as "Validation error"', () => {
      const mockRequest = new HttpRequest('POST', TEST_API_URL, {});
      const mockError = new HttpErrorResponse({
        status: 400,
        statusText: 'Bad Request',
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({
        error: () => {
          expect(loggerService.error).toHaveBeenCalledWith(
            `Validation error: 400 Bad Request for POST ${TEST_API_URL}`,
            mockError,
          );
        },
      });
    });

    it('should categorize 422 errors as "Validation error"', () => {
      const mockRequest = new HttpRequest('POST', TEST_API_URL, {});
      const mockError = new HttpErrorResponse({
        status: 422,
        statusText: 'Unprocessable Entity',
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({
        error: () => {
          expect(loggerService.error).toHaveBeenCalledWith(
            `Validation error: 422 Unprocessable Entity for POST ${TEST_API_URL}`,
            mockError,
          );
        },
      });
    });

    it('should categorize 404 errors as "Not found error"', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockError = new HttpErrorResponse({
        status: 404,
        statusText: 'Not Found',
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({
        error: () => {
          expect(loggerService.error).toHaveBeenCalledWith(
            `Not found error: 404 Not Found for GET ${TEST_API_URL}`,
            mockError,
          );
        },
      });
    });

    it('should categorize 500+ errors as "Server error"', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockError = new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error',
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({
        error: () => {
          expect(loggerService.error).toHaveBeenCalledWith(
            `Server error: 500 Internal Server Error for GET ${TEST_API_URL}`,
            mockError,
          );
        },
      });
    });

    it('should categorize other errors as "API error"', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockError = new HttpErrorResponse({
        status: 418,
        statusText: "I'm a teapot",
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({
        error: () => {
          expect(loggerService.error).toHaveBeenCalledWith(
            `API error: 418 I'm a teapot for GET ${TEST_API_URL}`,
            mockError,
          );
        },
      });
    });
  });

  describe('Reactive Health Check', () => {
    it('should trigger reactive health check on 500 error', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockError = new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error',
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({ error: () => {} });

      expect(serverConnectionService.triggerReactiveHealthCheck).toHaveBeenCalled();
    });

    it('should trigger reactive health check on network error (status 0)', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockError = new HttpErrorResponse({
        status: 0,
        statusText: 'Unknown Error',
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({ error: () => {} });

      expect(serverConnectionService.triggerReactiveHealthCheck).toHaveBeenCalled();
    });

    it('should not trigger reactive health check on 4xx errors', () => {
      const mockRequest = new HttpRequest('GET', TEST_API_URL);
      const mockError = new HttpErrorResponse({
        status: 400,
        statusText: 'Bad Request',
        url: TEST_API_URL,
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({ error: () => {} });

      expect(serverConnectionService.triggerReactiveHealthCheck).not.toHaveBeenCalled();
    });

    it('should not trigger reactive health check for health check requests', () => {
      const mockRequest = new HttpRequest('GET', 'http://localhost:8080/');
      const mockError = new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error',
        url: 'http://localhost:8080/',
      });

      httpHandler.handle.mockReturnValue(throwError(() => mockError));

      interceptor.intercept(mockRequest, httpHandler).subscribe({ error: () => {} });

      expect(serverConnectionService.triggerReactiveHealthCheck).not.toHaveBeenCalled();
    });
  });

  describe('Secret Redaction', () => {
    it('should redact sensitive information from headers', () => {
      const headers = new HttpHeaders({
        Authorization: 'Bearer abc123def456ghi789jkl012',
        'X-API-Key': 'secret123',
        'Content-Type': 'application/json',
      });
      const mockRequest = new HttpRequest('GET', TEST_API_URL, null, {
        headers,
      });
      const mockResponse = new HttpResponse({ status: 200 });

      httpHandler.handle.mockReturnValue(of(mockResponse));

      interceptor.intercept(mockRequest, httpHandler).subscribe();

      expect(loggerService.debugComponent).toHaveBeenCalledWith(
        'api',
        `GET request to ${TEST_API_URL}:`,
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer abc1************l012',
            'Content-Type': 'application/json',
          }),
        }),
      );
    });
  });

  describe('OAuth secrets in the exported log', () => {
    const CODE = 'fake-authorization-code-0123456789';
    const VERIFIER = 'fake-pkce-code-verifier-abcdefghij';
    const TOKEN_URL = 'http://test.example.com/oauth2/token?idp=google';

    it('keeps no part of the code or verifier, and keeps API error codes', () => {
      const logger = new LoggerService();
      const real = new HttpLoggingInterceptor(logger, serverConnectionService);
      const body = { grant_type: 'authorization_code', code: CODE, code_verifier: VERIFIER };
      const failure = new HttpErrorResponse({
        status: 400,
        url: TOKEN_URL,
        error: { error: 'invalid_grant', details: { code: 'ordinary_error_code' } },
      });
      httpHandler.handle.mockReturnValue(throwError(() => failure));

      real.intercept(new HttpRequest('POST', TOKEN_URL, body), httpHandler).subscribe({
        error: () => undefined,
      });
      // Other shapes the same values could arrive in
      logger.info('API error', { code: 'plain_api_code' });
      logger.info('nested', { context: [{ request: body }] });
      logger.info('serialized', JSON.stringify(body));
      logger.info('urlencoded', new URLSearchParams(body).toString());
      logger.info('objects', new URLSearchParams(body), new Error(JSON.stringify(body)));
      logger.error(`Failed at /oauth2/callback?code=${CODE}&state=s`, {
        url: `http://app.example.com/oauth2/callback?code=${CODE}&state=s`,
      });

      const jsonl = logger.exportAsJsonl();
      for (const secret of [CODE, VERIFIER]) {
        expect(jsonl).not.toContain(secret.slice(0, 9));
        expect(jsonl).not.toContain(secret.slice(-8));
      }
      expect(jsonl).toContain('ordinary_error_code');
      expect(jsonl).toContain('plain_api_code');
      expect(jsonl).toContain('authorization_code');
    });
  });
});
