/**
 * WebSocket persistence strategy
 * Handles save/load operations via real-time WebSocket connections
 */

import { Injectable, OnDestroy } from '@angular/core';
import { Observable, of, throwError, Subject, merge, buffer, debounceTime } from 'rxjs';
import { filter, takeUntil } from 'rxjs/operators';

import { LoggerService } from '../../../../core/services/logger.service';
import { DfdCollaborationService } from '../../../../core/services/dfd-collaboration.service';
import { WebSocketAdapter } from '../../../../core/services/websocket.adapter';
import { InfraWebsocketCollaborationAdapter } from '../adapters/infra-websocket-collaboration.adapter';
import { Cell, CellOperation } from '../../../../core/types/websocket-message.types';
import {
  SaveOperation,
  SaveResult,
  LoadOperation,
  LoadResult,
} from '../../application/services/app-persistence-coordinator.service';
import { AppHistoryService } from '../../application/services/app-history.service';
import { HistoryOperationEvent } from '../../types/history.types';
import { normalizeCells } from '../../utils/cell-normalization.util';
import { projectCellToSaveShape } from '../../utils/cell-extraction.util';
import { sanitizeCellsForApi } from '../../utils/cell-property-filter.util';

@Injectable()
export class WebSocketPersistenceStrategy implements OnDestroy {
  readonly type = 'websocket' as const;

  private readonly destroy$ = new Subject<void>();
  private readonly batchTrigger$ = new Subject<void>();

  constructor(
    private readonly logger: LoggerService,
    private readonly webSocketAdapter: WebSocketAdapter,
    private readonly collaborationAdapter: InfraWebsocketCollaborationAdapter,
    private readonly historyService: AppHistoryService,
    private readonly collaborationService: DfdCollaborationService,
  ) {
    this.logger.debugComponent(
      'WebSocketPersistenceStrategy',
      'WebSocketPersistenceStrategy initialized',
    );

    // Subscribe to history operations and broadcast them
    this._initializeHistoryBroadcasting();
  }

  save(operation: SaveOperation): Observable<SaveResult> {
    const isUndo = operation.metadata?.['isUndo'] === true;
    const isRedo = operation.metadata?.['isRedo'] === true;

    this.logger.debugComponent('WebSocketPersistenceStrategy', 'WebSocket save operation started', {
      diagramId: operation.diagramId,
      isUndo,
      isRedo,
    });

    if (!this.webSocketAdapter.isConnected) {
      const error = 'WebSocket not connected';
      this.logger.warn(error, { diagramId: operation.diagramId });
      return throwError(() => new Error(error));
    }

    // For undo/redo in collaboration mode, these operations should be routed through
    // the collaboration adapter's requestUndo()/requestRedo() methods instead of this strategy
    if (isUndo || isRedo) {
      const error =
        'Undo/redo operations should use collaboration adapter, not persistence strategy';
      this.logger.error(error, {
        diagramId: operation.diagramId,
        isUndo,
        isRedo,
      });
      return throwError(() => new Error(error));
    }

    // For regular changes in collaboration mode, we use history-driven broadcasting
    // (via _initializeHistoryBroadcasting) which sends incremental changes only.
    // The save() method should NOT broadcast the entire diagram state, as that would
    // duplicate operations and send unchanged cells. Just return success to satisfy
    // the autosave mechanism - the actual broadcasting happens via historyOperation$.
    this.logger.debugComponent(
      'WebSocketPersistenceStrategy',
      'WebSocket save - using history-driven broadcasting (save() is no-op for regular changes)',
      {
        diagramId: operation.diagramId,
      },
    );

    return of({
      success: true,
      operationId: `ws-save-${Date.now()}`,
      diagramId: operation.diagramId,
      timestamp: Date.now(),
      metadata: {
        note: 'Changes broadcast via history-driven broadcasting',
        sentViaWebSocket: true,
      },
    });
  }

  load(operation: LoadOperation): Observable<LoadResult> {
    this.logger.debugComponent('WebSocketPersistenceStrategy', 'WebSocket load operation started', {
      diagramId: operation.diagramId,
    });

    if (!this.webSocketAdapter.isConnected) {
      const error = 'WebSocket not connected';
      this.logger.warn(error, { diagramId: operation.diagramId });
      return throwError(() => new Error(error));
    }

    // WebSocket doesn't support load - always use REST API for loading
    const errorMessage = 'WebSocket strategy does not support load operation - use REST';
    this.logger.warn(errorMessage, { diagramId: operation.diagramId });
    return throwError(() => new Error(errorMessage));
  }

  // Connection status methods
  getConnectionStatus(): boolean {
    return this.webSocketAdapter.isConnected;
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    this.batchTrigger$.complete();
  }

  /**
   * Initialize history-driven broadcasting
   * Listens to history operation events and broadcasts them to collaborators
   */
  private _initializeHistoryBroadcasting(): void {
    // Buffer 'add' operations for batching (these contain all cell changes: adds, updates, deletes)
    const addOperations$ = this.historyService.historyOperation$.pipe(
      filter(event => event.operationType === 'add' && event.success),
      takeUntil(this.destroy$),
    );

    // Batch buffer: collect operations until batchTrigger$ emits or 50ms passes
    const batchedOperations$ = addOperations$.pipe(
      buffer(merge(this.batchTrigger$, addOperations$.pipe(debounceTime(50)))),
      filter(events => events.length > 0),
    );

    // Subscribe to batched operations
    batchedOperations$.subscribe(events => {
      this._broadcastCellOperations(events);
    });

    // Send the last edit before the connection closes
    this.collaborationService.leavingSession$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.historyService.flushPending();
      this.batchTrigger$.next();
    });

    // Note: Undo/redo operations are NOT broadcast from history events
    // In collaboration mode, undo/redo buttons send WebSocket messages directly
    // The server responds with diagram_operation messages that are applied normally

    this.logger.debugComponent(
      'WebSocketPersistenceStrategy',
      'History-driven broadcasting initialized (add/update/remove operations)',
    );
  }

  /**
   * Reduce the operations of a batch to one per cell, carrying its last state.
   * The server applies only the first operation for a cell in a message, so a
   * drag recorded as several edits would otherwise lose its final state.
   */
  private _mergeByCell(operations: CellOperation[]): CellOperation[] {
    const merged = new Map<string, CellOperation>();
    for (const next of operations) {
      const first = merged.get(next.id)?.operation;
      if (first === 'add' && next.operation === 'remove') {
        merged.delete(next.id);
      } else if (first === 'add') {
        merged.set(next.id, { ...next, operation: 'add' });
      } else if (first === 'remove' && next.operation === 'add') {
        merged.set(next.id, { ...next, operation: 'update' });
      } else {
        merged.set(next.id, next);
      }
    }
    return [...merged.values()];
  }

  /**
   * Broadcast batched cell operations as diagram_operation
   * Computes add/update/remove operations by diffing cells vs previousCells
   * Normalizes cells before comparison to filter out visual effects and other transient properties
   */
  private _broadcastCellOperations(events: HistoryOperationEvent[]): void {
    if (!this.webSocketAdapter.isConnected) {
      this.logger.debugComponent(
        'WebSocketPersistenceStrategy',
        'WebSocket not connected, skipping broadcast',
        {
          eventCount: events.length,
        },
      );
      return;
    }

    // Compute cell operations by diffing cells vs previousCells for each event
    const eventOperations: CellOperation[] = [];

    for (const event of events) {
      if (!event.entry) continue;

      const { cells, previousCells } = event.entry;

      // Normalize both cell arrays to filter out visual effects, tools, zIndex, etc.
      // This ensures we only compare and broadcast persistable properties
      const normalizedCells = normalizeCells(cells);
      const normalizedPreviousCells = normalizeCells(previousCells);

      // Wire-format cells: children converted to parent references and every
      // property limited to the Node/Edge schemas (the server rejects unknown keys).
      const apiCellMap = new Map<string, Cell>();
      for (const cell of sanitizeCellsForApi(
        normalizedCells.map(projectCellToSaveShape),
        this.logger,
      )) {
        apiCellMap.set(cell.id, cell);
      }

      // Build maps for efficient lookup
      const previousCellMap = new Map<string, Cell>();
      for (const cell of normalizedPreviousCells) {
        previousCellMap.set(cell.id, cell);
      }

      const currentCellMap = new Map<string, Cell>();
      for (const cell of normalizedCells) {
        currentCellMap.set(cell.id, cell);
      }

      // Find added cells (in current but not in previous)
      for (const cell of normalizedCells) {
        if (!previousCellMap.has(cell.id)) {
          eventOperations.push({
            id: cell.id,
            operation: 'add',
            data: apiCellMap.get(cell.id),
          });
        }
      }

      // Find removed cells (in previous but not in current)
      for (const cell of normalizedPreviousCells) {
        if (!currentCellMap.has(cell.id)) {
          eventOperations.push({
            id: cell.id,
            operation: 'remove',
            // No data needed for remove operations
          });
        }
      }

      // Find updated cells (in both, but content differs)
      for (const cell of normalizedCells) {
        const previousCell = previousCellMap.get(cell.id);
        if (previousCell && this._cellsAreDifferent(previousCell, cell)) {
          eventOperations.push({
            id: cell.id,
            operation: 'update',
            data: apiCellMap.get(cell.id),
          });
        }
      }
    }

    const cellOperations = this._mergeByCell(eventOperations);
    if (cellOperations.length === 0) {
      this.logger.debugComponent(
        'WebSocketPersistenceStrategy',
        'No cell changes to broadcast (diff yielded no operations)',
        { eventCount: events.length },
      );
      return;
    }

    // Count operations by type for logging
    const addCount = cellOperations.filter(op => op.operation === 'add').length;
    const updateCount = cellOperations.filter(op => op.operation === 'update').length;
    const removeCount = cellOperations.filter(op => op.operation === 'remove').length;

    this.logger.info('Broadcasting batched cell operations', {
      eventCount: events.length,
      operationCount: cellOperations.length,
      addCount,
      updateCount,
      removeCount,
      cellIds: cellOperations.map(op => op.id),
    });

    // Send via collaboration adapter
    this.collaborationAdapter.sendDiagramOperation(cellOperations).subscribe({
      next: () => {
        this.logger.debugComponent(
          'WebSocketPersistenceStrategy',
          'Successfully broadcast cell operations',
          {
            eventCount: events.length,
            operationCount: cellOperations.length,
            addCount,
            updateCount,
            removeCount,
          },
        );
      },
      error: error => {
        this.logger.error('Failed to broadcast cell operations', {
          error,
          eventCount: events.length,
          operationCount: cellOperations.length,
        });
      },
    });
  }

  /**
   * Compare two normalized cells to determine if they are different
   * Uses JSON serialization for deep comparison
   */
  private _cellsAreDifferent(cellA: Cell, cellB: Cell): boolean {
    // Simple deep comparison using JSON serialization
    // Both cells are already normalized, so this comparison is consistent
    return JSON.stringify(cellA) !== JSON.stringify(cellB);
  }
}
