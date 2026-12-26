import { Injectable } from '@angular/core';
import { Graph } from '@antv/x6';
import { Observable, of } from 'rxjs';

import { getErrorMessage } from '@app/shared/utils/http-error.utils';
import { LoggerService } from '../../../../core/services/logger.service';
import { InfraNodeService } from '../../infrastructure/services/infra-node.service';
import {
  GraphOperation,
  OperationContext,
  OperationResult,
  RestoreCellsOperation,
} from '../../types/graph-operation.types';
import { isEdgeShape } from '../../utils/cell-property-filter.util';
import {
  changedCellProperties,
  isEndMissing,
  restoreCell,
  setCellParent,
} from '../../utils/cell-restore.util';
import { BaseOperationExecutor } from './base-operation-executor';

/** Writes whole-cell snapshots to the graph for undo, redo and remote changes. */
@Injectable()
export class RestoreCellsExecutor extends BaseOperationExecutor {
  readonly priority = 100;

  constructor(
    logger: LoggerService,
    private readonly nodeService: InfraNodeService,
  ) {
    super(logger);
  }

  canExecute(operation: GraphOperation): boolean {
    return operation.type === 'restore-cells';
  }

  execute(operation: GraphOperation, context: OperationContext): Observable<OperationResult> {
    const { cells, replacedCells } = operation as RestoreCellsOperation;
    const { graph } = context;
    try {
      const removedIds = this._removeCells(graph, cells, replacedCells);

      const replaced = new Map(replacedCells.map(cell => [cell.id, cell]));
      const targets = cells.map(cell => {
        const other = replaced.get(cell.id);
        return other && graph.getCellById(cell.id) ? changedCellProperties(cell, other) : cell;
      });
      // Edges need their nodes, and parents need every node.
      const nodes = targets.filter(cell => !isEdgeShape(cell.shape));
      const edges = targets.filter(cell => isEdgeShape(cell.shape));
      for (const cell of [...nodes, ...edges]) {
        // Failing would leave the step on the undo stack, blocking every older one
        if (operation.source === 'undo-redo' && isEndMissing(graph, cell)) {
          this.logger.warn('Not restoring an edge whose end is gone', { cellId: cell.id });
          continue;
        }
        restoreCell(graph, cell);
      }
      for (const cell of nodes) {
        if (!('parent' in cell)) continue;
        const parentId = (cell['parent'] as string | null | undefined) ?? null;
        if (!setCellParent(graph, cell.id, parentId)) {
          this.logger.warn('Ignoring invalid parent', { cellId: cell.id, parentId });
        }
      }
      return of(this.createSuccessResult(operation, [...removedIds, ...cells.map(c => c.id)]));
    } catch (error) {
      const message = `Failed to restore cells: ${getErrorMessage(error)}`;
      this.logger.error(message, { operationId: operation.id, error });
      return of(this.createFailureResult(operation, message));
    }
  }

  /** Remove the cells that exist only in the state being replaced, edges first. */
  private _removeCells(
    graph: Graph,
    cells: RestoreCellsOperation['cells'],
    replacedCells: RestoreCellsOperation['replacedCells'],
  ): string[] {
    const kept = new Set(cells.map(cell => cell.id));
    const removed = replacedCells.map(cell => cell.id).filter(id => !kept.has(id));
    const removedEdges = removed.filter(id => graph.getCellById(id)?.isEdge());
    const removedNodes = removed.filter(id => graph.getCellById(id)?.isNode());
    removedEdges.forEach(id => graph.removeEdge(id));
    for (const id of removedNodes) {
      if (!this.nodeService.removeNode(graph, id, { suppressHistory: true })) {
        throw new Error(`Node ${id} could not be removed`);
      }
    }
    return [...removedEdges, ...removedNodes];
  }
}
