/**
 * The cells the WebSocket strategy broadcasts must have the same shape the REST save
 * produces for the same graph cells. Unlike the main strategy spec, this one feeds the
 * real executor history snapshots through the real (unmocked) normalization.
 */

import '@angular/compiler';

import { Graph, Model } from '@antv/x6';
import { Subject, of } from 'rxjs';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

import { LoggerService } from '../../../../core/services/logger.service';
import { WebSocketAdapter } from '../../../../core/services/websocket.adapter';
import { Cell, CellOperation } from '../../../../core/types/websocket-message.types';
import { InfraWebsocketCollaborationAdapter } from '../adapters/infra-websocket-collaboration.adapter';
import { AppHistoryService } from '../../application/services/app-history.service';
import { EdgeOperationExecutor } from '../../application/executors/edge-operation-executor';
import { NodeOperationExecutor } from '../../application/executors/node-operation-executor';
import { InfraNodeService } from '../services/infra-node.service';
import { HistoryOperationEvent } from '../../types/history.types';
import { extractCellsFromGraph } from '../../utils/cell-extraction.util';
import { normalizeCells } from '../../utils/cell-normalization.util';
import { sanitizeCellForApi } from '../../utils/cell-property-filter.util';
import { WebSocketPersistenceStrategy } from './infra-websocket-persistence.strategy';
import { createMockLoggerService } from '@testing/mocks';
import { partialMock } from '@testing/partial-mock';

// The executors' history capture methods are private; the test exercises them directly.
interface PrivateCapture {
  _captureCellState: (graph: Graph, id: string) => Cell | null;
  _captureEdgeState: (graph: Graph, id: string) => Cell | null;
}

describe('WebSocketPersistenceStrategy wire shape vs REST save', () => {
  let model: Model;
  let graph: Graph;
  let logger: LoggerService;
  let strategy: WebSocketPersistenceStrategy;
  let historyOperation$: Subject<HistoryOperationEvent>;
  let sendDiagramOperation: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // A bare Model has the full cell API without rendering views (jsdom cannot render SVG attrs).
    model = new Model();
    graph = {
      getCells: () => model.getCells(),
      getCellById: (id: string) => model.getCell(id),
      getConnectedEdges: (n: Parameters<Model['getConnectedEdges']>[0]) =>
        model.getConnectedEdges(n),
    } as unknown as Graph;
    logger = createMockLoggerService();
    historyOperation$ = new Subject<HistoryOperationEvent>();
    sendDiagramOperation = vi.fn().mockReturnValue(of(undefined));
    strategy = new WebSocketPersistenceStrategy(
      logger,
      partialMock<WebSocketAdapter>({ isConnected: true }),
      partialMock<InfraWebsocketCollaborationAdapter>({ sendDiagramOperation }),
      partialMock<AppHistoryService>({ historyOperation$ }),
    );
  });

  afterEach(() => {
    strategy.ngOnDestroy();
    model.dispose();
  });

  it('sends executor-shaped node and edge snapshots exactly as the REST save, without warnings', async () => {
    const group = (position: string): Record<string, unknown> => ({
      position,
      attrs: { circle: { r: 5, magnet: true, style: { visibility: 'hidden' } } },
    });
    const node = model.addNode({
      id: 'n1',
      shape: 'rect',
      x: 10,
      y: 20,
      width: 80,
      height: 40,
      attrs: {
        body: { fill: '#fff', stroke: '#000' },
        text: { text: 'Proc' },
        top: { fill: '#eee' },
        icon: { href: 'x.svg' },
        lockBadge: { visibility: 'hidden' },
      },
      ports: {
        groups: { top: group('top'), bottom: group('bottom') },
        items: [
          { id: 'p-top', group: 'top' },
          { id: 'p-bottom', group: 'bottom' },
        ],
      },
      data: { _metadata: [{ key: 'k', value: 'v' }] },
    });
    model.addNode({ id: 'n2', shape: 'rect', x: 200, y: 20, width: 80, height: 40 });
    const edge = model.addEdge({
      id: 'e1',
      source: { cell: 'n1', port: 'p-top' },
      target: { cell: 'n2' },
      attrs: { line: { stroke: '#333' } },
      labels: [{ attrs: { text: { text: 'flow' } }, position: 0.5 }],
    });

    const nodeExecutor = new NodeOperationExecutor(logger, partialMock<InfraNodeService>({}));
    const edgeExecutor = new EdgeOperationExecutor(logger);
    const snapshots = [
      (nodeExecutor as unknown as PrivateCapture)._captureCellState(graph, node.id),
      (edgeExecutor as unknown as PrivateCapture)._captureEdgeState(graph, edge.id),
    ].filter((c): c is Cell => c !== null);

    const rest = normalizeCells(extractCellsFromGraph(graph)).map(c => sanitizeCellForApi(c));
    const restById = new Map(rest.map(c => [c.id, JSON.parse(JSON.stringify(c))]));

    historyOperation$.next({
      operationType: 'add',
      entry: {
        id: 'h1',
        timestamp: Date.now(),
        operationType: 'add-node',
        description: 'test',
        cells: snapshots,
        previousCells: [],
      },
      success: true,
      timestamp: Date.now(),
    });
    await vi.waitFor(() => {
      expect(sendDiagramOperation).toHaveBeenCalled();
    });

    const ops: CellOperation[] = JSON.parse(JSON.stringify(sendDiagramOperation.mock.calls[0][0]));
    expect(ops).toHaveLength(2);
    for (const op of ops) {
      expect(op.operation).toBe('add');
      expect(op.data).toEqual(restById.get(op.id));
    }
    expect(ops.find(o => o.id === 'n1')?.data?.['ports']).toHaveProperty('groups');
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
