/**
 * Core types for the new unified graph operation system
 */

import { Graph } from '@antv/x6';
import { Observable } from 'rxjs';
import { Cell } from '../../../core/types/websocket-message.types';
import { EdgeInfo } from '../domain/value-objects/edge-info';
import { EdgeTerminal } from '../domain/value-objects/edge-terminal';

/**
 * Types of operations that can be performed on the graph
 */
export type GraphOperationType =
  | 'create-node'
  | 'update-node'
  | 'delete-node'
  | 'create-edge'
  | 'update-edge'
  | 'delete-edge'
  | 'batch-operation'
  | 'restore-cells';

/**
 * Source/context of the operation
 */
export type OperationSource =
  | 'user-interaction' // Direct user interaction
  | 'remote-collaboration' // WebSocket from other user
  | 'diagram-load' // Loading saved diagram
  | 'undo-redo' // History operation
  | 'auto-correction' // System correction
  | 'test'; // Test operations

/**
 * Priority level for operations
 */
export type OperationPriority = 'low' | 'normal' | 'high' | 'critical';

/**
 * Base interface for all graph operations
 */
export interface GraphOperation {
  readonly id: string;
  readonly type: GraphOperationType;
  readonly source: OperationSource;
  readonly priority: OperationPriority;
  readonly timestamp: number;
  readonly providerId?: string;
  readonly metadata?: Record<string, unknown>;
}

/**
 * Node data for creation operations
 */
export interface NodeData {
  readonly id?: string;
  readonly nodeType: string;
  readonly position?: { x: number; y: number };
  readonly size?: { width: number; height: number };
  readonly label?: string;
  readonly style?: Record<string, any>;
  readonly properties?: Record<string, any>;
  /** The caller has already re-parented the node; the operation gets it recorded. */
  readonly parent?: string | null;
}

/**
 * Node creation operation
 */
export interface CreateNodeOperation extends GraphOperation {
  readonly type: 'create-node';
  readonly nodeData: NodeData;
}

/**
 * Node update operation
 */
export interface UpdateNodeOperation extends GraphOperation {
  readonly type: 'update-node';
  readonly nodeId: string;
  readonly updates: Partial<NodeData>;
}

/**
 * Node deletion operation
 */
export interface DeleteNodeOperation extends GraphOperation {
  readonly type: 'delete-node';
  readonly nodeId: string;
  readonly nodeData?: NodeData; // For undo purposes
  readonly cascadeDeletes?: string[]; // IDs of edges that will be deleted
}

/**
 * Edge creation operation
 */
export interface CreateEdgeOperation extends GraphOperation {
  readonly type: 'create-edge';
  readonly edgeInfo: EdgeInfo;
  readonly sourceNodeId: string;
  readonly targetNodeId: string;
  readonly sourcePortId?: string;
  readonly targetPortId?: string;
}

/**
 * Update payload accepted by an {@link UpdateEdgeOperation}: a flat,
 * facade-shaped payload, intentionally not `Partial<EdgeInfo>`.
 */
export interface EdgeUpdates {
  /** Singular label string (facade label changes). Replaces all edge labels. */
  readonly label?: string;
  /** Line styling applied via `setAttrByPath`. */
  readonly style?: { readonly stroke?: string };
  /** Edge `data` properties to shallow-merge onto the existing data. */
  readonly properties?: Record<string, unknown>;
  /** Source terminal (endpoint reassignment). */
  readonly source?: EdgeTerminal;
  /** Target terminal (endpoint reassignment). */
  readonly target?: EdgeTerminal;
}

/**
 * Edge update operation
 */
export interface UpdateEdgeOperation extends GraphOperation {
  readonly type: 'update-edge';
  readonly edgeId: string;
  readonly updates: EdgeUpdates;
}

/**
 * Edge deletion operation
 */
export interface DeleteEdgeOperation extends GraphOperation {
  readonly type: 'delete-edge';
  readonly edgeId: string;
  readonly edgeInfo?: EdgeInfo; // For undo purposes
}

/**
 * Batch operation containing multiple sub-operations
 */
export interface BatchOperation extends GraphOperation {
  readonly type: 'batch-operation';
  readonly operations: GraphOperation[];
  readonly description?: string;
}

/**
 * Move the graph from one set of cell snapshots to another (undo, redo, remote
 * changes). Cells only in `replacedCells` are removed; for cells in both, only
 * the properties that differ are written.
 */
export interface RestoreCellsOperation extends GraphOperation {
  readonly type: 'restore-cells';
  readonly cells: Cell[];
  readonly replacedCells: Cell[];
}

/**
 * Result of executing a graph operation
 */
export interface OperationResult {
  readonly success: boolean;
  readonly operationId?: string;
  readonly operationType: GraphOperationType;
  readonly affectedCellIds: string[];
  readonly timestamp: number;
  readonly error?: string;
  readonly warnings?: string[];
  readonly metadata?: Record<string, any>;
}

/**
 * Context for operation execution
 */
export interface OperationContext {
  readonly graph: Graph;
  readonly diagramId: string;
  readonly threatModelId: string;
  readonly providerId: string;
  readonly isCollaborating: boolean;
  readonly permissions: string[];
  readonly lastOperationTime?: number;
  readonly sessionId?: string;
  readonly originProviderId?: string;
}

/**
 * Validation result for operations
 */
export interface ValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
  readonly warnings: string[];
  readonly suggestions?: string[];
}

/**
 * Interface for operation validators
 */
export interface OperationValidator {
  validate(operation: GraphOperation, context: OperationContext): ValidationResult;
  canValidate(operation: GraphOperation): boolean;
}

/**
 * Interface for operation executors
 */
export interface OperationExecutor {
  execute(operation: GraphOperation, context: OperationContext): Observable<OperationResult>;
  canExecute(operation: GraphOperation): boolean;
  readonly priority: number; // Higher priority executors run first
}

/**
 * Interface for operation interceptors (middleware)
 */
export interface OperationInterceptor {
  intercept(operation: GraphOperation, context: OperationContext): Observable<GraphOperation>;
  readonly priority: number; // Higher priority interceptors run first
}

/**
 * Configuration for operation processing
 */
export interface OperationConfig {
  readonly enableValidation: boolean;
  readonly enableHistory: boolean;
  readonly enableAutoSave: boolean;
  readonly enableVisualEffects: boolean;
  readonly enableCollaboration: boolean;
  readonly batchingEnabled: boolean;
  readonly batchingWindowMs: number;
  readonly maxBatchSize: number;
  readonly operationTimeoutMs: number;
  readonly retryAttempts: number;
  readonly retryDelayMs: number;
}

/**
 * Default operation configuration
 */
export const DEFAULT_OPERATION_CONFIG: OperationConfig = {
  enableValidation: true,
  enableHistory: true,
  enableAutoSave: true,
  enableVisualEffects: true,
  enableCollaboration: true,
  batchingEnabled: true,
  batchingWindowMs: 100,
  maxBatchSize: 20,
  operationTimeoutMs: 30000,
  retryAttempts: 3,
  retryDelayMs: 1000,
};

/**
 * Statistics about operation processing
 */
export interface OperationStats {
  readonly totalOperations: number;
  readonly successfulOperations: number;
  readonly failedOperations: number;
  readonly averageExecutionTimeMs: number;
  readonly operationsByType: Record<GraphOperationType, number>;
  readonly operationsBySource: Record<OperationSource, number>;
  readonly lastResetTime: Date;
}

/**
 * Event emitted when operation processing completes
 */
export interface OperationCompletedEvent {
  readonly operation: GraphOperation;
  readonly result: OperationResult;
  readonly context: OperationContext;
  readonly executionTimeMs: number;
}

/**
 * Graph operation manager interface
 */
export interface IGraphOperationManager {
  // Configuration
  getConfiguration(): Partial<OperationConfig>;
  configure(config: Partial<OperationConfig>): void;

  // Operation execution
  execute(operation: GraphOperation, context: OperationContext): Observable<OperationResult>;
  executeBatch(
    operations: GraphOperation[],
    context: OperationContext,
  ): Observable<OperationResult[]>;
  validate(operation: GraphOperation, context: OperationContext): Observable<boolean>;
  canExecute(operation: GraphOperation, context: OperationContext): boolean;

  // Executor management
  addExecutor(executor: OperationExecutor): void;
  removeExecutor(executor: OperationExecutor): void;

  // Statistics and monitoring
  getStats(): OperationStats;
  resetStats(): void;
  readonly operationCompleted$: Observable<OperationCompletedEvent>;

  // Pending operations
  isPending(operationId: string): boolean;
  getPendingOperations(): GraphOperation[];
  cancelOperation(operationId: string): boolean;

  // Cleanup
  dispose(): void;
}
