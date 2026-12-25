/**
 * AppRemoteOperationHandler - Handles remote diagram operations from collaboration
 *
 * This service is responsible for:
 * - Subscribing to remote operation events from WebSocket
 * - Converting CellOperation (WebSocket format) to GraphOperation (internal format)
 * - Routing operations through GraphOperationManager with proper source flag
 * - Ensuring remote operations don't trigger history recording or re-broadcasting
 */

import { Injectable, OnDestroy } from '@angular/core';
import { Subject, Subscription } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { Graph } from '@antv/x6';

import { LoggerService } from '../../../../core/services/logger.service';
import { AppStateService } from './app-state.service';
import { AppGraphOperationManager } from './app-graph-operation-manager.service';
import { AppOperationStateManager } from './app-operation-state-manager.service';
import { LayoutCell, LayoutGraph } from '../../types/layout-cell.types';
import { DfdIconService } from '../../presentation/services/dfd-icon.service';
import { InfraX6EmbeddingAdapter } from '../../infrastructure/adapters/infra-x6-embedding.adapter';
import { InfraVisualEffectsService } from '../../infrastructure/services/infra-visual-effects.service';
import { DFD_STYLING_HELPERS } from '../../constants/styling-constants';
import { CellOperation, Cell as WSCell } from '../../../../core/types/websocket-message.types';
import { normalizeCellFormat } from '../../utils/cell-format-normalization.util';
import {
  GraphOperation,
  OperationContext,
  CreateNodeOperation,
  UpdateNodeOperation,
  DeleteNodeOperation,
  CreateEdgeOperation,
  UpdateEdgeOperation,
  DeleteEdgeOperation,
  NodeData,
} from '../../types/graph-operation.types';
import { EdgeInfo } from '../../domain/value-objects/edge-info';
import { CANONICAL_EDGE_SHAPE } from '../../utils/cell-property-filter.util';

@Injectable()
export class AppRemoteOperationHandler implements OnDestroy {
  private readonly _destroy$ = new Subject<void>();
  private _subscriptions = new Subscription();
  private _initialized = false;
  private _graph: Graph | null = null;
  private _operationContext: OperationContext | null = null;

  // Statistics
  private _stats = {
    totalOperations: 0,
    successfulOperations: 0,
    failedOperations: 0,
  };

  constructor(
    private readonly logger: LoggerService,
    private readonly appStateService: AppStateService,
    private readonly graphOperationManager: AppGraphOperationManager,
    private readonly historyCoordinator: AppOperationStateManager,
    private readonly visualEffectsService: InfraVisualEffectsService,
    private readonly dfdIcon: DfdIconService,
    private readonly embeddingAdapter: InfraX6EmbeddingAdapter,
  ) {
    // this.logger.debugComponent('AppRemoteOperationHandler', 'constructed');
  }

  /**
   * Initialize the handler with graph and operation context
   */
  initialize(graph: Graph, operationContext: OperationContext): void {
    if (this._initialized) {
      this.logger.warn('AppRemoteOperationHandler already initialized');
      return;
    }

    this._graph = graph;
    this._operationContext = operationContext;

    // Subscribe to batched remote operation events from AppStateService
    this._subscriptions.add(
      this.appStateService.applyBatchedOperationsEvents$.pipe(takeUntil(this._destroy$)).subscribe({
        next: event => {
          this._handleBatchedRemoteOperations(
            event.operations,
            event.email,
            event.displayName,
            event.operationId,
          );
        },
        error: error => {
          this.logger.error('Error in batched remote operation event stream', { error });
        },
      }),
    );

    // Keep legacy individual operation subscription for compatibility
    this._subscriptions.add(
      this.appStateService.applyOperationEvents$.pipe(takeUntil(this._destroy$)).subscribe({
        next: event => {
          this._handleRemoteOperation(event.operation, event.email, event.email, event.operationId);
          this._refreshRemoteEmbedding([event.operation]);
        },
        error: error => {
          this.logger.error('Error in remote operation event stream', { error });
        },
      }),
    );

    this._initialized = true;
    // this.logger.info('AppRemoteOperationHandler initialized');
  }

  /**
   * Get handler statistics
   */
  getStats() {
    return { ...this._stats };
  }

  /**
   * Reset statistics
   */
  resetStats(): void {
    this._stats = {
      totalOperations: 0,
      successfulOperations: 0,
      failedOperations: 0,
    };
  }

  /**
   * Cleanup
   */
  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
    this._subscriptions.unsubscribe();
    this.logger.debugComponent('AppRemoteOperationHandler', 'destroyed');
  }

  /**
   * Handle batched remote operations (from a single diagram_operation message)
   */
  private _handleBatchedRemoteOperations(
    cellOperations: CellOperation[],
    email: string,
    displayName: string,
    operationId: string,
  ): void {
    if (!this._graph || !this._operationContext) {
      this.logger.error('Cannot handle batched remote operations - not initialized');
      return;
    }

    this.logger.info('Handling batched remote operations', {
      operationCount: cellOperations.length,
      email,
      operationId,
    });

    // Process each cell operation in the batch sequentially
    for (const cellOperation of cellOperations) {
      this._handleRemoteOperation(
        cellOperation,
        email,
        displayName,
        `${operationId}-${cellOperation.id}`,
      );
    }

    // Once per batch, after every cell exists (a parent may follow its child).
    this._refreshRemoteEmbedding(cellOperations);
  }

  /**
   * Apply the parent of each remotely added or updated node, then reapply
   * nesting shades. Runs as a remote change, so nothing is broadcast, and the
   * appearance update is excluded from history.
   */
  private _refreshRemoteEmbedding(cellOperations: CellOperation[]): void {
    const graph = this._graph;
    if (!graph) return;

    try {
      this.historyCoordinator.executeRemoteOperation(graph, () => {
        for (const cellOperation of cellOperations) {
          this._applyRemoteParent(graph, cellOperation);
        }
        this.embeddingAdapter.updateAllEmbeddingAppearances(graph);
      });
    } catch (error) {
      this.logger.error('Failed to refresh embedding after remote operations', { error });
    }
  }

  /**
   * Make a node's parent match the remote cell data, which is the full cell
   * state: no `parent` means the node is top-level.
   */
  private _applyRemoteParent(graph: Graph, { id, operation, data }: CellOperation): void {
    if (operation === 'remove' || !data || data.shape === CANONICAL_EDGE_SHAPE) return;
    const node = graph.getCellById(id);
    if (!node?.isNode()) return;

    const parentId = (data as { parent?: string | null }).parent ?? null;
    const current = node.getParent();
    if ((current?.id ?? null) === parentId) return;

    const parent = parentId ? graph.getCellById(parentId) : null;
    if (parentId && (!parent?.isNode() || parent === node || parent.isDescendantOf(node))) {
      this.logger.warn('Ignoring invalid remote parent', { cellId: id, parentId });
      return;
    }
    current?.unembed(node);
    parent?.embed(node);
  }

  /**
   * Handle a remote operation event
   */
  private _handleRemoteOperation(
    cellOperation: CellOperation,
    email: string,
    displayName: string,
    operationId: string,
  ): void {
    if (!this._graph || !this._operationContext) {
      this.logger.error('Cannot handle remote operation - not initialized');
      return;
    }

    this._stats.totalOperations++;

    this.logger.debugComponent('AppRemoteOperationHandler', 'Handling remote operation', {
      cellId: cellOperation.id,
      operation: cellOperation.operation,
      email,
      operationId,
    });

    try {
      // Convert CellOperation to GraphOperation
      const graphOperation = this._convertCellOperationToGraphOperation(
        cellOperation,
        email,
        operationId,
      );

      if (!graphOperation) {
        this.logger.warn('Could not convert cell operation to graph operation', {
          cellOperation,
        });
        this._stats.failedOperations++;
        return;
      }

      // Execute the operation through the operation manager
      // Wrap with executeRemoteOperation to set isApplyingRemoteChange flag
      // This prevents the broadcaster from re-broadcasting this remote operation
      const operationContext = this._operationContext; // Already verified not null above
      const graph = this._graph; // Capture for use in callback
      this.historyCoordinator.executeRemoteOperation(this._graph, () => {
        this.graphOperationManager.execute(graphOperation, operationContext).subscribe({
          next: result => {
            if (result.success) {
              this._stats.successfulOperations++;
              this.logger.debugComponent(
                'AppRemoteOperationHandler',
                'Remote operation executed successfully',
                {
                  operationId,
                  affectedCells: result.affectedCellIds?.length || 0,
                },
              );

              // Re-derive icon, auto-layout attrs and lock badge from cell data: the
              // sanitized wire shape carries no icon or lockBadge attrs. Runs
              // synchronously inside executeRemoteOperation, so history and
              // broadcast stay suppressed. Updates without cell data cannot
              // change decorations.
              if (this._mayChangeDecorations(graphOperation) && result.affectedCellIds) {
                this._refreshRemoteNodeDecorations(graph, result.affectedCellIds);
              }

              // Apply creation visual effects for remote add operations
              if (
                (graphOperation.type === 'create-node' || graphOperation.type === 'create-edge') &&
                result.affectedCellIds &&
                result.affectedCellIds.length > 0
              ) {
                this._applyRemoteCreationEffects(graph, result.affectedCellIds);
              }

              // Show user label for non-delete operations
              if (
                graphOperation.type !== 'delete-node' &&
                graphOperation.type !== 'delete-edge' &&
                result.affectedCellIds &&
                result.affectedCellIds.length > 0
              ) {
                this._showRemoteUserLabels(graph, result.affectedCellIds, email, displayName);
              }
            } else {
              this._stats.failedOperations++;
              this.logger.error('Remote operation execution failed', {
                operationId,
                error: result.error,
              });
            }
          },
          error: error => {
            this._stats.failedOperations++;
            this.logger.error('Error executing remote operation', {
              operationId,
              error,
            });
          },
        });
      });
    } catch (error) {
      this._stats.failedOperations++;
      this.logger.error('Exception handling remote operation', {
        cellOperation,
        error,
      });
    }
  }

  /**
   * Whether a node operation can change icon, auto-layout or lock-badge
   * decorations: every create, and updates that carry the cell's data.
   */
  private _mayChangeDecorations(operation: GraphOperation): boolean {
    if (operation.type === 'create-node') return true;
    if (operation.type !== 'update-node') return false;
    return 'data' in ((operation as UpdateNodeOperation).updates.properties ?? {});
  }

  /**
   * Re-derive data-driven node decorations after a remote add or update.
   */
  private _refreshRemoteNodeDecorations(graph: Graph, cellIds: string[]): void {
    for (const cellId of cellIds) {
      const cell = graph.getCellById(cellId);
      if (!cell?.isNode()) continue;
      try {
        // X6 Node satisfies LayoutCell at runtime; its getChildren() typing is wider.
        this.dfdIcon.refreshCellDecorations(
          cell as unknown as LayoutCell,
          graph as unknown as LayoutGraph,
        );
      } catch (error) {
        this.logger.error('Failed to refresh remote node decorations', { cellId, error });
      }
    }
  }

  /**
   * Convert CellOperation (WebSocket format) to GraphOperation (internal format)
   */
  private _convertCellOperationToGraphOperation(
    cellOp: CellOperation,
    _email: string,
    operationId: string,
  ): GraphOperation | null {
    const baseOperation = {
      id: operationId,
      source: 'remote-collaboration' as const,
      priority: 'normal' as const,
      timestamp: Date.now(),
    };

    // Determine if this is a node or edge based on cell data
    if (!cellOp.data) {
      // Deletion without data
      if (cellOp.operation === 'remove') {
        // We need to check the graph to determine if it's a node or edge
        const cell = this._graph?.getCellById(cellOp.id);
        if (cell?.isNode()) {
          return {
            ...baseOperation,
            type: 'delete-node',
            nodeId: cellOp.id,
          } as DeleteNodeOperation;
        } else if (cell?.isEdge()) {
          return {
            ...baseOperation,
            type: 'delete-edge',
            edgeId: cellOp.id,
          } as DeleteEdgeOperation;
        } else {
          this.logger.warn('Cannot determine cell type for deletion', { cellId: cellOp.id });
          return null;
        }
      }
      this.logger.warn('Cell operation missing data', { cellOp });
      return null;
    }

    const cellData = cellOp.data;
    const isNode = cellData.shape !== CANONICAL_EDGE_SHAPE;

    if (isNode) {
      return this._convertToCellNodeOperation(cellOp, cellData, baseOperation);
    } else {
      return this._convertToCellEdgeOperation(cellOp, cellData, baseOperation);
    }
  }

  /**
   * Convert cell operation to node operation
   */
  private _convertToCellNodeOperation(
    cellOp: CellOperation,
    cellData: WSCell,
    baseOperation: Partial<GraphOperation>,
  ): GraphOperation | null {
    // Normalize cell data from flat (x,y,width,height) to nested (position,size) format
    const normalizedCell = normalizeCellFormat(cellData);

    // Extract label from X6 native attrs structure
    const label =
      normalizedCell.attrs &&
      typeof normalizedCell.attrs === 'object' &&
      'text' in normalizedCell.attrs
        ? (normalizedCell.attrs as any).text?.text
        : undefined;

    const nodeData: NodeData = {
      id: normalizedCell.id,
      nodeType: normalizedCell.shape,
      position: normalizedCell.position,
      size: normalizedCell.size,
      label: typeof label === 'string' ? label : undefined,
      style: normalizedCell.attrs,
      // Only the cell data: the other keys are geometry and attrs, not node data.
      properties: normalizedCell['data'] ? { data: normalizedCell['data'] } : undefined,
    };

    switch (cellOp.operation) {
      case 'add':
        return {
          ...baseOperation,
          type: 'create-node',
          nodeData,
        } as CreateNodeOperation;

      case 'update':
        return {
          ...baseOperation,
          type: 'update-node',
          nodeId: normalizedCell.id,
          updates: nodeData,
        } as UpdateNodeOperation;

      case 'remove':
        return {
          ...baseOperation,
          type: 'delete-node',
          nodeId: normalizedCell.id,
          nodeData,
        } as DeleteNodeOperation;

      default:
        this.logger.warn('Unknown cell operation type', { operation: cellOp.operation });
        return null;
    }
  }

  /**
   * Convert cell operation to edge operation
   */
  private _convertToCellEdgeOperation(
    cellOp: CellOperation,
    cellData: WSCell,
    baseOperation: Partial<GraphOperation>,
  ): GraphOperation | null {
    // Extract source and target node IDs for legacy field support
    const sourceNodeId =
      typeof cellData.source === 'object' && cellData.source !== null
        ? (cellData.source as any).cell
        : '';
    const targetNodeId =
      typeof cellData.target === 'object' && cellData.target !== null
        ? (cellData.target as any).cell
        : '';
    const sourcePortId =
      typeof cellData.source === 'object' && cellData.source !== null
        ? (cellData.source as any).port
        : undefined;
    const targetPortId =
      typeof cellData.target === 'object' && cellData.target !== null
        ? (cellData.target as any).port
        : undefined;

    // Use EdgeInfo.fromJSON to handle both new and legacy format
    const edgeInfo = EdgeInfo.fromJSON({
      id: cellData.id,
      source: cellData.source as any,
      target: cellData.target as any,
      sourceNodeId,
      targetNodeId,
      sourcePortId,
      targetPortId,
      vertices: (cellData as any).vertices || [],
      attrs: cellData.attrs,
      labels: (cellData as any).labels,
      data: (cellData as any).data,
    });

    switch (cellOp.operation) {
      case 'add':
        return {
          ...baseOperation,
          type: 'create-edge',
          edgeInfo,
          sourceNodeId,
          targetNodeId,
          sourcePortId,
          targetPortId,
        } as CreateEdgeOperation;

      case 'update':
        return {
          ...baseOperation,
          type: 'update-edge',
          edgeId: cellData.id,
          // EdgeInfo fills in empty data; a cell without data must not wipe it.
          updates: { ...edgeInfo, data: (cellData as any).data },
        } as UpdateEdgeOperation;

      case 'remove':
        return {
          ...baseOperation,
          type: 'delete-edge',
          edgeId: cellData.id,
          edgeInfo,
        } as DeleteEdgeOperation;

      default:
        this.logger.warn('Unknown cell operation type', { operation: cellOp.operation });
        return null;
    }
  }

  /**
   * Show user display name labels near remotely modified cells
   */
  private _showRemoteUserLabels(
    graph: Graph,
    cellIds: string[],
    email: string,
    displayName: string,
  ): void {
    for (const cellId of cellIds) {
      const cell = graph.getCellById(cellId);
      if (cell) {
        this.visualEffectsService.showUserLabel(cell, graph, email, displayName);
      }
    }
  }

  /**
   * Apply creation visual effects to remotely created cells
   * Uses green color to distinguish from local operations (blue)
   */
  private _applyRemoteCreationEffects(graph: Graph, cellIds: string[]): void {
    const remoteColor = DFD_STYLING_HELPERS.getRemoteCreationColor();

    for (const cellId of cellIds) {
      const cell = graph.getCellById(cellId);
      if (cell) {
        this.visualEffectsService.applyCreationHighlight(cell, graph, remoteColor);
        this.logger.debugComponent('AppRemoteOperationHandler', 'Applied remote creation effect', {
          cellId,
        });
      }
    }
  }
}
