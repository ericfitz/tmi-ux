/**
 * Undo and redo must restore every cell exactly, whatever the edit was. These
 * tests drive the real operation manager, history and styling services against a
 * real X6 graph, and compare whole snapshots instead of the property edited.
 */
import '@angular/compiler';

import { Edge, Graph, Node } from '@antv/x6';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { partialMock } from '@testing/partial-mock';
import { createTypedMockLoggerService } from '../../../../testing/mocks';
import { registerCustomShapes } from '../infrastructure/adapters/infra-x6-shape-definitions';
import { InfraNodeConfigurationService } from '../infrastructure/services/infra-node-configuration.service';
import { InfraNodeService } from '../infrastructure/services/infra-node.service';
import { LayoutCell } from '../types/layout-cell.types';
import { DfdStylingService } from '../presentation/services/dfd-styling.service';
import { GraphOperation, OperationContext } from '../types/graph-operation.types';
import { captureCellForHistory } from '../utils/cell-extraction.util';
import { normalizeCells } from '../utils/cell-normalization.util';
import { AppGraphOperationManager } from './services/app-graph-operation-manager.service';
import { AppHistoryService } from './services/app-history.service';
import { AppOperationStateManager } from './services/app-operation-state-manager.service';
import { AppStateService } from './services/app-state.service';

describe('undo/redo round trip', () => {
  let graph: Graph;
  let container: HTMLElement;
  let manager: AppGraphOperationManager;
  let history: AppHistoryService;
  let context: OperationContext;
  let node: Node;
  let edge: Edge;

  beforeEach(() => {
    registerCustomShapes();
    container = document.createElement('div');
    document.body.appendChild(container);
    graph = new Graph({ container, width: 800, height: 600 });
    const logger = createTypedMockLoggerService();
    manager = new AppGraphOperationManager(logger, partialMock<InfraNodeService>({}));
    history = new AppHistoryService(
      logger,
      manager,
      partialMock<AppStateService>({ setApplyingUndoRedo: vi.fn() }),
      new AppOperationStateManager(),
    );
    context = {
      graph,
      diagramId: 'd',
      threatModelId: 'tm',
      providerId: 'p',
      isCollaborating: false,
      permissions: [],
    };
    history.initialize(context, 'd', 'tm');
    manager.operationCompleted$.subscribe(({ operation, result }) => {
      if (!operation.includeInHistory || !result.success) return;
      history.addHistoryEntry({
        id: operation.id,
        timestamp: 0,
        operationType: 'change-properties',
        description: '',
        cells: normalizeCells(result.currentState ?? []),
        previousCells: normalizeCells(result.previousState ?? []),
      });
    });

    const ports = new InfraNodeConfigurationService().getNodePorts('process');
    const attrs = { text: { text: 'Label' } };
    node = graph.addNode({
      id: 'a',
      shape: 'process',
      x: 10,
      y: 20,
      width: 80,
      height: 60,
      ports,
      attrs,
    });
    graph.addNode({ id: 'b', shape: 'store', x: 300, y: 20, width: 80, height: 60, ports, attrs });
    edge = graph.addEdge({
      id: 'e',
      shape: 'flow',
      source: { cell: 'a', port: 'right' },
      target: { cell: 'b', port: 'left' },
      vertices: [{ x: 200, y: 200 }],
      labels: [{ position: 0.5, attrs: { text: { text: 'Flow' } } }],
      data: { _metadata: [{ key: 'k', value: 'v' }] },
    });
  });

  afterEach(() => {
    graph.dispose();
    container.remove();
  });

  const snapshot = (): Record<string, unknown> =>
    Object.fromEntries(
      normalizeCells(graph.getCells().map(cell => captureCellForHistory(cell))).map(cell => [
        cell.id,
        cell,
      ]),
    );

  /** Run an edit, then check undo restores the state before it and redo the state after. */
  async function expectRoundTrip(edit: () => GraphOperation | null): Promise<void> {
    const before = snapshot();
    await firstValueFrom(manager.execute(edit()!, context));
    const after = snapshot();
    expect(after).not.toEqual(before);
    await firstValueFrom(history.undo());
    expect(snapshot()).toEqual(before);
    await firstValueFrom(history.redo());
    expect(snapshot()).toEqual(after);
  }

  const styling = new DfdStylingService();
  const asLayout = (cell: unknown): LayoutCell => cell as LayoutCell;

  it.each([
    ['fillColor', '#ff0000'],
    ['strokeColor', '#00ff00'],
    ['fillOpacity', 0.4],
    ['labelPosition', 'top-left'],
  ] as const)('restores a node %s change', async (property, value) => {
    await expectRoundTrip(() =>
      styling.applyNodeStyleChange(asLayout(node), { property, value, applicableCellIds: ['a'] }),
    );
  });

  it('restores an edge color change', async () => {
    await expectRoundTrip(() =>
      styling.applyEdgeStyleChange(asLayout(edge), {
        property: 'strokeColor',
        value: '#ff0000',
        applicableCellIds: ['e'],
      }),
    );
  });

  it('restores cleared formatting', async () => {
    node.setAttrByPath('body/fill', '#123456');
    node.setData({ customStyles: true, customFill: true });
    await expectRoundTrip(() => styling.clearCustomFormatting(asLayout(node)));
  });

  it('restores a deleted edge with its bend, color, label and data', async () => {
    edge.setAttrByPath('line/stroke', '#ff0000');
    await expectRoundTrip(
      () =>
        ({
          id: 'op',
          type: 'delete-edge',
          source: 'user-interaction',
          priority: 'normal',
          timestamp: 0,
          edgeId: 'e',
          includeInHistory: true,
        }) as GraphOperation,
    );
  });

  it('restores a port label change', async () => {
    const op = (): GraphOperation =>
      ({
        id: 'op',
        type: 'update-node',
        source: 'user-interaction',
        priority: 'normal',
        timestamp: 0,
        nodeId: 'a',
        updates: {},
        includeInHistory: true,
      }) as GraphOperation;
    await expectRoundTrip(() => {
      const previousCellState = captureCellForHistory(node);
      const portId = node.getPorts()[0].id!;
      node.setPortProp(portId, 'label', { text: 'in', position: { name: 'outside' } });
      return { ...op(), metadata: { previousCellState } };
    });
  });

  it('restores a cleared parent and leaves later changes to other properties alone', async () => {
    const parent = graph.getCellById('b') as Node;
    const previousCellState = captureCellForHistory(node);
    parent.addChild(node);
    await firstValueFrom(
      manager.execute(
        {
          id: 'op',
          type: 'update-node',
          source: 'user-interaction',
          priority: 'normal',
          timestamp: 0,
          nodeId: 'a',
          updates: {},
          metadata: { previousCellState },
          includeInHistory: true,
        } as GraphOperation,
        context,
      ),
    );
    node.setData({ _metadata: [{ key: 'later', value: '1' }] });

    await firstValueFrom(history.undo());
    expect(node.getParent()).toBeNull();
    expect(node.getData()._metadata).toEqual([{ key: 'later', value: '1' }]);
    await firstValueFrom(history.redo());
    expect(node.getParent()?.id).toBe('b');
  });
});
