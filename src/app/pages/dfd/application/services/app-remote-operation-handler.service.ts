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
import { AppHistoryService } from './app-history.service';
import { AppStateService } from './app-state.service';
import { AppGraphOperationManager } from './app-graph-operation-manager.service';
import { AppOperationStateManager } from './app-operation-state-manager.service';
import { LayoutCell, LayoutGraph } from '../../types/layout-cell.types';
import { DfdIconService } from '../../presentation/services/dfd-icon.service';
import { PortLabelPosition } from '../../presentation/components/port-label-popover/port-label-popover.component';
import { InfraX6EmbeddingAdapter } from '../../infrastructure/adapters/infra-x6-embedding.adapter';
import { InfraPortStateService } from '../../infrastructure/services/infra-port-state.service';
import { InfraNodeConfigurationService } from '../../infrastructure/services/infra-node-configuration.service';
import { InfraVisualEffectsService } from '../../infrastructure/services/infra-visual-effects.service';
import { DFD_STYLING_HELPERS } from '../../constants/styling-constants';
import { CellOperation, Cell as WSCell } from '../../../../core/types/websocket-message.types';
import { setCellParent } from '../../utils/cell-restore.util';
import {
  GraphOperation,
  OperationContext,
  DeleteNodeOperation,
  DeleteEdgeOperation,
  RestoreCellsOperation,
} from '../../types/graph-operation.types';
import { isEdgeShape, sanitizeCellForApi } from '../../utils/cell-property-filter.util';

const PORT_LABEL_POSITIONS: readonly string[] = [
  'outside',
  'inside',
  'top',
  'bottom',
  'left',
  'right',
] satisfies PortLabelPosition[];

/** The parts of a remote port item that are read; its values are untrusted. */
interface RemotePort {
  id?: string;
  group?: string;
  label?: { text?: string; position?: { name?: string } };
}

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
    private readonly nodeConfiguration: InfraNodeConfigurationService,
    private readonly historyService: AppHistoryService,
    private readonly portState: InfraPortStateService,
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

    // Not the user's edit: kept out of history, even in the middle of a drag
    this.historyService.applyUnrecorded(() => {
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
    });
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
        // Snapshots carry no port visibility; it follows from the edges
        if (cellOperations.some(op => op.data?.['ports'] || isEdgeShape(op.data?.shape))) {
          this.portState.onConnectionChange(graph);
        }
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
    if (operation === 'remove' || !data || isEdgeShape(data.shape)) return;

    const parentId = (data['parent'] as string | null | undefined) ?? null;
    if (!setCellParent(graph, id, parentId)) {
      this.logger.warn('Ignoring invalid remote parent', { cellId: id, parentId });
    }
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
              // broadcast stay suppressed. Updates without attrs or data
              // cannot change decorations.
              if (
                (cellOperation.data?.['data'] || cellOperation.data?.attrs) &&
                result.affectedCellIds
              ) {
                this._refreshRemoteNodeDecorations(graph, result.affectedCellIds);
              }

              // Apply creation visual effects for remote add operations
              if (
                cellOperation.operation === 'add' &&
                result.affectedCellIds &&
                result.affectedCellIds.length > 0
              ) {
                this._applyRemoteCreationEffects(graph, result.affectedCellIds);
              }

              // Show user label for non-delete operations
              if (
                cellOperation.operation !== 'remove' &&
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

    if (cellOp.operation === 'remove') {
      const cell = this._graph?.getCellById(cellOp.id);
      if (cell?.isNode()) {
        return { ...baseOperation, type: 'delete-node', nodeId: cell.id } as DeleteNodeOperation;
      }
      if (cell?.isEdge()) {
        return { ...baseOperation, type: 'delete-edge', edgeId: cell.id } as DeleteEdgeOperation;
      }
      this.logger.warn('Cannot determine cell type for deletion', { cellId: cellOp.id });
      return null;
    }

    if (cellOp.operation !== 'add' && cellOp.operation !== 'update') {
      this.logger.warn('Unknown cell operation type', { operation: cellOp.operation });
      return null;
    }
    if (!cellOp.data) {
      this.logger.warn('Cell operation missing data', { cellOp });
      return null;
    }
    const existing = this._graph?.getCellById(cellOp.id);
    // An update may be partial, which is not enough to create the cell.
    if (cellOp.operation === 'update' && !existing) {
      this.logger.warn('Cell to update not found', { cellId: cellOp.id });
      return null;
    }

    const shape = cellOp.data.shape ?? existing?.shape;
    return {
      ...baseOperation,
      type: 'restore-cells',
      cells: [this._toSnapshot({ ...cellOp.data, id: cellOp.id, shape })],
      replacedCells: [],
    } as RestoreCellsOperation;
  }

  /**
   * Make a remote cell a snapshot, keeping only what the editor sends. X6
   * renders cell-supplied markup, tools and `html` attrs as they are, so an
   * unfiltered cell would let a collaborator inject content into this page.
   */
  private _toSnapshot(data: WSCell): WSCell {
    const snapshot = sanitizeCellForApi(data);
    // The parent is applied after the whole batch. Senders never include an edge
    // router, connector or default label, and X6 throws on an unknown name.
    for (const key of ['parent', 'children', 'router', 'connector', 'defaultLabel']) {
      delete snapshot[key];
    }
    const portItems = (snapshot['ports'] as { items?: RemotePort[] } | undefined)?.items;
    delete snapshot['ports'];
    if (Array.isArray(portItems)) {
      snapshot['ports'] = this._toPorts(data.shape, portItems);
    }
    // Senders omit empty vertices and labels from a whole edge
    if (isEdgeShape(data.shape) && data.attrs) {
      snapshot['vertices'] ??= [];
      snapshot['labels'] ??= [];
    }
    return snapshot;
  }

  /** Remote port items reduced to id, group and label; the groups are this client's own. */
  private _toPorts(shape: string, items: RemotePort[]): unknown {
    return {
      groups: this.nodeConfiguration.getNodePorts(shape).groups,
      items: items.map(({ id, group, label }) => ({
        id: String(id),
        group: String(group),
        ...(label?.text
          ? {
              label: {
                text: String(label.text),
                ...(PORT_LABEL_POSITIONS.includes(label.position?.name ?? '') && {
                  position: { name: label.position?.name },
                }),
              },
            }
          : {}),
      })),
    };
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
