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
import { InfraX6EmbeddingAdapter } from '../infrastructure/adapters/infra-x6-embedding.adapter';
import { InfraX6GraphAdapter } from '../infrastructure/adapters/infra-x6-graph.adapter';
import { InfraX6ZOrderAdapter } from '../infrastructure/adapters/infra-x6-z-order.adapter';
import { InfraEdgeService } from '../infrastructure/services/infra-edge.service';
import { InfraEmbeddingService } from '../infrastructure/services/infra-embedding.service';
import { InfraPortStateService } from '../infrastructure/services/infra-port-state.service';
import { InfraX6CoreOperationsService } from '../infrastructure/services/infra-x6-core-operations.service';
import { InfraNodeService } from '../infrastructure/services/infra-node.service';
import { LayoutCell } from '../types/layout-cell.types';
import { DfdStylingService } from '../presentation/services/dfd-styling.service';
import { GraphOperation, OperationContext } from '../types/graph-operation.types';
import { captureCellForHistory } from '../utils/cell-extraction.util';
import { normalizeCells } from '../utils/cell-normalization.util';
import { AppDfdFacade } from './facades/app-dfd.facade';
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
  let facade: AppDfdFacade;
  let node: Node;
  let edge: Edge;

  beforeEach(() => {
    registerCustomShapes();
    container = document.createElement('div');
    document.body.appendChild(container);
    graph = new Graph({ container, width: 800, height: 600 });
    const logger = createTypedMockLoggerService();
    const stateManager = new AppOperationStateManager();
    const coreOps = new InfraX6CoreOperationsService(logger);
    const ports$ = partialMock<InfraPortStateService>({ updateNodePortVisibility: vi.fn() });
    const nodeService = new InfraNodeService(
      logger,
      partialMock({}),
      partialMock({}),
      partialMock<InfraX6ZOrderAdapter>({
        applyEmbeddingZIndexes: vi.fn(),
        applyUnembeddingZIndex: vi.fn(),
        updateConnectedEdgesZOrder: vi.fn(),
      }),
      partialMock<InfraX6EmbeddingAdapter>({ updateAllEmbeddingAppearances: vi.fn() }),
      partialMock({}),
      partialMock({}),
      new InfraEdgeService(logger, ports$, coreOps, stateManager),
      ports$,
      stateManager,
      coreOps,
    );
    manager = new AppGraphOperationManager(logger, nodeService);
    facade = new AppDfdFacade(
      logger,
      partialMock<InfraX6GraphAdapter>({
        getGraph: () => graph,
        updateAllPortVisibility: vi.fn(),
      }),
      partialMock({}),
      partialMock({}),
      nodeService,
      partialMock({}),
      partialMock({}),
      stateManager,
      new InfraEmbeddingService(logger),
      manager,
      partialMock({}),
    );
    history = new AppHistoryService(
      logger,
      manager,
      partialMock<AppStateService>({ setApplyingUndoRedo: vi.fn() }),
      stateManager,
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

    // Snapshots omit the connector; the edge must still come back curved.
    await firstValueFrom(history.undo());
    expect((graph.getCellById('e') as Edge).getConnector()).toEqual({ name: 'smooth' });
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
      node.setPortProp(portId, 'attrs/circle/style/visibility', 'visible');
      node.setPortProp(portId, 'label', { text: 'in', position: { name: 'outside' } });
      return { ...op(), metadata: { previousCellState } };
    });
    // Snapshots omit port visibility; restoring one must not show every port.
    expect(node.prop('ports/groups/top/attrs/circle/style/visibility')).toBe('hidden');
    expect(node.getPorts()[0].attrs?.['circle']?.['style']).toEqual({ visibility: 'visible' });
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

  describe('deletion', () => {
    let box: Node;

    beforeEach(() => {
      box = graph.addNode({ id: 'box', shape: 'security-boundary', width: 500, height: 300 });
      const outer = graph.addNode({ id: 'outer', shape: 'security-boundary' });
      outer.addChild(box);
      box.addChild(node).addChild(graph.getCellById('b')).addChild(edge);
    });

    /** Delete, then check one undo restores everything and one redo deletes it again. */
    async function expectOneStep(ids: string[], left: string[]): Promise<void> {
      const before = snapshot();
      const result = await firstValueFrom(facade.deleteCells(ids.map(id => graph.getCellById(id))));
      expect(result).toEqual({ success: true, deletedCount: ids.length });
      const after = snapshot();
      expect(Object.keys(after).sort()).toEqual(left);
      await firstValueFrom(history.undo());
      expect(snapshot()).toEqual(before);
      expect(history.canUndo()).toBe(false);
      await firstValueFrom(history.redo());
      expect(snapshot()).toEqual(after);
    }

    it('moves the contents of a deleted boundary to its parent', async () => {
      await expectOneStep(['box'], ['a', 'b', 'e', 'outer']);
      expect(
        graph
          .getCellById('outer')
          .getChildren()
          ?.map(c => c.id),
      ).toEqual(['a', 'b']);
    });

    it('keeps the contents of a deleted top-level boundary', async () => {
      await expectOneStep(['outer'], ['a', 'b', 'box', 'e']);
      expect(box.getParent()).toBeNull();
    });

    it('is one step for a boundary, a node in it and the edge between', async () => {
      await expectOneStep(['box', 'a', 'e'], ['b', 'outer']);
    });

    it('restores a node together with its edge', async () => {
      await expectOneStep(['a'], ['b', 'box', 'outer']);
    });
  });
});
