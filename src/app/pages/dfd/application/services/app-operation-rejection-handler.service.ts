/**
 * AppOperationRejectionHandler - Handles operation_rejected messages from server
 *
 * This service coordinates the complete rejection handling flow:
 * - Receives operation_rejected messages from WebSocket
 * - Clears history and reloads the diagram from the server (ADR 0009)
 * - Leaves the collaboration session after repeated rejections
 * - Tells the user that an edit was refused, once the diagram has reloaded
 */

import { Injectable, OnDestroy } from '@angular/core';
import { EMPTY, Subject, Subscription } from 'rxjs';
import { finalize, switchMap, take, takeUntil } from 'rxjs/operators';

import { LoggerService } from '../../../../core/services/logger.service';
import { DfdCollaborationService } from '../../../../core/services/dfd-collaboration.service';
import { AppHistoryService } from './app-history.service';
import { AppNotificationService } from './app-notification.service';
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

  // An edit was refused since the last reload
  private _editRefused = false;

  constructor(
    private logger: LoggerService,
    private historyService: AppHistoryService,
    private websocketAdapter: InfraDfdWebsocketAdapter,
    private resyncService: AppDiagramResyncService,
    private collaborationService: DfdCollaborationService,
    private notificationService: AppNotificationService,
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

    // Subscribed before _leaveSessionAfterReload, so that _leavingSession is still set
    this._subscription.add(
      this.resyncService.resyncCompleted$
        .pipe(takeUntil(this._destroy$))
        .subscribe(result => this._reportRefusedEdit(result.success)),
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
    if (event.reason !== 'no_state_change') {
      this._recentRejections.push(Date.now());
      this._editRefused = true;
    }
    this._cleanupOldRejections();

    this.historyService.clear();
    this.resyncService.triggerResync();

    if (!this._leavingSession && this._recentRejections.length > this.MAX_REJECTIONS_PER_MINUTE) {
      this._leaveSessionAfterReload();
    }
  }

  /** After a failed reload the edit is still on the canvas; leaving has a message of its own. */
  private _reportRefusedEdit(reloaded: boolean): void {
    if (!reloaded) return;
    if (this._editRefused && !this._leavingSession) {
      this.notificationService.showEditRefused().subscribe();
    }
    this._editRefused = false;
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
}
