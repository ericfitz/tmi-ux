/**
 * @vitest-environment jsdom
 *
 * Unit tests for AppOperationRejectionHandler service
 * Run: pnpm test -- src/app/pages/dfd/application/services/app-operation-rejection-handler.service.spec.ts
 *
 * Tests should never be disabled or skipped - if there's an issue, troubleshoot to root cause
 */

import '@angular/compiler';
import { vi, expect, beforeEach, afterEach, describe, it } from 'vitest';
import { Subject, of, throwError } from 'rxjs';

import { AppOperationRejectionHandler } from './app-operation-rejection-handler.service';
import { LoggerService } from '../../../../core/services/logger.service';
import { DfdCollaborationService } from '../../../../core/services/dfd-collaboration.service';
import { AppHistoryService } from './app-history.service';
import { AppNotificationService } from './app-notification.service';
import { AppDiagramResyncService } from './app-diagram-resync.service';
import { InfraDfdWebsocketAdapter } from '../../infrastructure/adapters/infra-dfd-websocket.adapter';

describe('AppOperationRejectionHandler', () => {
  let service: AppOperationRejectionHandler;
  let mockLogger: {
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
    debugComponent: ReturnType<typeof vi.fn>;
  };
  let mockHistoryService: {
    clear: ReturnType<typeof vi.fn>;
  };
  let mockWebsocketAdapter: {
    operationRejected$: Subject<any>;
  };
  let mockResyncService: {
    triggerResync: ReturnType<typeof vi.fn>;
    resyncCompleted$: Subject<any>;
  };
  let mockCollaborationService: {
    leaveSession: ReturnType<typeof vi.fn>;
  };
  let mockNotificationService: {
    showEditRefused: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    mockLogger = {
      warn: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      debugComponent: vi.fn(),
    };

    mockHistoryService = {
      clear: vi.fn(),
    };

    mockWebsocketAdapter = {
      operationRejected$: new Subject(),
    };

    mockResyncService = {
      triggerResync: vi.fn(),
      resyncCompleted$: new Subject(),
    };

    mockCollaborationService = {
      leaveSession: vi.fn(() => of(true)),
    };

    mockNotificationService = {
      showEditRefused: vi.fn(() => of(undefined)),
    };

    service = new AppOperationRejectionHandler(
      mockLogger as unknown as LoggerService,
      mockHistoryService as unknown as AppHistoryService,
      mockWebsocketAdapter as unknown as InfraDfdWebsocketAdapter,
      mockResyncService as unknown as AppDiagramResyncService,
      mockCollaborationService as unknown as DfdCollaborationService,
      mockNotificationService as unknown as AppNotificationService,
    );
  });

  afterEach(() => {
    service.ngOnDestroy();
    vi.useRealTimers();
  });

  describe('Initialization', () => {
    it('should initialize subscriptions', () => {
      service.initialize();

      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('should warn if already initialized', () => {
      service.initialize();
      service.initialize();

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'AppOperationRejectionHandler already initialized',
      );
    });
  });

  describe('Cleanup', () => {
    it('should cleanup on destroy', () => {
      service.initialize();
      service.ngOnDestroy();

      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'AppOperationRejectionHandler',
        'destroyed',
      );
    });
  });

  describe('Operation Rejection Handling', () => {
    beforeEach(() => {
      service.initialize();
    });

    it('should clear history and trigger one resync', () => {
      mockWebsocketAdapter.operationRejected$.next({
        operation_id: 'op-1',
        reason: 'conflict_detected',
        message: 'Operation conflict',
        requires_resync: false,
        timestamp: new Date().toISOString(),
      });

      expect(mockLogger.warn).toHaveBeenCalledWith('Operation rejected by server', {
        operation_id: 'op-1',
        reason: 'conflict_detected',
        requires_resync: false,
      });
      expect(mockHistoryService.clear).toHaveBeenCalledTimes(1);
      expect(mockResyncService.triggerResync).toHaveBeenCalledTimes(1);
    });
  });

  describe('Message to the user', () => {
    beforeEach(() => {
      service.initialize();
    });

    function reject(reason: string): void {
      mockWebsocketAdapter.operationRejected$.next({ operation_id: 'op', reason });
    }

    it('should say once, after the reload, that edits were refused', () => {
      reject('conflict_detected');
      reject('validation_failed');
      expect(mockNotificationService.showEditRefused).not.toHaveBeenCalled();

      mockResyncService.resyncCompleted$.next({ success: true });
      mockResyncService.resyncCompleted$.next({ success: true });

      expect(mockNotificationService.showEditRefused).toHaveBeenCalledTimes(1);
    });

    it('should say it after a later reload when the first one failed', () => {
      reject('conflict_detected');
      mockResyncService.resyncCompleted$.next({ success: false });
      expect(mockNotificationService.showEditRefused).not.toHaveBeenCalled();

      mockResyncService.resyncCompleted$.next({ success: true });
      expect(mockNotificationService.showEditRefused).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the operation changed nothing', ['no_state_change'], true],
      ['the user leaves the session', Array(4).fill('conflict_detected') as string[], true],
    ])('should say nothing when %s', (_name, reasons, success) => {
      reasons.forEach(reject);
      mockResyncService.resyncCompleted$.next({ success });

      expect(mockNotificationService.showEditRefused).not.toHaveBeenCalled();
    });
  });

  describe('Rejection limit', () => {
    beforeEach(() => {
      service.initialize();
    });

    function reject(count: number): void {
      for (let i = 1; i <= count; i++) {
        mockWebsocketAdapter.operationRejected$.next({
          operation_id: `op-${i}`,
          reason: 'conflict_detected',
          message: `Operation conflict ${i}`,
          requires_resync: false,
          timestamp: new Date().toISOString(),
        });
      }
    }

    it('should stay in the session at the limit', () => {
      reject(3);
      mockResyncService.resyncCompleted$.next({ success: true });

      expect(mockCollaborationService.leaveSession).not.toHaveBeenCalled();
    });

    it('should not count operations that changed nothing', () => {
      for (let i = 0; i < 5; i++) {
        mockWebsocketAdapter.operationRejected$.next({
          operation_id: `op-${i}`,
          reason: 'no_state_change',
          message: 'No changes',
        });
      }
      mockResyncService.resyncCompleted$.next({ success: true });

      expect(mockCollaborationService.leaveSession).not.toHaveBeenCalled();
    });

    it('should reload for the rejection over the limit, then leave the session', () => {
      reject(4);

      expect(mockResyncService.triggerResync).toHaveBeenCalledTimes(4);
      expect(mockCollaborationService.leaveSession).not.toHaveBeenCalled();

      mockResyncService.resyncCompleted$.next({ success: true });

      expect(mockCollaborationService.leaveSession).toHaveBeenCalledExactlyOnceWith(true);
    });

    it('should stay in the session when the reload fails, then count again', () => {
      reject(4);
      mockResyncService.resyncCompleted$.next({ success: false });
      mockResyncService.resyncCompleted$.next({ success: true });
      expect(mockCollaborationService.leaveSession).not.toHaveBeenCalled();

      reject(4);
      mockResyncService.resyncCompleted$.next({ success: true });
      expect(mockCollaborationService.leaveSession).toHaveBeenCalledTimes(1);
    });

    it('should leave once when more rejections arrive before the reload finishes', () => {
      reject(10);
      mockResyncService.resyncCompleted$.next({ success: true });

      expect(mockCollaborationService.leaveSession).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['leaving succeeds', () => of(true)],
      ['leaving fails', () => throwError(() => new Error('End failed'))],
    ])('should start counting again after %s', (_name, leaveResult) => {
      mockCollaborationService.leaveSession.mockImplementation(leaveResult);
      reject(4);
      mockResyncService.resyncCompleted$.next({ success: true });

      reject(3);
      mockResyncService.resyncCompleted$.next({ success: true });
      expect(mockCollaborationService.leaveSession).toHaveBeenCalledTimes(1);

      reject(1);
      mockResyncService.resyncCompleted$.next({ success: true });
      expect(mockCollaborationService.leaveSession).toHaveBeenCalledTimes(2);
    });

    it('should not count rejections older than a minute', async () => {
      reject(3);
      await vi.advanceTimersByTimeAsync(61000);
      reject(3);
      mockResyncService.resyncCompleted$.next({ success: true });

      expect(mockCollaborationService.leaveSession).not.toHaveBeenCalled();
    });

    it('should not leave after the editor is destroyed', () => {
      reject(4);
      service.ngOnDestroy();
      mockResyncService.resyncCompleted$.next({ success: true });

      expect(mockCollaborationService.leaveSession).not.toHaveBeenCalled();
    });
  });

  describe('Error Subscription Handling', () => {
    it('should handle errors in operation rejected subscription', () => {
      service.initialize();

      mockWebsocketAdapter.operationRejected$.error(new Error('Test error'));

      expect(mockLogger.error).toHaveBeenCalledWith(
        'Error in operation rejected subscription',
        expect.objectContaining({
          error: expect.any(Error),
        }),
      );
    });
  });
});
