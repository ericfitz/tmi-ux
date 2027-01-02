/**
 * AppPersistenceCoordinator - Simplified storage management for DFD diagrams
 *
 * Responsibilities:
 * - Always load diagrams from REST API
 * - Save via WebSocket (collaboration) or REST (solo editing)
 */

import { Injectable } from '@angular/core';
import { Observable, Subject, throwError } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';

import { LoggerService } from '../../../../core/services/logger.service';
import type { IfMatch } from '../../../../core/services/api.service';
import { InfraRestPersistenceStrategy } from '../../infrastructure/strategies/infra-rest-persistence.strategy';
import { WebSocketPersistenceStrategy } from '../../infrastructure/strategies/infra-websocket-persistence.strategy';

export interface SaveOperation {
  readonly diagramId: string;
  readonly threatModelId: string;
  readonly data: any;
  readonly imageData?: { svg?: string; update_vector?: number };
  readonly metadata?: Record<string, any>;
  /** Version the diagram data is based on; no version check when absent */
  readonly ifMatch?: IfMatch | null;
}

export interface SaveResult {
  readonly success: boolean;
  readonly operationId: string;
  readonly diagramId: string;
  readonly timestamp: number;
  readonly error?: string;
  /** HTTP status of a failed REST save: 0 for a network failure, absent for a timeout */
  readonly errorStatus?: number;
  /** The `error` code from a failed REST save's response body */
  readonly errorCode?: string;
  /** Whether the user already knows of the failure, see isAlreadyReported */
  readonly alreadyReported?: boolean;
  /** Version of the diagram after a successful save */
  readonly version?: number;
  readonly metadata?: Record<string, any>;
}

export interface LoadOperation {
  readonly diagramId: string;
  readonly threatModelId: string;
}

export interface LoadResult {
  readonly success: boolean;
  readonly diagramId: string;
  readonly data?: any;
  readonly source: 'api';
  readonly timestamp: number;
  readonly error?: string;
}

export interface SaveStatusEvent {
  readonly diagramId: string;
  readonly status: 'saving' | 'saved' | 'error';
  readonly timestamp: number;
  readonly error?: string;
}

@Injectable()
export class AppPersistenceCoordinator {
  private readonly _saveStatus$ = new Subject<SaveStatusEvent>();
  private readonly _loadStatus$ = new Subject<SaveStatusEvent>();

  // Statistics tracking
  private _stats = {
    totalSaves: 0,
    successfulSaves: 0,
    failedSaves: 0,
    totalLoads: 0,
    successfulLoads: 0,
    failedLoads: 0,
  };

  constructor(
    private readonly logger: LoggerService,
    private readonly restStrategy: InfraRestPersistenceStrategy,
    private readonly webSocketStrategy: WebSocketPersistenceStrategy,
  ) {
    this.logger.debugComponent(
      'AppPersistenceCoordinator',
      'AppPersistenceCoordinator initialized (simplified)',
    );
  }

  /**
   * Save diagram data
   * Uses WebSocket if in collaboration mode, otherwise REST API
   */
  save(operation: SaveOperation, useWebSocket: boolean): Observable<SaveResult> {
    this.logger.debugComponent('AppPersistenceCoordinator', 'Starting save operation', {
      diagramId: operation.diagramId,
      useWebSocket,
    });

    this._stats.totalSaves++;

    // Emit saving status
    this._saveStatus$.next({
      diagramId: operation.diagramId,
      status: 'saving',
      timestamp: Date.now(),
    });

    const strategy = useWebSocket ? this.webSocketStrategy : this.restStrategy;
    const strategyName = useWebSocket ? 'WebSocket' : 'REST';

    return strategy.save(operation).pipe(
      tap(result => {
        if (result.success) {
          this._stats.successfulSaves++;
          this.logger.debugComponent(
            'AppPersistenceCoordinator',
            `${strategyName} save completed successfully`,
            {
              diagramId: operation.diagramId,
            },
          );

          this._saveStatus$.next({
            diagramId: operation.diagramId,
            status: 'saved',
            timestamp: Date.now(),
          });
        } else {
          this._stats.failedSaves++;
          this.logger.error(`${strategyName} save failed`, {
            diagramId: operation.diagramId,
            error: result.error,
          });

          this._saveStatus$.next({
            diagramId: operation.diagramId,
            status: 'error',
            timestamp: Date.now(),
            error: result.error,
          });
        }
      }),
      catchError(error => {
        this._stats.failedSaves++;
        const errorMessage = error.message || 'Save operation failed';

        this.logger.error(`${strategyName} save failed`, {
          error,
          diagramId: operation.diagramId,
        });

        this._saveStatus$.next({
          diagramId: operation.diagramId,
          status: 'error',
          timestamp: Date.now(),
          error: errorMessage,
        });

        return throwError(() => error);
      }),
    );
  }

  /**
   * Load diagram data
   * Always loads from REST API (never from cache)
   */
  load(operation: LoadOperation): Observable<LoadResult> {
    this.logger.debugComponent('AppPersistenceCoordinator', 'Loading diagram from REST API', {
      diagramId: operation.diagramId,
      threatModelId: operation.threatModelId,
    });

    this._stats.totalLoads++;

    // Always load from REST API first (per requirements)
    return this.restStrategy.load(operation).pipe(
      tap(result => {
        if (result.success) {
          this._stats.successfulLoads++;
          this.logger.debugComponent(
            'AppPersistenceCoordinator',
            'REST load completed successfully',
            {
              diagramId: operation.diagramId,
            },
          );
        } else {
          this._stats.failedLoads++;
        }
      }),
      catchError(error => {
        this._stats.failedLoads++;
        this.logger.error('REST load failed', {
          error,
          diagramId: operation.diagramId,
        });

        return throwError(() => error);
      }),
    );
  }

  /**
   * Status observables
   */
  get saveStatus$(): Observable<SaveStatusEvent> {
    return this._saveStatus$.asObservable();
  }

  get loadStatus$(): Observable<SaveStatusEvent> {
    return this._loadStatus$.asObservable();
  }

  /**
   * Get statistics
   */
  getStats(): any {
    return { ...this._stats };
  }

  resetStats(): void {
    this._stats = {
      totalSaves: 0,
      successfulSaves: 0,
      failedSaves: 0,
      totalLoads: 0,
      successfulLoads: 0,
      failedLoads: 0,
    };
    this.logger.debugComponent('AppPersistenceCoordinator', 'Persistence statistics reset');
  }

  /**
   * Cleanup
   */
  dispose(): void {
    this._saveStatus$.complete();
    this._loadStatus$.complete();
    this.logger.debugComponent('AppPersistenceCoordinator', 'AppPersistenceCoordinator disposed');
  }
}
