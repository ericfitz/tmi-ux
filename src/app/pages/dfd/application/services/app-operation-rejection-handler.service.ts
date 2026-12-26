/**
 * AppOperationRejectionHandler - Handles operation_rejected messages from server
 *
 * This service coordinates the complete rejection handling flow:
 * - Receives operation_rejected messages from WebSocket
 * - Clears history and reloads the diagram from the server (ADR 0009)
 * - Leaves the collaboration session after repeated rejections
 * - Logs batched rejection notifications
 */

import { Injectable, OnDestroy } from '@angular/core';
import { EMPTY, Subject, Subscription } from 'rxjs';
import { finalize, switchMap, take, takeUntil } from 'rxjs/operators';

import { LoggerService } from '../../../../core/services/logger.service';
import { DfdCollaborationService } from '../../../../core/services/dfd-collaboration.service';
import { AppHistoryService } from './app-history.service';
import { AppDiagramResyncService } from './app-diagram-resync.service';
import { InfraDfdWebsocketAdapter } from '../../infrastructure/adapters/infra-dfd-websocket.adapter';

interface RejectionEvent {
  operation_id: string;
  sequence_number?: number;
  update_vector: number; // Current server update_vector when rejection occurred
  reason: string;
  message: string;
  details?: string;
  affected_cells?: string[];
  requires_resync: boolean;
  timestamp: string;
}

/** Lookup map for rejection reason to notification severity */
const REJECTION_SEVERITY_MAP: Record<string, 'info' | 'warning' | 'error'> = {
  no_state_change: 'info',
  conflict_detected: 'warning',
  validation_failed: 'error',
  permission_denied: 'error',
};

/** Lookup map for rejection reason to notification title */
const REJECTION_TITLE_MAP: Record<string, string> = {
  conflict_detected: 'Operation Conflict',
  validation_failed: 'Invalid Operation',
  permission_denied: 'Permission Denied',
  no_state_change: 'No Changes',
  diagram_not_found: 'Diagram Not Found',
  invalid_operation_type: 'Invalid Operation Type',
  empty_operation: 'Empty Operation',
};

@Injectable()
export class AppOperationRejectionHandler implements OnDestroy {
  private readonly _destroy$ = new Subject<void>();
  private _subscription = new Subscription();

  // Times (ms) of the rejections within the window
  private _recentRejections: number[] = [];
  private _leavingSession = false;
  private readonly MAX_REJECTIONS_PER_MINUTE = 3;
  private readonly REJECTION_WINDOW_MS = 60000; // 1 minute

  private _initialized = false;

  // Batch rejection notifications
  private _pendingNotifications: RejectionEvent[] = [];
  private _notificationTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly NOTIFICATION_BATCH_DELAY_MS = 2000; // 2 seconds

  constructor(
    private logger: LoggerService,
    private historyService: AppHistoryService,
    private websocketAdapter: InfraDfdWebsocketAdapter,
    private resyncService: AppDiagramResyncService,
    private collaborationService: DfdCollaborationService,
  ) {
    // this.logger.debugComponent('AppOperationRejectionHandler', 'AppOperationRejectionHandler constructed');
  }

  /**
   * Initialize the rejection handler
   */
  initialize(): void {
    if (this._initialized) {
      this.logger.warn('AppOperationRejectionHandler already initialized');
      return;
    }

    // Subscribe to operation_rejected messages
    this._subscription.add(
      this.websocketAdapter.operationRejected$.pipe(takeUntil(this._destroy$)).subscribe({
        next: event => this._handleOperationRejected(event),
        error: error => {
          this.logger.error('Error in operation rejected subscription', { error });
        },
      }),
    );

    this._initialized = true;
    // this.logger.info('AppOperationRejectionHandler initialized');
  }

  /**
   * Cleanup
   */
  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
    this._subscription.unsubscribe();

    if (this._notificationTimer) {
      clearTimeout(this._notificationTimer);
    }

    this.logger.debugComponent('AppOperationRejectionHandler', 'destroyed');
  }

  /**
   * Handle operation_rejected message from server
   */
  private _handleOperationRejected(event: RejectionEvent): void {
    this.logger.warn('Operation rejected by server', {
      operation_id: event.operation_id,
      update_vector: event.update_vector,
      reason: event.reason,
      requires_resync: event.requires_resync,
    });

    // An operation that changed nothing is not a sign that this client is out of step
    if (event.reason !== 'no_state_change') this._recentRejections.push(Date.now());
    this._cleanupOldRejections();

    // Add to pending notifications (will be batched)
    this._addPendingNotification(event);

    this.historyService.clear();
    this.resyncService.triggerResync();

    if (!this._leavingSession && this._recentRejections.length > this.MAX_REJECTIONS_PER_MINUTE) {
      this._leaveSessionAfterReload();
    }
  }

  /**
   * Add rejection to pending notifications for batching
   */
  private _addPendingNotification(event: RejectionEvent): void {
    this._pendingNotifications.push(event);

    // Clear existing timer
    if (this._notificationTimer) {
      clearTimeout(this._notificationTimer);
    }

    // Set new timer to show batched notifications
    this._notificationTimer = setTimeout(() => {
      this._showBatchedNotifications();
    }, this.NOTIFICATION_BATCH_DELAY_MS);
  }

  /**
   * Show batched rejection notifications
   */
  private _showBatchedNotifications(): void {
    if (this._pendingNotifications.length === 0) {
      return;
    }

    const count = this._pendingNotifications.length;
    const firstEvent = this._pendingNotifications[0];

    this.logger.info('Showing batched rejection notifications', { count });

    const notification = this._buildNotification(count, firstEvent);

    this.logger.warn('Rejection notification', notification);

    // Clear pending notifications
    this._pendingNotifications = [];
    this._notificationTimer = null;

    // TODO: Integrate with actual notification service when available
  }

  /**
   * Build notification object from rejection events
   */
  private _buildNotification(
    count: number,
    firstEvent: RejectionEvent,
  ): { title: string; message: string; severity: string } {
    const severity = this._getSeverity(firstEvent.reason);
    const baseTitle = this._getTitle(firstEvent.reason);

    const title = count === 1 ? baseTitle : `${count} Operations Rejected: ${baseTitle}`;

    const message =
      count === 1
        ? `${firstEvent.message}\n\nReloading the diagram from the server.`
        : `Multiple operations were rejected.\n\nReloading the diagram from the server.`;

    return {
      title,
      message,
      severity,
    };
  }

  /**
   * Leave the collaboration session once the pending reload has finished. A host cannot leave
   * without ending the session for everyone; that is accepted here (ADR 0009).
   *
   * The reload comes first: after leaving, saves send the whole canvas over REST, which would
   * persist the rejected edit. If the reload fails, the user stays in the session.
   */
  private _leaveSessionAfterReload(): void {
    this._leavingSession = true;
    this.logger.error('Too many rejected operations - leaving the collaboration session', {
      rejectionCount: this._recentRejections.length,
    });

    this.resyncService.resyncCompleted$
      .pipe(
        take(1),
        takeUntil(this._destroy$),
        switchMap(result =>
          result.success ? this.collaborationService.leaveSession(true) : EMPTY,
        ),
        finalize(() => {
          this._leavingSession = false;
          this._recentRejections = [];
        }),
      )
      .subscribe({
        next: () => this.logger.info('Left the collaboration session after rejected operations'),
        error: error => this.logger.error('Failed to leave the collaboration session', { error }),
      });
  }

  /**
   * Clean up old rejections outside the time window
   */
  private _cleanupOldRejections(): void {
    const cutoff = Date.now() - this.REJECTION_WINDOW_MS;
    this._recentRejections = this._recentRejections.filter(time => time > cutoff);
  }

  /**
   * Get notification severity based on rejection reason
   */
  private _getSeverity(reason: string): 'info' | 'warning' | 'error' {
    return REJECTION_SEVERITY_MAP[reason] ?? 'warning';
  }

  /**
   * Get notification title based on rejection reason
   */
  private _getTitle(reason: string): string {
    return REJECTION_TITLE_MAP[reason] ?? 'Operation Rejected';
  }
}
