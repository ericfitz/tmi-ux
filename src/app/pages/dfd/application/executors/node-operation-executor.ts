/**
 * NodeOperationExecutor - Handles all node-related graph operations
 *
 * This executor is responsible for:
 * - Creating new nodes with proper styling and configuration
 * - Updating existing nodes with validation
 * - Deleting nodes and handling connected edges
 * - Providing undo/redo data for history tracking
 */

import { Observable, of, throwError } from 'rxjs';
import { Graph } from '@antv/x6';

import { LoggerService } from '../../../../core/services/logger.service';
import { InfraNodeService } from '../../infrastructure/services/infra-node.service';
import { DFD_STYLING, DFD_STYLING_HELPERS } from '../../constants/styling-constants';
import { NodeInfo } from '../../domain/value-objects/node-info';
import { getX6ShapeForNodeType } from '../../infrastructure/adapters/infra-x6-shape-definitions';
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
import { Cell } from '../../../../core/types/websocket-message.types';
import { extractPortsForSave } from '../../utils/cell-extraction.util';
import { normalizeCell } from '../../utils/cell-normalization.util';
import { getErrorMessage } from '@app/shared/utils/http-error.utils';

// SEM@91e600a4c7ac4e20f0bacb847902b678566401a1: executor that handles create, update, and delete node operations on the diagram graph
export class NodeOperationExecutor implements OperationExecutor {
  readonly priority = 100; // Standard priority for node operations

  // SEM@ffa374dd1c9de88fc1c583a4695e280597118d74: register logger and node service dependencies for NodeOperationExecutor (pure)
  constructor(
    private readonly logger: LoggerService,
    private readonly nodeService: InfraNodeService,
  ) {}

  // SEM@00558ec66867848e260e04954f555ab98f64f0e4: check whether an operation is a create-, update-, or delete-node type (pure)
  canExecute(operation: GraphOperation): boolean {
    return (
      operation.type === 'create-node' ||
      operation.type === 'update-node' ||
      operation.type === 'delete-node'
    );
  }

  // SEM@b9478a782fe203a4c5d4c0b9c744a0fb140c1b68: dispatch a node operation to the appropriate create, update, or delete handler (mutates shared state)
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
   * Create a new node on the graph
   */
  // SEM@199afb71dcd141f16d7dad3caaa1b7a3d6c17ce5: add a new node to the graph, applying defaults and capturing state for history (mutates shared state)
  private _createNode(
    operation: CreateNodeOperation,
    context: OperationContext,
  ): Observable<OperationResult> {
    try {
      const { nodeData } = operation;
      const { graph } = context;

      // Validate required fields (before applying defaults)
      const validationError = this._validateNodeData(nodeData);
      if (validationError) {
        return throwError(() => new Error(`Node validation failed: ${validationError}`));
      }

      // Generate node ID if not provided
      const nodeId = nodeData.id || this._generateNodeId();

      // Check if this is a retroactive operation (node already exists)
      const existingNode = graph.getCellById(nodeId);
      const isRetroactive = operation.metadata?.['retroactive'] === true;

      if (existingNode && isRetroactive) {
        // Node already exists (created by X6 or user interaction), just capture state for history
        this.logger.debugComponent(
          'NodeOperationExecutor',
          'Retroactive node creation - node already exists, capturing state',
          {
            nodeId,
          },
        );

        const currentState = this._captureCellState(graph, nodeId);

        return of({
          success: true,
          operationType: 'create-node',
          affectedCellIds: [nodeId],
          timestamp: Date.now(),
          previousState: [], // No previous state for create
          currentState: currentState ? [currentState] : [],
          metadata: {
            nodeId,
            nodeType: nodeData.nodeType,
            position: nodeData.position,
            size: nodeData.size,
            retroactive: true,
          },
        });
      }

      // Normal node creation (not retroactive)
      if (existingNode) {
        const error = `Node already exists: ${nodeId}`;
        this.logger.warn(error);
        return of({
          success: false,
          operationType: 'create-node',
          affectedCellIds: [],
          timestamp: Date.now(),
          error,
        });
      }

      // Apply default values for missing properties
      const finalNodeData = this._applyNodeDefaults(nodeData);

      // Create node configuration for X6
      const nodeConfig = this._buildNodeConfig(nodeId, finalNodeData);

      // Add node to graph
      const addedNode = graph.addNode(nodeConfig);

      // Use the actual node ID from the added node (in case the graph modifies it)
      const actualNodeId = addedNode.id || nodeId;

      // Apply CSS classes if specified
      if (finalNodeData.style?.['cssClass']) {
        // Note: addCssClass method might not exist on X6 nodes, skip for now
        // addedNode.addCssClass(finalNodeData.style['cssClass']);
      }

      // Capture current state for history
      const currentState = this._captureCellState(graph, actualNodeId);

      this.logger.debugComponent('NodeOperationExecutor', 'Node created successfully', {
        nodeId: actualNodeId,
        nodeType: finalNodeData.nodeType,
        position: finalNodeData.position,
      });

      return of({
        success: true,
        operationType: 'create-node',
        affectedCellIds: [actualNodeId],
        timestamp: Date.now(),
        previousState: [], // No previous state for create operation
        currentState: currentState ? [currentState] : [],
        metadata: {
          nodeId: actualNodeId,
          nodeType: finalNodeData.nodeType,
          position: finalNodeData.position,
          size: finalNodeData.size,
        },
      });
    } catch (error) {
      this.logger.error('Failed to create node', { error, operation });

      return of({
        success: false,
        operationType: 'create-node',
        affectedCellIds: [],
        timestamp: Date.now(),
        error: `Failed to create node: ${getErrorMessage(error)}`,
      });
    }
  }

  /**
   * Update an existing node
   */
  // SEM@199afb71dcd141f16d7dad3caaa1b7a3d6c17ce5: apply property updates to an existing node, capturing before/after state for history (mutates shared state)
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

      // Use pre-captured state from metadata if available (for label changes where
      // the graph has already been updated before the operation runs), otherwise
      // capture from the current graph state
      const previousState = operation.metadata?.['previousCellState']
        ? (operation.metadata['previousCellState'] as Cell)
        : this._captureCellState(graph, nodeId);

      const changedProperties = this._applyNodeUpdates(node, updates);

      // Capture current state after all changes
      const currentState = this._captureCellState(graph, nodeId);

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
        previousState: previousState ? [previousState] : [],
        currentState: currentState ? [currentState] : [],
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
  // SEM@199afb71dcd141f16d7dad3caaa1b7a3d6c17ce5: delete a node with cascaded edge and embedding cleanup via InfraNodeService (mutates shared state)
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

      // Capture previous state (node + connected edges + children) before deletion
      const previousState = this._captureCascadedState(graph, nodeId);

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
      // suppressHistory: true because the caller (remote handler) manages history.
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
        previousState,
        currentState: [],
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
   * Generate a unique node ID
   */
  // SEM@00558ec66867848e260e04954f555ab98f64f0e4: produce a unique node ID from timestamp and random suffix (pure)
  private _generateNodeId(): string {
    return `node-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  }

  /**
   * Apply default values to node data
   */
  // SEM@af94667f5b68eaf19e4360c54ef03fcdd8395695: fill missing node data fields with type-appropriate defaults and DFD styling (pure)
  private _applyNodeDefaults(nodeData: NodeData): NodeData {
    // Get node-type-specific default dimensions
    const defaultSize = this._getDefaultSizeForNodeType(nodeData.nodeType);
    const defaultLabel = this._getDefaultLabelForNodeType(nodeData.nodeType);

    return {
      nodeType: nodeData.nodeType,
      id: nodeData.id,
      position: nodeData.position || { x: 100, y: 100 },
      size: nodeData.size || defaultSize,
      label: nodeData.label || defaultLabel,
      style: {
        fill: DFD_STYLING.NODES.FILL,
        stroke: DFD_STYLING.NODES.STROKE,
        strokeWidth: DFD_STYLING.NODES.STROKE_WIDTH,
        fontSize: DFD_STYLING.DEFAULT_FONT_SIZE,
        textColor: DFD_STYLING.NODES.LABEL_TEXT_COLOR,
        ...nodeData.style,
      },
      properties: nodeData.properties || {},
    };
  }

  /**
   * Build X6 node configuration
   */
  // SEM@e5ece2b788db1f1a17ccf71d0c23c1585b5606ba: build an X6 node config from NodeData, preferring full attrs when available (pure)
  private _buildNodeConfig(nodeId: string, nodeData: NodeData): any {
    // Check if style contains full X6 attrs (from history/undo-redo)
    // If it has nested objects with body/text (or legacy label), it's the full attrs structure
    const hasFullAttrs =
      nodeData.style &&
      (nodeData.style['body'] || nodeData.style['text'] || nodeData.style['label']);

    // Check if properties contains full cell.data (from history/undo-redo)
    // Properties from history will have the full data structure stored
    const hasFullData = nodeData.properties && nodeData.properties['data'];

    const config = {
      id: nodeId,
      shape: this._getShapeForNodeType(nodeData.nodeType),
      x: nodeData.position!.x,
      y: nodeData.position!.y,
      width: nodeData.size!.width,
      height: nodeData.size!.height,
      // Use full attrs if available (from history), otherwise build from individual properties
      attrs: hasFullAttrs
        ? nodeData.style
        : {
            body: {
              fill: nodeData.style!['fill'],
              stroke: nodeData.style!['stroke'],
              strokeWidth: nodeData.style!['strokeWidth'],
            },
            text: {
              text: nodeData.label,
              fontSize: nodeData.style!['fontSize'],
              fill: nodeData.style!['textColor'],
            },
          },
      // Use full data if available (from history), otherwise build from nodeType and properties
      data: hasFullData
        ? nodeData.properties['data']
        : {
            nodeType: nodeData.nodeType,
            ...nodeData.properties,
          },
    };

    return config;
  }

  /**
   * Get X6 shape name for node type
   */
  // SEM@4f06868b91bbd81b35d37dff471b38d7389c9609: map a node type string to its X6 shape name (pure)
  private _getShapeForNodeType(nodeType: string): string {
    // Use the centralized shape mapping function that handles all custom shapes
    return getX6ShapeForNodeType(nodeType);
  }

  /**
   * Get default size for node type to match InfraNodeService dimensions
   */
  // SEM@752e6f045fbd196342e35c47ffee2398495149be: return default width and height dimensions for a node type (pure)
  private _getDefaultSizeForNodeType(nodeType: string): { width: number; height: number } {
    return DFD_STYLING_HELPERS.getDefaultDimensions(
      nodeType as 'actor' | 'process' | 'store' | 'security-boundary' | 'text-box',
    );
  }

  /**
   * Get default label for node type
   */
  // SEM@e19c6684da148f53fab89e000721a9721f83d6d2: return the default label text for a node type (pure)
  private _getDefaultLabelForNodeType(nodeType: string): string {
    return NodeInfo.getDefaultLabel(nodeType);
  }

  /**
   * Apply updates to a node and return the list of changed property names.
   */
  // SEM@91e600a4c7ac4e20f0bacb847902b678566401a1: apply partial NodeData updates to an X6 node and return changed property names (mutates shared state)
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

    if (updates.style) {
      this._applyNodeStyleUpdates(node, updates.style, changed);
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

  /**
   * Apply individual style property updates to a node.
   */
  // SEM@618b8d0249e05a55c21a5669e27afa77b21d0145: apply individual style properties to an X6 node's attrs and record changed keys (mutates shared state)
  private _applyNodeStyleUpdates(node: any, style: Record<string, any>, changed: string[]): void {
    if (style['fill']) {
      node.setAttrByPath('body/fill', style['fill']);
      changed.push('fill');
    }
    if (style['stroke']) {
      node.setAttrByPath('body/stroke', style['stroke']);
      changed.push('stroke');
    }
    if (style['strokeWidth'] !== undefined) {
      node.setAttrByPath('body/strokeWidth', style['strokeWidth']);
      changed.push('strokeWidth');
    }
    if (style['fontSize'] !== undefined) {
      node.setAttrByPath('text/fontSize', style['fontSize']);
      changed.push('fontSize');
    }
    if (style['textColor']) {
      node.setAttrByPath('text/fill', style['textColor']);
      changed.push('textColor');
    }
  }

  /**
   * Validate node data for required fields
   */
  // SEM@00558ec66867848e260e04954f555ab98f64f0e4: validate NodeData required fields; return error message or null (pure)
  private _validateNodeData(nodeData: NodeData): string | null {
    if (!nodeData.nodeType) {
      return 'nodeType is required';
    }

    // Check if position was explicitly set to undefined (invalid) vs not provided at all (valid, use defaults)
    if (
      Object.prototype.hasOwnProperty.call(nodeData, 'position') &&
      nodeData.position === undefined
    ) {
      return 'position is required';
    }

    if (
      nodeData.position &&
      (nodeData.position.x === undefined || nodeData.position.y === undefined)
    ) {
      return 'position must have x and y coordinates';
    }

    if (nodeData.size && (nodeData.size.width <= 0 || nodeData.size.height <= 0)) {
      return 'size must have positive width and height';
    }

    return null; // No validation errors
  }

  /**
   * Capture the current state of a node for history tracking
   */
  // SEM@ffa374dd1c9de88fc1c583a4695e280597118d74: snapshot a node's current graph state for history tracking (reads graph state)
  private _captureCellState(graph: Graph, nodeId: string): Cell | null {
    const node = graph.getCellById(nodeId);
    if (!node || !node.isNode?.()) {
      return null;
    }

    const typedNode = node;
    const attrs = typedNode.getAttrs();

    const parent = typedNode.getParent?.();
    const cellData: Cell = {
      id: typedNode.id,
      shape: typedNode.shape,
      position: typedNode.getPosition(),
      size: typedNode.getSize(),
      attrs: attrs,
      ports: extractPortsForSave(typedNode),
      data: typedNode.getData(),
      visible: typedNode.isVisible?.(),
      zIndex: typedNode.getZIndex(),
      parent: parent?.isNode?.() ? parent.id : undefined,
    };

    return normalizeCell(cellData);
  }

  /**
   * Capture state for a node, its connected edges, and direct embedded children.
   * Children state is captured so undo can restore embedding relationships.
   * Uses normalizeCell to ensure consistency with persistence filtering.
   */
  // SEM@ffa374dd1c9de88fc1c583a4695e280597118d74: snapshot a node plus its connected edges and embedded children for undo history (reads graph state)
  private _captureCascadedState(graph: Graph, nodeId: string): Cell[] {
    const states: Cell[] = [];

    // Capture the node itself
    const nodeState = this._captureCellState(graph, nodeId);
    if (nodeState) {
      states.push(nodeState);
    }

    // Capture connected edges and embedded children
    const node = graph.getCellById(nodeId);
    if (node && node.isNode?.()) {
      const connectedEdges = graph.getConnectedEdges(node) || [];
      connectedEdges.forEach(edge => {
        const edgeCellData: Cell = {
          id: edge.id,
          shape: edge.shape,
          source: edge.getSource(),
          target: edge.getTarget(),
          vertices: edge.getVertices?.() || [],
          attrs: edge.getAttrs(),
          label: edge.getAttrByPath('label/text'),
          zIndex: edge.getZIndex(),
        };

        states.push(normalizeCell(edgeCellData));
      });

      // Capture direct children state (for undo to restore embeddings)
      const children = node.getChildren?.() || [];
      children.forEach(child => {
        if (child.isNode?.()) {
          const childState = this._captureCellState(graph, child.id);
          if (childState) {
            states.push(childState);
          }
        }
      });
    }

    return states;
  }
}
