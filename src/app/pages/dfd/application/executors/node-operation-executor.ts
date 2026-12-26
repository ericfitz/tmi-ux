/**
 * NodeOperationExecutor - Handles all node-related graph operations
 *
 * This executor is responsible for:
 * - Creating new nodes with proper styling and configuration
 * - Updating existing nodes with validation
 * - Deleting nodes and handling connected edges
 */

import { Observable, of } from 'rxjs';

import { LoggerService } from '../../../../core/services/logger.service';
import { InfraNodeService } from '../../infrastructure/services/infra-node.service';
import {
  GraphOperation,
  OperationResult,
  OperationContext,
  OperationExecutor,
  CreateNodeOperation,
  UpdateNodeOperation,
  DeleteNodeOperation,
  NodeData,
} from '../../types/graph-operation.types';
import { getErrorMessage } from '@app/shared/utils/http-error.utils';

export class NodeOperationExecutor implements OperationExecutor {
  readonly priority = 100; // Standard priority for node operations

  constructor(
    private readonly logger: LoggerService,
    private readonly nodeService: InfraNodeService,
  ) {}

  canExecute(operation: GraphOperation): boolean {
    return (
      operation.type === 'create-node' ||
      operation.type === 'update-node' ||
      operation.type === 'delete-node'
    );
  }

  execute(operation: GraphOperation, context: OperationContext): Observable<OperationResult> {
    this.logger.debugComponent('NodeOperationExecutor', 'Executing operation', {
      operationId: operation.id,
      type: operation.type,
    });

    switch (operation.type) {
      case 'create-node':
        return this._createNode(operation as CreateNodeOperation, context);
      case 'update-node':
        return this._updateNode(operation as UpdateNodeOperation, context);
      case 'delete-node':
        return this._deleteNode(operation as DeleteNodeOperation, context);
      default:
        return of({
          success: false,
          operationType: operation.type,
          affectedCellIds: [],
          timestamp: Date.now(),
          error: `Unsupported operation type: ${operation.type}`,
        });
    }
  }

  /**
   * Record a node that X6 has already added: completing the operation is what
   * puts it in history.
   */
  private _createNode(
    operation: CreateNodeOperation,
    context: OperationContext,
  ): Observable<OperationResult> {
    const { id: nodeId, nodeType, position, size } = operation.nodeData;

    if (
      operation.metadata?.['retroactive'] !== true ||
      !nodeId ||
      !context.graph.getCellById(nodeId)
    ) {
      return of({
        success: false,
        operationType: 'create-node',
        affectedCellIds: [],
        timestamp: Date.now(),
        error: `No node to record: ${nodeId}`,
      });
    }

    return of({
      success: true,
      operationType: 'create-node',
      affectedCellIds: [nodeId],
      timestamp: Date.now(),
      metadata: { nodeId, nodeType, position, size },
    });
  }

  /**
   * Update an existing node
   */
  private _updateNode(
    operation: UpdateNodeOperation,
    context: OperationContext,
  ): Observable<OperationResult> {
    try {
      const { nodeId, updates } = operation;
      const { graph } = context;

      // Find the node
      const node = graph.getCellById(nodeId);
      if (!node || !node.isNode?.()) {
        return of({
          success: false,
          operationType: 'update-node',
          affectedCellIds: [],
          timestamp: Date.now(),
          error: `Node not found: ${nodeId}`,
        });
      }

      const changedProperties = this._applyNodeUpdates(node, updates);

      this.logger.debugComponent('NodeOperationExecutor', 'Node updated successfully', {
        nodeId,
        changedProperties,
        updatesCount: changedProperties.length,
      });

      return of({
        success: true,
        operationType: 'update-node',
        affectedCellIds: [nodeId],
        timestamp: Date.now(),
        metadata: {
          nodeId,
          changedProperties,
        },
      });
    } catch (error) {
      this.logger.error('Failed to update node', { error, operation });

      return of({
        success: false,
        operationType: 'update-node',
        affectedCellIds: [],
        timestamp: Date.now(),
        error: `Failed to update node: ${getErrorMessage(error)}`,
      });
    }
  }

  /**
   * Delete a node with full embedding, edge, and visual cleanup.
   * Delegates to InfraNodeService.removeNode() which handles:
   * - Re-parenting embedded children to grandparent or unembedding
   * - Removing connected edges
   * - Updating port visibility and z-order
   */
  private _deleteNode(
    operation: DeleteNodeOperation,
    context: OperationContext,
  ): Observable<OperationResult> {
    try {
      const { nodeId } = operation;
      const { graph } = context;

      // Find the node
      const node = graph.getCellById(nodeId);
      if (!node || !node.isNode?.()) {
        this.logger.debugComponent(
          'NodeOperationExecutor',
          'Node not found for deletion, treating as success',
          { nodeId },
        );
        return of({
          success: true,
          operationType: 'delete-node',
          affectedCellIds: [],
          timestamp: Date.now(),
          metadata: {
            nodeId,
            connectedEdgesCount: 0,
          },
        });
      }

      // Capture metadata before deletion
      const connectedEdges = graph.getConnectedEdges(node) || [];
      const connectedEdgeIds = connectedEdges.map(edge => edge.id);
      const children = node.getChildren?.() || [];
      const childNodeIds = children.filter(c => c.isNode?.()).map(c => c.id);

      const nodeData = {
        id: node.id,
        shape: node.shape,
        position: node.isNode?.() ? node.getPosition() : { x: 0, y: 0 },
        size: node.isNode?.() ? node.getSize() : { width: 0, height: 0 },
        attrs: node.getAttrs(),
        data: node.getData(),
      };

      // Delegate to InfraNodeService for proper embedding/edge/visual cleanup.
      // suppressHistory: nothing is recorded or auto-laid-out during the removal;
      // completing this operation records all of it as one entry.
      const success = this.nodeService.removeNode(graph, nodeId, {
        suppressHistory: true,
      });

      if (!success) {
        return of({
          success: false,
          operationType: 'delete-node',
          affectedCellIds: [],
          timestamp: Date.now(),
          error: `InfraNodeService.removeNode failed for node: ${nodeId}`,
        });
      }

      this.logger.debugComponent('NodeOperationExecutor', 'Node deleted successfully', {
        nodeId,
        connectedEdgesCount: connectedEdgeIds.length,
        unembeddedChildCount: childNodeIds.length,
      });

      return of({
        success: true,
        operationType: 'delete-node',
        affectedCellIds: [nodeId, ...connectedEdgeIds, ...childNodeIds],
        timestamp: Date.now(),
        metadata: {
          nodeId,
          connectedEdgesCount: connectedEdgeIds.length,
          deletedNodeData: nodeData,
          deletedEdgeIds: connectedEdgeIds,
          unembeddedChildIds: childNodeIds,
        },
      });
    } catch (error) {
      this.logger.error('Failed to delete node', { error, operation });

      return of({
        success: false,
        operationType: 'delete-node',
        affectedCellIds: [],
        timestamp: Date.now(),
        error: `Failed to delete node: ${getErrorMessage(error)}`,
      });
    }
  }

  /**
   * Apply updates to a node and return the list of changed property names.
   */
  private _applyNodeUpdates(node: any, updates: Partial<NodeData>): string[] {
    const changed: string[] = [];

    if (updates.position && node.isNode?.()) {
      node.setPosition(updates.position.x, updates.position.y);
      changed.push('position');
    }

    if (updates.size && node.isNode?.()) {
      node.setSize(updates.size.width, updates.size.height);
      changed.push('size');
    }

    if (updates.label !== undefined) {
      node.setAttrByPath('text/text', updates.label);
      changed.push('label');
    }

    if (updates.style?.['fill']) {
      node.setAttrByPath('body/fill', updates.style['fill']);
      changed.push('fill');
    }
    if (updates.style?.['stroke']) {
      node.setAttrByPath('body/stroke', updates.style['stroke']);
      changed.push('stroke');
    }

    if (updates.properties) {
      // X6 setData() deep-merges by default and cannot delete keys, so we
      // compute the full target data locally and pass { overwrite: true }.
      if ('data' in updates.properties) {
        node.setData(updates.properties['data'], { overwrite: true });
      } else {
        const currentData = node.getData() || {};
        const merged: Record<string, unknown> = { ...currentData };
        for (const [k, v] of Object.entries(updates.properties)) {
          if (v === null || v === undefined) {
            delete merged[k];
          } else {
            merged[k] = v;
          }
        }
        node.setData(merged, { overwrite: true });
      }
      changed.push('properties');
    }

    return changed;
  }
}
