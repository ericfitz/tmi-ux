/**
 * AppHistoryService - Custom history management for undo/redo operations
 *
 * This service is responsible for:
 * - Maintaining undo/redo stacks for diagram operations
 * - Adding history entries for user operations, found by comparing the diagram
 *   with its last committed copy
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
import { Cell } from '../../../../core/types/websocket-message.types';
import {
  HistoryEntry,
  HistoryState,
  HistoryConfig,
  HistoryOperationType,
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
import { CommittedDiagram } from '../../utils/committed-diagram';

/** What the caller of `record` knows about the edit. */
interface RecordRequest {
  operationType: HistoryOperationType;
  description: string;
  operationId?: string;
}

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

  // Recording (the copy is created during initialization)
  private _committed: CommittedDiagram | null = null;
  private _recordRequest: RecordRequest | null = null;
  private _recordTimer: ReturnType<typeof setTimeout> | null = null;
  private _isGestureActive = false;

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
    this._committed = new CommittedDiagram(operationContext.graph);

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

  /** Whether the user is in the middle of a drag or similar gesture. */
  get isGestureActive(): boolean {
    return this._isGestureActive;
  }

  /** Ask for the current edit to be recorded once the running code has finished. */
  record(operationType: HistoryOperationType, description: string, operationId?: string): void {
    if (!this._committed) return;
    // The first request of a batch names the entry.
    this._recordRequest ??= { operationType, description, operationId };
    this._scheduleRecording();
  }

  /** Record now if asked to. Does nothing during a gesture. */
  flushPending(): void {
    if (this._recordTimer === null) return;
    this._cancelScheduledRecording();
    // A gesture is recorded when it ends; `endGesture` asks again.
    if (!this._isGestureActive) this._recordDifference();
  }

  /** Run a change that is not the user's edit; it is never recorded. */
  applyUnrecorded(change: () => void): void {
    if (!this._committed) {
      change();
      return;
    }
    this.flushPending();
    this._committed.applyUnrecorded(change);
  }

  /** Hold recording until `endGesture`, so a drag is one entry. */
  beginGesture(): void {
    if (!this._committed) return;
    // A gesture that has just ended is recorded before the new one changes anything.
    this.flushPending();
    this._isGestureActive = true;
  }

  /** Ends the gesture and asks for a recording. Harmless when none is running. */
  endGesture(): void {
    if (!this._committed) return;
    this._isGestureActive = false;
    this._scheduleRecording();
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
    this.flushPending();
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
        this._syncAfterRestore();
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
    this.flushPending();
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
        this._syncAfterRestore();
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
    this._cancelScheduledRecording();
    this._recordRequest = null;
    this._committed?.sync();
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
    // A pending edit is newer than the target, so outside a gesture it is undone too.
    this.flushPending();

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
    // Angular destroys this before the editor component, so a pending edit is
    // recorded (and so autosaved) here. Its broadcast relies on this service
    // being listed before WebSocketPersistenceStrategy in the component's `providers`.
    this.flushPending();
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

  private _scheduleRecording(): void {
    this._recordTimer ??= setTimeout(() => this.flushPending(), 0);
  }

  private _cancelScheduledRecording(): void {
    if (this._recordTimer !== null) clearTimeout(this._recordTimer);
    this._recordTimer = null;
  }

  /** Add an entry for what changed since the last commit, if anything did. */
  private _recordDifference(): void {
    const request = this._recordRequest;
    this._recordRequest = null;
    // Commits even when history is disabled, so re-enabling records no old changes.
    const difference = this._committed?.commit();
    if (!difference) return;

    const timestamp = Date.now();
    const affected = [...difference.cells, ...difference.previousCells];
    this.addHistoryEntry({
      id: `hist_${timestamp}_${Math.random().toString(36).slice(2, 11)}`,
      timestamp,
      operationType: request?.operationType ?? 'change-properties',
      description: request?.description ?? 'Edit Diagram',
      cells: difference.cells,
      previousCells: difference.previousCells,
      providerId: this._operationContext?.providerId,
      operationId: request?.operationId,
      metadata: { affectedCellIds: [...new Set(affected.map(cell => cell.id))] },
    });
  }

  /** During a gesture the restore is applied to the copy itself, see `_restoreCells`. */
  private _syncAfterRestore(): void {
    if (!this._isGestureActive) this._committed?.sync();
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
    const context = this._operationContext;
    const restore = (): Observable<OperationResult> =>
      this.graphOperationManager.execute(operation, context).pipe(
        tap(result => {
          // Thrown so the caller puts the entry back on its stack.
          if (!result.success) throw new Error(result.error ?? 'Failed to restore cells');
        }),
      );
    if (!this._isGestureActive) return restore();

    // A sync now would make the half-finished drag the starting point, so only
    // the restore's own changes go into the copy. The restore is synchronous, and
    // `execute` changes the graph as soon as it is called.
    return new Observable(subscriber =>
      this.applyUnrecorded(() => restore().subscribe(subscriber)),
    );
  }
}
