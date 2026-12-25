/**
 * AppHistoryService - Custom history management for undo/redo operations
 *
 * This service is responsible for:
 * - Maintaining undo/redo stacks for diagram operations
 * - Adding history entries for user operations
 * - Performing undo/redo by restoring the cell snapshots of history entries
 * - Coordinating broadcast (collaboration) vs auto-save (solo mode)
 * - Providing observables for history state changes
 */

import { Injectable, OnDestroy } from '@angular/core';
import { Observable, Subject, BehaviorSubject, throwError, of, concat, defer } from 'rxjs';
import { map, catchError, tap, finalize, toArray } from 'rxjs/operators';

import { LoggerService } from '../../../../core/services/logger.service';
import { AppGraphOperationManager } from './app-graph-operation-manager.service';
import { AppStateService } from './app-state.service';
import { AppOperationStateManager } from './app-operation-state-manager.service';
import { Cell } from '../../../../core/types/websocket-message.types';
import {
  HistoryEntry,
  HistoryState,
  HistoryConfig,
  HistoryStateChangeEvent,
  HistoryOperationEvent,
  DEFAULT_HISTORY_CONFIG,
  createEmptyHistoryState,
} from '../../types/history.types';
import {
  OperationContext,
  OperationResult,
  RestoreCellsOperation,
} from '../../types/graph-operation.types';

@Injectable()
export class AppHistoryService implements OnDestroy {
  private readonly _destroy$ = new Subject<void>();

  // History state
  private _historyState: HistoryState;
  private _config: Required<HistoryConfig>;

  // Observables
  private readonly _historyStateChange$ = new Subject<HistoryStateChangeEvent>();
  private readonly _historyOperation$ = new Subject<HistoryOperationEvent>();
  private readonly _canUndo$ = new BehaviorSubject<boolean>(false);
  private readonly _canRedo$ = new BehaviorSubject<boolean>(false);

  // Operation context (set during initialization)
  private _operationContext: OperationContext | null = null;

  // Statistics
  private _stats = {
    totalHistoryEntries: 0,
    undoCount: 0,
    redoCount: 0,
  };

  constructor(
    private readonly logger: LoggerService,
    private readonly graphOperationManager: AppGraphOperationManager,
    private readonly appStateService: AppStateService,
    private readonly operationStateManager: AppOperationStateManager,
  ) {
    this._config = { ...DEFAULT_HISTORY_CONFIG };
    this._historyState = createEmptyHistoryState(this._config.maxHistorySize);
    // this.logger.debugComponent('AppHistoryService', 'AppHistoryService initialized');
  }

  /**
   * Initialize the history service with operation context
   */
  initialize(
    operationContext: OperationContext,
    diagramId: string,
    threatModelId: string,
    config?: Partial<HistoryConfig>,
  ): void {
    this._operationContext = operationContext;

    if (config) {
      this._config = { ...this._config, ...config };
      this._historyState.maxStackSize = this._config.maxHistorySize;
    }

    this.logger.debugComponent('AppHistoryService', 'AppHistoryService initialized with context', {
      diagramId,
      threatModelId,
      maxHistorySize: this._config.maxHistorySize,
    });
  }

  /**
   * Observables for external subscribers
   */
  get historyStateChange$(): Observable<HistoryStateChangeEvent> {
    return this._historyStateChange$.asObservable();
  }

  get historyOperation$(): Observable<HistoryOperationEvent> {
    return this._historyOperation$.asObservable();
  }

  get canUndo$(): Observable<boolean> {
    return this._canUndo$.asObservable();
  }

  get canRedo$(): Observable<boolean> {
    return this._canRedo$.asObservable();
  }

  /**
   * Check if undo is currently available
   */
  canUndo(): boolean {
    return this._config.enabled && this._historyState.undoStack.length > 0;
  }

  /**
   * Check if redo is currently available
   */
  canRedo(): boolean {
    return this._config.enabled && this._historyState.redoStack.length > 0;
  }

  /**
   * Get the current history state (read-only)
   * Returns a copy to prevent external mutation
   */
  getHistoryState(): Readonly<HistoryState> {
    return {
      undoStack: [...this._historyState.undoStack],
      redoStack: [...this._historyState.redoStack],
      maxStackSize: this._historyState.maxStackSize,
      currentIndex: this._historyState.currentIndex,
    };
  }

  /**
   * Clear all history (undo and redo stacks)
   * This resets the history state without triggering auto-save
   */
  clearHistory(): void {
    this.logger.info('Clearing history', {
      undoStackSize: this._historyState.undoStack.length,
      redoStackSize: this._historyState.redoStack.length,
    });

    this._historyState = createEmptyHistoryState(this._config.maxHistorySize);
    this._emitHistoryStateChange('cleared');

    this.logger.debugComponent('AppHistoryService', 'History cleared');
  }

  /**
   * Add a new history entry
   * This also triggers broadcast or auto-save based on session state
   */
  addHistoryEntry(entry: HistoryEntry): void {
    if (!this._config.enabled) {
      this.logger.debugComponent('AppHistoryService', 'History disabled, skipping entry', {
        entry,
      });
      return;
    }

    this.logger.debugComponent('AppHistoryService', 'Adding history entry', {
      id: entry.id,
      operationType: entry.operationType,
      description: entry.description,
      cellCount: entry.cells.length,
    });

    // Add to undo stack
    this._historyState.undoStack.push(entry);
    this._stats.totalHistoryEntries++;

    // Clear redo stack (new actions invalidate redo)
    this._historyState.redoStack = [];

    // Enforce stack size limit
    if (this._historyState.undoStack.length > this._historyState.maxStackSize) {
      const removed = this._historyState.undoStack.shift();
      this.logger.debugComponent(
        'AppHistoryService',
        'Removed oldest history entry due to size limit',
        {
          removedId: removed?.id,
        },
      );
    }

    // Update current index
    this._historyState.currentIndex = this._historyState.undoStack.length - 1;

    // Emit history state change
    this._emitHistoryStateChange('entry-added');

    // Emit operation event
    this._historyOperation$.next({
      operationType: 'add',
      entry,
      success: true,
      timestamp: Date.now(),
    });
  }

  /**
   * Perform undo operation
   * Pops entry from undo stack, executes reverse operation, pushes to redo stack
   */
  undo(): Observable<OperationResult> {
    if (!this.canUndo()) {
      return throwError(() => new Error('Cannot undo: no operations in undo stack'));
    }

    if (!this._operationContext) {
      return throwError(() => new Error('Cannot undo: operation context not initialized'));
    }

    // Pop from undo stack
    const entry = this._historyState.undoStack.pop();
    if (!entry) {
      return throwError(() => new Error('Failed to pop entry from undo stack'));
    }

    this.logger.info('Performing undo', {
      entryId: entry.id,
      description: entry.description,
    });

    this._stats.undoCount++;

    // Set flag to prevent retroactive history recording during undo
    this.appStateService.setApplyingUndoRedo(true);

    return this._restoreCells(entry.previousCells, entry.cells).pipe(
      tap(() => {
        // Push to redo stack
        this._historyState.redoStack.push(entry);

        // Update current index
        this._historyState.currentIndex = this._historyState.undoStack.length - 1;

        // Emit state change
        this._emitHistoryStateChange('undo');

        // Emit operation event
        this._historyOperation$.next({
          operationType: 'undo',
          entry,
          success: true,
          timestamp: Date.now(),
        });
      }),
      catchError(error => {
        this.logger.error('Undo operation failed', { error, entry });

        // Put entry back on undo stack
        this._historyState.undoStack.push(entry);

        // Emit failure event
        this._historyOperation$.next({
          operationType: 'undo',
          entry,
          success: false,
          error: error.message || 'Undo failed',
          timestamp: Date.now(),
        });

        return throwError(() => error);
      }),
      finalize(() => {
        // Clear the flag whether success or failure
        this.appStateService.setApplyingUndoRedo(false);
        this._cancelDragTracking(entry);
      }),
      map(() => ({
        success: true,
        operationType: 'batch-operation' as const,
        affectedCellIds: entry.previousCells.map(c => c.id),
        timestamp: Date.now(),
      })),
    );
  }

  /**
   * Perform redo operation
   * Pops entry from redo stack, executes forward operation, pushes to undo stack
   */
  redo(): Observable<OperationResult> {
    if (!this.canRedo()) {
      return throwError(() => new Error('Cannot redo: no operations in redo stack'));
    }

    if (!this._operationContext) {
      return throwError(() => new Error('Cannot redo: operation context not initialized'));
    }

    // Pop from redo stack
    const entry = this._historyState.redoStack.pop();
    if (!entry) {
      return throwError(() => new Error('Failed to pop entry from redo stack'));
    }

    this.logger.info('Performing redo', {
      entryId: entry.id,
      description: entry.description,
    });

    this._stats.redoCount++;

    // Set flag to prevent retroactive history recording during redo
    this.appStateService.setApplyingUndoRedo(true);

    return this._restoreCells(entry.cells, entry.previousCells).pipe(
      tap(() => {
        // Push back to undo stack
        this._historyState.undoStack.push(entry);

        // Update current index
        this._historyState.currentIndex = this._historyState.undoStack.length - 1;

        // Emit state change
        this._emitHistoryStateChange('redo');

        // Emit operation event
        this._historyOperation$.next({
          operationType: 'redo',
          entry,
          success: true,
          timestamp: Date.now(),
        });
      }),
      catchError(error => {
        this.logger.error('Redo operation failed', { error, entry });

        // Put entry back on redo stack
        this._historyState.redoStack.push(entry);

        // Emit failure event
        this._historyOperation$.next({
          operationType: 'redo',
          entry,
          success: false,
          error: error.message || 'Redo failed',
          timestamp: Date.now(),
        });

        return throwError(() => error);
      }),
      finalize(() => {
        // Clear the flag whether success or failure
        this.appStateService.setApplyingUndoRedo(false);
        this._cancelDragTracking(entry);
      }),
      map(() => ({
        success: true,
        operationType: 'batch-operation' as const,
        affectedCellIds: entry.cells.map(c => c.id),
        timestamp: Date.now(),
      })),
    );
  }

  /**
   * Clear all history
   */
  clear(): void {
    this._historyState.undoStack = [];
    this._historyState.redoStack = [];
    this._historyState.currentIndex = -1;
    this._emitHistoryStateChange('cleared');
    this.logger.info('History cleared');
  }

  /**
   * Get current undo stack (read-only)
   */
  getUndoStack(): ReadonlyArray<HistoryEntry> {
    return [...this._historyState.undoStack];
  }

  /**
   * Get current redo stack (read-only)
   */
  getRedoStack(): ReadonlyArray<HistoryEntry> {
    return [...this._historyState.redoStack];
  }

  /**
   * Get history statistics
   */
  getStats() {
    return { ...this._stats };
  }

  /**
   * Find history entry by WebSocket operation_id
   * Searches the undo stack from most recent to oldest
   */
  findEntryByOperationId(operationId: string): HistoryEntry | null {
    // Search undo stack from most recent to oldest
    for (let i = this._historyState.undoStack.length - 1; i >= 0; i--) {
      if (this._historyState.undoStack[i].operationId === operationId) {
        return this._historyState.undoStack[i];
      }
    }
    return null;
  }

  /**
   * Undo all operations from the most recent back to and including the specified operation_id
   * Returns number of operations undone
   */
  undoUntilOperationId(operationId: string): Observable<{ undoCount: number; success: boolean }> {
    // First, scan to verify the operation exists
    const targetEntry = this.findEntryByOperationId(operationId);
    if (!targetEntry) {
      return throwError(
        () => new Error(`Cannot find history entry with operation_id: ${operationId}`),
      );
    }

    // Count how many undos we need to perform
    let undoCount = 0;
    for (let i = this._historyState.undoStack.length - 1; i >= 0; i--) {
      undoCount++;
      if (this._historyState.undoStack[i].operationId === operationId) {
        break;
      }
    }

    this.logger.info(`Will undo ${undoCount} operations to reach operation_id: ${operationId}`);

    // Perform the undos
    return this._performMultipleUndos(undoCount);
  }

  /**
   * Perform multiple undo operations sequentially
   * @private
   */
  private _performMultipleUndos(
    count: number,
  ): Observable<{ undoCount: number; success: boolean }> {
    if (count === 0) {
      return of({ undoCount: 0, success: true });
    }

    // Each undo starts only when the previous one is complete.
    const undos = Array.from({ length: count }, () => defer(() => this.undo()));

    return concat(...undos).pipe(
      toArray(),
      map(results => ({
        undoCount: results.length,
        success: results.every(r => r.success),
      })),
      catchError(error => {
        this.logger.error('Failed to undo operations', { error, attemptedCount: count });
        return throwError(() => error);
      }),
    );
  }

  /**
   * Update configuration
   */
  updateConfig(config: Partial<HistoryConfig>): void {
    this._config = { ...this._config, ...config };
    this._historyState.maxStackSize = this._config.maxHistorySize;
    this.logger.debugComponent('AppHistoryService', 'History configuration updated', this._config);
  }

  /**
   * Cleanup
   */
  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
    this._historyStateChange$.complete();
    this._historyOperation$.complete();
    this._canUndo$.complete();
    this._canRedo$.complete();
    this.logger.debugComponent('AppHistoryService', 'AppHistoryService destroyed');
  }

  /**
   * Emit history state change event
   */
  private _emitHistoryStateChange(changeType: 'entry-added' | 'cleared' | 'undo' | 'redo'): void {
    const canUndo = this.canUndo();
    const canRedo = this.canRedo();

    // Update behavior subjects
    this._canUndo$.next(canUndo);
    this._canRedo$.next(canRedo);

    // Emit state change event
    this._historyStateChange$.next({
      canUndo,
      canRedo,
      undoStackSize: this._historyState.undoStack.length,
      redoStackSize: this._historyState.redoStack.length,
      timestamp: Date.now(),
      changeType,
    });
  }

  /**
   * Applying undo/redo geometry fires X6 change events that start drag
   * tracking. Cancel it for the entry's cells, or a change with two geometry
   * events (a top/left resize) would be recorded as a new drag.
   */
  private _cancelDragTracking(entry: HistoryEntry): void {
    const cellIds = new Set([...entry.cells, ...entry.previousCells].map(cell => cell.id));
    cellIds.forEach(cellId => this.operationStateManager.cancelDragTracking(cellId));
  }

  /** Move the graph from the `replacedCells` snapshots to the `cells` snapshots. */
  private _restoreCells(cells: Cell[], replacedCells: Cell[]): Observable<OperationResult> {
    if (!this._operationContext) {
      return throwError(() => new Error('Operation context not initialized'));
    }

    const operation: RestoreCellsOperation = {
      id: `restore-cells-${Date.now()}`,
      type: 'restore-cells',
      source: 'undo-redo',
      priority: 'normal',
      timestamp: Date.now(),
      cells,
      replacedCells,
    };
    return this.graphOperationManager.execute(operation, this._operationContext).pipe(
      tap(result => {
        // Thrown so the caller puts the entry back on its stack.
        if (!result.success) throw new Error(result.error ?? 'Failed to restore cells');
      }),
    );
  }
}
