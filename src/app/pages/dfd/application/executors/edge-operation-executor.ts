/**
 * Executor for edge-related operations (create, update, delete)
 */

import { Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { Graph } from '@antv/x6';

import { LoggerService } from '../../../../core/services/logger.service';
import { DFD_STYLING } from '../../constants/styling-constants';
import { BaseOperationExecutor } from './base-operation-executor';
import {
  GraphOperation,
  OperationResult,
  OperationContext,
  CreateEdgeOperation,
  UpdateEdgeOperation,
  EdgeUpdates,
  DeleteEdgeOperation,
} from '../../types/graph-operation.types';

@Injectable()
export class EdgeOperationExecutor extends BaseOperationExecutor {
  readonly priority = 100;

  constructor(logger: LoggerService) {
    super(logger);
  }

  canExecute(operation: GraphOperation): boolean {
    return ['create-edge', 'update-edge', 'delete-edge'].includes(operation.type);
  }

  execute(operation: GraphOperation, context: OperationContext): Observable<OperationResult> {
    this.logOperationStart(operation);

    return this.validateGraph(context.graph, operation).pipe(
      switchMap(_graph => {
        switch (operation.type) {
          case 'create-edge': {
            return this.executeCreateEdge(operation as CreateEdgeOperation, context);
          }
          case 'update-edge': {
            return this.executeUpdateEdge(operation as UpdateEdgeOperation, context);
          }
          case 'delete-edge': {
            return this.executeDeleteEdge(operation as DeleteEdgeOperation, context);
          }
          default: {
            const error = `Unsupported operation type: ${operation.type}`;
            this.logger.error(error, { operationId: operation.id });
            return of(this.createFailureResult(operation, error));
          }
        }
      }),
      map(result => {
        this.logOperationComplete(operation, result);
        return result;
      }),
    );
  }

  /**
   * Record an edge that X6 drag-connect has already added: completing the
   * operation is what puts it in history.
   */
  private executeCreateEdge(
    operation: CreateEdgeOperation,
    context: OperationContext,
  ): Observable<OperationResult> {
    const { edgeInfo, sourceNodeId, targetNodeId } = operation;
    const edgeId = edgeInfo.id;

    if (operation.metadata?.['retroactive'] !== true || !this.getEdge(context.graph, edgeId)) {
      return of(this.createFailureResult(operation, `No edge to record: ${edgeId}`));
    }

    return of(
      this.createSuccessResult(operation, [edgeId], { edgeId, sourceNodeId, targetNodeId }),
    );
  }

  private executeUpdateEdge(
    operation: UpdateEdgeOperation,
    context: OperationContext,
  ): Observable<OperationResult> {
    try {
      const graph = context.graph;
      const { edgeId, updates } = operation;

      const edge = this.getEdge(graph, edgeId);
      if (!edge) {
        return of(this.createFailureResult(operation, `Edge not found: ${edgeId}`));
      }

      // Apply updates and collect changed property names
      const endpointError = this._applyEdgeUpdates(graph, edge, updates, operation);
      if (endpointError) {
        return of(endpointError);
      }

      const changedProperties = this._collectChangedProperties(updates);

      this.logger.debugComponent('EdgeOperationExecutor', 'Edge updated successfully', {
        edgeId,
        changedProperties,
      });

      return of(
        this.createSuccessResult(operation, [edgeId], {
          edgeId,
          changedProperties,
          updates,
        }),
      );
    } catch (error) {
      const errorMessage = `Failed to update edge: ${String(error)}`;
      this.logger.error(errorMessage, {
        operationId: operation.id,
        edgeId: operation.edgeId,
        error,
      });
      return of(this.createFailureResult(operation, errorMessage, [operation.edgeId]));
    }
  }

  /**
   * Apply all update fields to an edge. Returns a failure result if an endpoint
   * node is not found, or null on success.
   */
  private _applyEdgeUpdates(
    graph: Graph,
    edge: any,
    updates: EdgeUpdates,
    operation: UpdateEdgeOperation,
  ): OperationResult | null {
    // Handle singular label string (from facade label changes)
    if (updates.label !== undefined) {
      edge.setLabels([
        {
          position: 0.5,
          attrs: {
            text: {
              text: updates.label,
              fontSize: DFD_STYLING.DEFAULT_FONT_SIZE,
              fill: DFD_STYLING.EDGES.LABEL_TEXT_COLOR,
              fontFamily: DFD_STYLING.TEXT_FONT_FAMILY,
              textAnchor: 'middle',
              dominantBaseline: 'middle',
            },
          },
        },
      ]);
    }

    if (updates.style?.stroke) {
      edge.setAttrByPath('line/stroke', updates.style.stroke);
    }

    // Handle endpoint updates (may fail if a referenced node is not found)
    const sourceError = this._applyEndpointUpdate(graph, edge, operation, 'source', updates);
    if (sourceError) {
      return sourceError;
    }
    const targetError = this._applyEndpointUpdate(graph, edge, operation, 'target', updates);
    if (targetError) {
      return targetError;
    }

    // Handle data properties
    if (updates.properties) {
      // X6 setData() deep-merges by default, which never shortens arrays (e.g.
      // removing a metadata entry). Compute the full target data locally and
      // pass { overwrite: true }, as the node executor does.
      const currentData = edge.getData() || {};
      const merged: Record<string, unknown> = { ...currentData };
      for (const [k, v] of Object.entries(updates.properties)) {
        if (v === null || v === undefined) {
          delete merged[k];
        } else {
          merged[k] = v;
        }
      }
      edge.setData(merged, { overwrite: true });
    }

    return null;
  }

  /**
   * Apply a single endpoint (source or target) reassignment to an edge. Returns
   * a failure result if the referenced node is not found, or null otherwise
   * (including when the endpoint is not being updated).
   */
  private _applyEndpointUpdate(
    graph: Graph,
    edge: any,
    operation: UpdateEdgeOperation,
    endpoint: 'source' | 'target',
    updates: EdgeUpdates,
  ): OperationResult | null {
    const terminal = updates[endpoint];
    if (!terminal) {
      return null;
    }

    const { cell, port } = terminal;
    if (!this.getNode(graph, cell)) {
      return this.createFailureResult(operation, `New ${endpoint} node not found: ${cell}`);
    }

    const current = endpoint === 'source' ? edge.getSource() : edge.getTarget();
    const newTerminal = { cell, port: port ?? current.port };
    if (endpoint === 'source') {
      edge.setSource(newTerminal);
    } else {
      edge.setTarget(newTerminal);
    }

    return null;
  }

  /**
   * Collect names of changed properties from an updates object.
   */
  private _collectChangedProperties(updates: EdgeUpdates): string[] {
    const changed: string[] = [];

    if (updates.label !== undefined) changed.push('label');
    if (updates.style?.stroke) changed.push('stroke');
    if (updates.source) changed.push('source');
    if (updates.target) changed.push('target');
    if (updates.properties) changed.push('properties');

    return changed;
  }

  private executeDeleteEdge(
    operation: DeleteEdgeOperation,
    context: OperationContext,
  ): Observable<OperationResult> {
    try {
      const graph = context.graph;
      const { edgeId } = operation;

      const edge = this.getEdge(graph, edgeId);
      if (!edge) {
        // Edge already doesn't exist - consider this success
        this.logger.debugComponent('EdgeOperationExecutor', 'Edge already deleted or not found', {
          edgeId,
        });
        return of(this.createSuccessResult(operation, []));
      }

      const source = edge.getSource();
      const target = edge.getTarget();

      // Remove the edge
      graph.removeEdge(edge);

      this.logger.debugComponent('EdgeOperationExecutor', 'Edge deleted successfully', { edgeId });

      return of(
        this.createSuccessResult(operation, [edgeId], {
          edgeId,
          sourceNodeId: typeof source === 'object' ? (source as any).cell : source,
          targetNodeId: typeof target === 'object' ? (target as any).cell : target,
        }),
      );
    } catch (error) {
      const errorMessage = `Failed to delete edge: ${String(error)}`;
      this.logger.error(errorMessage, {
        operationId: operation.id,
        edgeId: operation.edgeId,
        error,
      });
      return of(this.createFailureResult(operation, errorMessage, [operation.edgeId]));
    }
  }
}
