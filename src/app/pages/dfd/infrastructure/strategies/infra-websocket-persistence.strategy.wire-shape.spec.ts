/**
 * The cells the WebSocket strategy broadcasts must have the same shape the REST save
 * produces for the same graph cells. Unlike the main strategy spec, this one feeds the
 * real history snapshots through the real (unmocked) normalization.
 */

import '@angular/compiler';

import { Graph, Model } from '@antv/x6';
import { Subject, of } from 'rxjs';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

import { LoggerService } from '../../../../core/services/logger.service';
import { DfdCollaborationService } from '../../../../core/services/dfd-collaboration.service';
import { WebSocketAdapter } from '../../../../core/services/websocket.adapter';
import { Cell, CellOperation } from '../../../../core/types/websocket-message.types';
import { InfraWebsocketCollaborationAdapter } from '../adapters/infra-websocket-collaboration.adapter';
import { AppHistoryService } from '../../application/services/app-history.service';
import { HistoryOperationEvent } from '../../types/history.types';
import { captureCellForHistory, extractCellsFromGraph } from '../../utils/cell-extraction.util';
import { normalizeCell, normalizeCells } from '../../utils/cell-normalization.util';
import { validateAndFixParentChildRelationships } from '../../utils/cell-relationship-validation.util';
import { sanitizeCellForApi } from '../../utils/cell-property-filter.util';
import { WebSocketPersistenceStrategy } from './infra-websocket-persistence.strategy';
import { createMockLoggerService } from '@testing/mocks';
import { partialMock } from '@testing/partial-mock';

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
    } as unknown as Graph;
    logger = createMockLoggerService();
    historyOperation$ = new Subject<HistoryOperationEvent>();
    sendDiagramOperation = vi.fn().mockReturnValue(of(undefined));
    strategy = new WebSocketPersistenceStrategy(
      logger,
      partialMock<WebSocketAdapter>({ isConnected: true }),
      partialMock<InfraWebsocketCollaborationAdapter>({ sendDiagramOperation }),
      partialMock<AppHistoryService>({ historyOperation$ }),
      partialMock<DfdCollaborationService>({ leavingSession$: new Subject<void>() }),
    );
  });

  afterEach(() => {
    strategy.ngOnDestroy();
    model.dispose();
  });

  const portGroup = (position: string): Record<string, unknown> => ({
    position,
    attrs: { circle: { r: 5, magnet: true, style: { visibility: 'hidden' } } },
  });

  /** Broadcast the history snapshots of the given cell ids and return the sent ops. */
  async function broadcastSnapshots(ids: string[]): Promise<CellOperation[]> {
    const snapshots = ids.map(id => normalizeCell(captureCellForHistory(model.getCell(id))));
    await emitAdd(snapshots);
    return JSON.parse(JSON.stringify(sendDiagramOperation.mock.calls[0][0]));
  }

  async function emitAdd(cells: Cell[], previousCells: Cell[] = []): Promise<void> {
    historyOperation$.next({
      operationType: 'add',
      entry: {
        id: 'h1',
        timestamp: Date.now(),
        operationType: 'add-node',
        description: 'test',
        cells,
        previousCells,
      },
      success: true,
      timestamp: Date.now(),
    });
    await vi.waitFor(() => {
      expect(sendDiagramOperation).toHaveBeenCalled();
    });
  }

  function restShape(): Map<string, unknown> {
    const rest = normalizeCells(extractCellsFromGraph(graph)).map(c => sanitizeCellForApi(c));
    return new Map(rest.map(c => [c.id, JSON.parse(JSON.stringify(c))]));
  }

  it('sends history-shaped node and edge snapshots exactly as the REST save, without warnings', async () => {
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
        groups: { top: portGroup('top'), bottom: portGroup('bottom') },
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

    const ops = await broadcastSnapshots([node.id, edge.id]);
    const restById = restShape();
    expect(ops).toHaveLength(2);
    for (const op of ops) {
      expect(op.operation).toBe('add');
      expect(op.data).toEqual(restById.get(op.id));
    }
    expect(ops.find(o => o.id === 'n1')?.data?.['ports']).toHaveProperty('groups');
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('matches the REST save for a node without a text attr and an edge with a non-spec selector', async () => {
    model.addNode({ id: 'a', shape: 'rect', x: 0, y: 0, width: 10, height: 10 });
    model.addNode({
      id: 'b',
      shape: 'rect',
      x: 50,
      y: 0,
      width: 10,
      height: 10,
      attrs: { body: { fill: '#abc' } },
    });
    model.addEdge({
      id: 'e',
      source: { cell: 'a' },
      target: { cell: 'b' },
      attrs: { line: { stroke: '#111' }, wrap: { fill: 'red' } },
    });

    const ops = await broadcastSnapshots(['a', 'b', 'e']);
    const restById = restShape();
    expect(ops).toHaveLength(3);
    for (const op of ops) {
      expect(op.data).toEqual(restById.get(op.id));
    }
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('matches the REST save for an embedded node and its parent', async () => {
    const parent = model.addNode({
      id: 'p',
      shape: 'rect',
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      attrs: { body: { fill: '#eee' } },
    });
    const child = model.addNode({
      id: 'c',
      shape: 'rect',
      x: 10,
      y: 10,
      width: 20,
      height: 20,
      attrs: { body: { fill: '#fff' } },
    });
    parent.addChild(child);

    const ops = await broadcastSnapshots(['p', 'c']);
    const restById = restShape();
    const sentChild = ops.find(o => o.id === 'c')?.data;
    expect(sentChild?.['parent']).toBe('p');
    expect(sentChild).toEqual(restById.get('c'));
    expect(logger.warn).not.toHaveBeenCalled();
  });

  // A collaborator's drag sends the node only. A list of children saved before it would
  // be out of date, and would put the node back into the container on the next load.
  it('keeps a node out of the container it was dragged out of in a session', () => {
    const box = model.addNode({ id: 'box', shape: 'rect' });
    const node = model.addNode({ id: 'a', shape: 'rect' });
    box.embed(node);
    const stored = new Map(normalizeCells(extractCellsFromGraph(graph)).map(c => [c.id, c]));
    expect(stored.get('a')?.['parent']).toBe('box');

    box.unembed(node);
    stored.set('a', normalizeCell(captureCellForHistory(node)));

    const { cells } = validateAndFixParentChildRelationships([...stored.values()], logger);
    expect(cells.find(c => c.id === 'a')?.['parent']).toBeFalsy();
  });

  it('sends a partial drag cell exactly as given, adding no data, attrs or ports', async () => {
    const previous: Cell = {
      id: 'n1',
      shape: 'process',
      position: { x: 0, y: 0 },
      size: { width: 5, height: 5 },
    };
    const current: Cell = {
      id: 'n1',
      shape: 'process',
      position: { x: 9, y: 9 },
      size: { width: 5, height: 5 },
    };

    await emitAdd([current], [previous]);

    const ops: CellOperation[] = JSON.parse(JSON.stringify(sendDiagramOperation.mock.calls[0][0]));
    expect(ops).toHaveLength(1);
    expect(ops[0].operation).toBe('update');
    expect(ops[0].data).toEqual(current);
    expect(Object.keys(ops[0].data ?? {}).sort()).toEqual(['id', 'position', 'shape', 'size']);
  });
});
