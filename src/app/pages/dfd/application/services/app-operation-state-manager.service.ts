import { Injectable } from '@angular/core';
import { Subject, Observable } from 'rxjs';
import { Graph } from '@antv/x6';

/**
 * Interface for operation state events
 * Used to notify AppStateService when remote operations start/end
 */
export interface OperationStateEvent {
  type: 'remote-operation-start' | 'remote-operation-end';
  timestamp: number;
}

/**
 * AppOperationStateManager service - manages operation state
 *
 * Formerly AppGraphHistoryCoordinator. Now focused on:
 * - Managing operation state flags (isApplyingRemoteChange)
 * - Providing utilities for executing operations with suppressed state
 *
 * Note: X6 history management has been moved to AppHistoryService
 */
@Injectable()
export class AppOperationStateManager {
  private readonly _stateEvents$ = new Subject<OperationStateEvent>();
  /**
   * Observable for operation state events
   * Emits events when remote operations start/end
   */
  get stateEvents$(): Observable<OperationStateEvent> {
    return this._stateEvents$.asObservable();
  }

  /**
   * Execute an atomic operation by batching all changes into a single history entry
   */
  executeAtomicOperation<T>(graph: Graph, operation: () => T, _operationType?: string): T {
    return graph.batchUpdate(() => {
      return operation();
    });
  }

  /**
   * Execute a compound operation by batching all changes into a single history entry
   */
  executeCompoundOperation<T>(graph: Graph, operation: () => T, _operationType?: string): T {
    return graph.batchUpdate(() => {
      return operation();
    });
  }

  /**
   * Execute a visual effect with history suppressed
   * Visual effects should never appear in undo/redo history
   *
   * Note: X6 history plugin integration removed. Visual effects are now excluded
   * from history by the operation metadata flag (isVisualEffect).
   */
  executeVisualEffect(graph: Graph, operation: () => void): void {
    // Execute the operation directly - visual effects are filtered by metadata
    operation();
  }

  /**
   * Execute a remote operation with isApplyingRemoteChange flag set
   * Emits events to notify AppStateService to prevent broadcasting these changes
   *
   * Note: X6 history plugin integration removed. Remote operations are now recorded
   * in history (per user feedback) and filtered by the operation source if needed.
   */
  executeRemoteOperation<T>(graph: Graph, operation: () => T): T {
    // Emit event to signal remote operation start
    this._stateEvents$.next({
      type: 'remote-operation-start',
      timestamp: Date.now(),
    });

    try {
      return operation();
    } finally {
      // Emit event to signal remote operation end
      this._stateEvents$.next({
        type: 'remote-operation-end',
        timestamp: Date.now(),
      });
    }
  }

  /**
   * Clean up resources
   */
  dispose(): void {
    this._stateEvents$.complete();
  }
}

/**
 * History operation types - comprehensive set for proper filtering and grouping
 */
export const HISTORY_OPERATION_TYPES = {
  // Diagram-level operations
  DIAGRAM_LOAD: 'diagram-load',
  DIAGRAM_CLEAR: 'diagram-clear',

  // Node operations
  NODE_CREATE: 'node-create',
  NODE_DELETE: 'node-delete',
  NODE_MOVE_FINAL: 'node-move-final',
  NODE_RESIZE_FINAL: 'node-resize-final',
  NODE_LABEL_CHANGE: 'node-label-change',

  // Edge operations
  EDGE_CREATE: 'edge-create',
  EDGE_DELETE: 'edge-delete',
  EDGE_VERTEX_CHANGE_FINAL: 'edge-vertex-change-final',
  EDGE_CONNECTION_CHANGE: 'edge-connection-change',
  EDGE_LABEL_CHANGE: 'edge-label-change',
  EDGE_ADD_INVERSE: 'edge-add-inverse',

  // Multi-cell operations
  MULTI_CELL_DELETE: 'multi-cell-delete',
  MULTI_CELL_MOVE: 'multi-cell-move',

  // Z-order operations
  Z_ORDER_FORWARD: 'z-order-forward',
  Z_ORDER_BACKWARD: 'z-order-backward',
  Z_ORDER_TO_FRONT: 'z-order-to-front',
  Z_ORDER_TO_BACK: 'z-order-to-back',

  // Grouping operations
  GROUP_CREATE: 'group-create',
  GROUP_UNGROUP: 'group-ungroup',

  // Embedding operations
  NODE_EMBED: 'node-embed',
  NODE_UNEMBED: 'node-unembed',
  NODE_RE_EMBED: 'node-re-embed',

  // Collaboration operations
  REMOTE_OPERATION: 'remote-operation',

  // Visual operations (should be excluded)
  VISUAL_EFFECT: 'visual-effect',
  PORT_VISIBILITY: 'port-visibility',
  SELECTION_CHANGE: 'selection-change',
  TOOL_CHANGE: 'tool-change',

  // Interim operations (should be excluded)
  NODE_MOVE_INTERIM: 'node-move-interim',
  NODE_RESIZE_INTERIM: 'node-resize-interim',
  EDGE_VERTEX_INTERIM: 'edge-vertex-interim',
} as const;

/**
 * Type for history operation type values
 */
export type HistoryOperationType =
  (typeof HISTORY_OPERATION_TYPES)[keyof typeof HISTORY_OPERATION_TYPES];
