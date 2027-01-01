/**
 * Undo and redo must restore every cell exactly, whatever the edit was. These
 * tests drive the real operation manager, history and styling services against a
 * real X6 graph, and compare whole snapshots instead of the property edited.
 */
import '@angular/compiler';
import '../../../../testing/x6-jsdom';

import { CellView, Clipboard, Dom, Edge, Graph, Node, NodeView } from '@antv/x6';
import { firstValueFrom, of, Subject, Subscription } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { partialMock } from '@testing/partial-mock';
import { createTypedMockLoggerService } from '../../../../testing/mocks';
import { registerCustomShapes } from '../infrastructure/adapters/infra-x6-shape-definitions';
import { InfraNodeConfigurationService } from '../infrastructure/services/infra-node-configuration.service';
import { InfraX6EmbeddingAdapter } from '../infrastructure/adapters/infra-x6-embedding.adapter';
import { InfraX6GraphAdapter } from '../infrastructure/adapters/infra-x6-graph.adapter';
import { InfraX6SelectionAdapter } from '../infrastructure/adapters/infra-x6-selection.adapter';
import { InfraX6ZOrderAdapter } from '../infrastructure/adapters/infra-x6-z-order.adapter';
import { InfraEdgeQueryService } from '../infrastructure/services/infra-edge-query.service';
import { InfraEdgeService } from '../infrastructure/services/infra-edge.service';
import { InfraEmbeddingService } from '../infrastructure/services/infra-embedding.service';
import { InfraPortStateService } from '../infrastructure/services/infra-port-state.service';
import { InfraX6CoreOperationsService } from '../infrastructure/services/infra-x6-core-operations.service';
import { InfraNodeService } from '../infrastructure/services/infra-node.service';
import { LayoutCell } from '../types/layout-cell.types';
import { InfraWebsocketCollaborationAdapter } from '../infrastructure/adapters/infra-websocket-collaboration.adapter';
import { WebSocketPersistenceStrategy } from '../infrastructure/strategies/infra-websocket-persistence.strategy';
import { WebSocketAdapter } from '../../../core/services/websocket.adapter';
import { AuthService } from '../../../auth/services/auth.service';
import { DfdCollaborationService } from '../../../core/services/dfd-collaboration.service';
import { Cell, CellOperation } from '../../../core/types/websocket-message.types';
import { DfdComponent } from '../presentation/components/dfd.component';
import { DfdStylingService } from '../presentation/services/dfd-styling.service';
import { GraphOperation, OperationContext, OperationSource } from '../types/graph-operation.types';
import { HistoryEntry } from '../types/history.types';
import { captureCellForHistory } from '../utils/cell-extraction.util';
import { normalizeCells } from '../utils/cell-normalization.util';
import { AppDfdFacade } from './facades/app-dfd.facade';
import { AppPendingSavesService } from './services/app-pending-saves.service';
import { AppDfdOrchestrator } from './services/app-dfd-orchestrator.service';
import { AppDiagramLoadingService } from './services/app-diagram-loading.service';
import { AppDiagramService } from './services/app-diagram.service';
import { AppEdgeService } from './services/app-edge.service';
import { AppPersistenceCoordinator } from './services/app-persistence-coordinator.service';
import { AppRemoteOperationHandler } from './services/app-remote-operation-handler.service';
import { AppGraphOperationManager } from './services/app-graph-operation-manager.service';
import { AppHistoryService } from './services/app-history.service';
import { AppOperationStateManager } from './services/app-operation-state-manager.service';
import { AppStateService } from './services/app-state.service';
import { AppDiagramResyncService } from './services/app-diagram-resync.service';
import { AppOperationRejectionHandler } from './services/app-operation-rejection-handler.service';
import { UiPresenterCoordinatorService } from '../presentation/services/ui-presenter-coordinator.service';
import { DfdIconService } from '../presentation/services/dfd-icon.service';
import { InfraVisualEffectsService } from '../infrastructure/services/infra-visual-effects.service';
import { InfraDfdWebsocketAdapter } from '../infrastructure/adapters/infra-dfd-websocket.adapter';
import { DfdStateStore } from '../state/dfd.state';

function updateNode(
  nodeId = 'a',
  source: OperationSource = 'user-interaction',
  updates: object = {},
): GraphOperation {
  return {
    id: `op-${nodeId}`,
    type: 'update-node',
    source,
    priority: 'normal',
    timestamp: 0,
    nodeId,
    updates,
  } as GraphOperation;
}
import { setCellParent } from '../utils/cell-restore.util';

describe('undo/redo round trip', () => {
  let graph: Graph;
  let container: HTMLElement;
  let manager: AppGraphOperationManager;
  let history: AppHistoryService;
  let context: OperationContext;
  let facade: AppDfdFacade;
  let node: Node;
  let edge: Edge;
  let orchestrator: AppDfdOrchestrator;
  let stateManager: AppOperationStateManager;
  let nodeService: InfraNodeService;
  let appState: AppStateService;
  let remote$: Subject<{ operations: CellOperation[] }>;
  let stateSync$: Subject<{ diagram_id: string; update_vector: null; cells: unknown[] }>;
  let loadCells: ReturnType<typeof vi.fn>;
  let save: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    registerCustomShapes();
    container = document.createElement('div');
    document.body.appendChild(container);
    graph = new Graph({ container, width: 800, height: 600 });
    const logger = createTypedMockLoggerService();
    stateManager = new AppOperationStateManager();
    const flags = { isApplyingRemoteChange: false, isApplyingUndoRedo: false };
    remote$ = new Subject();
    stateSync$ = new Subject();
    appState = partialMock<AppStateService>({
      getCurrentState: () => flags as ReturnType<AppStateService['getCurrentState']>,
      setApplyingRemoteChange: (value: boolean) => void (flags.isApplyingRemoteChange = value),
      setApplyingUndoRedo: (value: boolean) => void (flags.isApplyingUndoRedo = value),
      setReadOnly: (value: boolean) => void Object.assign(flags, { readOnly: value }),
      initialize: vi.fn(),
      applyBatchedOperationsEvents$: remote$,
      triggerResyncEvents$: new Subject<void>(),
      diagramStateSyncEvents$: stateSync$,
    });
    const coreOps = new InfraX6CoreOperationsService(logger);
    const ports$ = partialMock<InfraPortStateService>({ updateNodePortVisibility: vi.fn() });
    nodeService = new InfraNodeService(
      logger,
      partialMock({}),
      partialMock({}),
      partialMock<InfraX6ZOrderAdapter>({
        applyEmbeddingZIndexes: vi.fn(),
        applyUnembeddingZIndex: vi.fn(),
        updateConnectedEdgesZOrder: vi.fn(),
      }),
      partialMock<InfraX6EmbeddingAdapter>({ updateAllEmbeddingAppearances: vi.fn() }),
      new InfraNodeConfigurationService(),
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
      partialMock<InfraX6SelectionAdapter>({ sanitizePastedCells: vi.fn() }),
      partialMock({}),
      nodeService,
      partialMock({}),
      partialMock({}),
      new InfraEmbeddingService(logger),
      manager,
      appState,
    );
    history = new AppHistoryService(logger, manager, appState);
    context = {
      graph,
      diagramId: 'd',
      threatModelId: 'tm',
      providerId: 'p',
      isCollaborating: false,
      permissions: [],
    };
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

    const graphAdapter = partialMock<InfraX6GraphAdapter>({
      clearAllVisualEffects: vi.fn(),
      updateAllEmbeddingAppearances: vi.fn(),
      recalculateZOrder: vi.fn(),
      updateAllPortVisibility: vi.fn(),
    });
    graph.zoomToFit = vi.fn();
    loadCells = vi.fn(() => ({ failedCellIds: [] }));
    const loading = new AppDiagramLoadingService(
      logger,
      partialMock({}),
      partialMock<AppDiagramService>({ loadDiagramCellsBatch: loadCells }),
      stateManager,
      history,
      appState,
      new InfraEmbeddingService(logger),
      partialMock<DfdIconService>({ applyIconsOnLoad: vi.fn() }),
    );
    const portState = new InfraPortStateService(new InfraEdgeQueryService(logger), logger);
    portState.setHistoryCoordinator(stateManager);
    const remoteHandler = new AppRemoteOperationHandler(
      logger,
      appState,
      manager,
      stateManager,
      partialMock<InfraVisualEffectsService>({
        applyCreationHighlight: vi.fn(),
        showUserLabel: vi.fn(),
      }),
      partialMock<DfdIconService>({ refreshCellDecorations: vi.fn() }),
      partialMock<InfraX6EmbeddingAdapter>({ updateAllEmbeddingAppearances: vi.fn() }),
      new InfraNodeConfigurationService(),
      history,
      portState,
    );
    // The graph is built above, not loaded
    vi.spyOn(loading, 'isDiagramLoaded', 'get').mockReturnValue(true);
    save = vi.fn(() => of({ success: true }));
    orchestrator = new AppDfdOrchestrator(
      logger,
      partialMock<AuthService>({ providerId: 'p' }),
      partialMock<DfdCollaborationService>({ isCollaborating: () => false }),
      manager,
      partialMock<AppPersistenceCoordinator>({
        save,
        load: vi.fn(() => of({ success: true, data: { cells: [] } })),
      }),
      loading,
      partialMock({}),
      appState,
      partialMock<InfraDfdWebsocketAdapter>({ initialize: vi.fn() }),
      partialMock({}),
      partialMock<AppDfdFacade>({
        getGraph: () => graph,
        initializeGraph: vi.fn(),
        setReadOnlyMode: vi.fn(),
        graphAdapter,
      }),
      remoteHandler,
      history,
      partialMock<UiPresenterCoordinatorService>({ initialize: vi.fn() }),
      partialMock({}),
      partialMock<DfdStateStore>({ updateState: vi.fn() }),
      partialMock<AppDiagramResyncService>({
        initialize: vi.fn(),
        resyncCompleted$: new Subject(),
        supersedeResync: vi.fn(),
      }),
      partialMock<AppOperationRejectionHandler>({ initialize: vi.fn() }),
      new AppPendingSavesService(),
      partialMock({}),
    );
    // joinCollaboration skips the initial load, so the graph built above stays.
    await firstValueFrom(
      orchestrator.initialize({
        diagramId: 'd',
        threatModelId: 'tm',
        containerElement: container,
        readOnly: false,
        autoSaveMode: 'auto',
        joinCollaboration: true,
      }),
    );
  });

  afterEach(() => {
    orchestrator.ngOnDestroy();
    vi.useRealTimers();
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
    history.clear();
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
        }) as GraphOperation,
    );

    // Snapshots omit the connector; the edge must still come back curved.
    await firstValueFrom(history.undo());
    expect((graph.getCellById('e') as Edge).getConnector()).toEqual({ name: 'smooth' });
  });

  it('restores a port label change', async () => {
    await expectRoundTrip(() => {
      const portId = node.getPorts()[0].id!;
      node.setPortProp(portId, 'attrs/circle/style/visibility', 'visible');
      node.setPortProp(portId, 'label', { text: 'in', position: { name: 'outside' } });
      return updateNode();
    });
    // Snapshots omit port visibility; restoring one must not show every port.
    expect(node.prop('ports/groups/top/attrs/circle/style/visibility')).toBe('hidden');
    expect(node.getPorts()[0].attrs?.['circle']?.['style']).toEqual({ visibility: 'visible' });
  });

  it('restores a cleared parent and leaves later changes to other properties alone', async () => {
    const parent = graph.getCellById('b') as Node;
    parent.addChild(node);
    await firstValueFrom(manager.execute(updateNode(), context));
    history.flushPending();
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
      history.clear();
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
          ?.map(c => c.id)
          .sort(),
      ).toEqual(['a', 'b', 'e']);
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

    // Otherwise the bends of the edge stay behind when the boundary is dragged
    it('restores an edge as part of the boundary around both its ends', async () => {
      await firstValueFrom(facade.deleteCells([box, node, graph.getCellById('b')]));
      await firstValueFrom(history.undo());

      expect(graph.getCellById('e').getParent()?.id).toBe('box');
    });

    it('puts an edge from a nested node into the container that holds both ends', () => {
      const b = graph.getCellById('b');
      box.unembed(b);
      box.unembed(edge);
      graph.getCellById('outer').unembed(box);

      setCellParent(graph, 'b', 'outer');
      setCellParent(graph, 'box', 'outer');

      expect(edge.getParent()?.id).toBe('outer');
    });

    it('undoes past an edge whose end is gone for good', async () => {
      const deleteCell = (id: string): Promise<unknown> =>
        firstValueFrom(facade.deleteCells([graph.getCellById(id)]));
      graph.addNode({ id: 'other', shape: 'process', width: 80, height: 60 });
      history.clear();
      await deleteCell('other');
      history.flushPending();
      await deleteCell('e');
      history.applyUnrecorded(() => void graph.removeNode('b'));

      await firstValueFrom(history.undo());
      expect(graph.getCellById('e')).toBeNull();
      await firstValueFrom(history.undo());
      expect(graph.getCellById('other')).toBeTruthy();
    });
  });

  describe('recorded by the orchestrator', () => {
    type SentCell = Cell & { attrs: { body: { fill: string } }; parent?: string };

    const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));
    const press = (target: Element = container): boolean =>
      target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const release = (): boolean =>
      document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    const move = (cell: Node = node): void => void cell.setPosition(50, 90, { ui: true });
    const drag = (change: () => void = move): void => {
      press();
      change();
      release();
    };
    const undo = (): Promise<unknown> => firstValueFrom(orchestrator.undo());
    const redo = (): Promise<unknown> => firstValueFrom(orchestrator.redo());
    const ids = (cells: Cell[]): string[] => cells.map(cell => cell.id).sort();

    /** A completed user operation, as the component's edit sites send one. */
    function complete(
      nodeId = 'a',
      source: OperationSource = 'user-interaction',
      updates: object = {},
    ): void {
      orchestrator.executeOperation(updateNode(nodeId, source, updates)).subscribe();
    }

    /** One entry for the edit, which undo takes back and redo applies again. */
    async function expectOneEntry(edit: () => void): Promise<HistoryEntry> {
      history.clear();
      const before = snapshot();
      edit();
      await settle();
      const after = snapshot();
      expect(after).not.toEqual(before);
      expect(history.getUndoStack()).toHaveLength(1);
      const [entry] = history.getUndoStack();
      await undo();
      await settle();
      expect(snapshot()).toEqual(before);
      expect(history.getUndoStack()).toHaveLength(0);
      await redo();
      await settle();
      expect(snapshot()).toEqual(after);
      expect(history.getUndoStack()).toHaveLength(1);
      return entry;
    }

    /** The component's handlers, on the services of this fixture. */
    function component<T>(fields: object = {}): T {
      return Object.assign(Object.create(DfdComponent.prototype), {
        isReadOnlyMode: false,
        logger: createTypedMockLoggerService(),
        appDfdOrchestrator: orchestrator,
        dfdInfrastructure: facade,
        ...fields,
      }) as T;
    }

    it('records a paste of two nodes and their edge as one entry', async () => {
      graph.use(new Clipboard());
      graph.on('node:added', ({ node: added }) => {
        facade.handleNodeAdded(added, 'd', true).subscribe();
      });
      graph.copy(['a', 'b', 'e'].map(id => graph.getCellById(id)));

      const entry = await expectOneEntry(() => component<{ onPaste(): void }>().onPaste());
      expect(entry.cells).toHaveLength(3);
      expect(entry.previousCells).toEqual([]);
    });

    it('saves an edit made just before the editor is destroyed', () => {
      const comp = component<{ ngOnDestroy(): void }>({
        isReadOnlyMode: true,
        _destroy$: new Subject<void>(),
        _subscriptions: new Subscription(),
        _graphResizeObserver: null,
        _graphResizeFrame: 0,
      });
      move();
      history.record('change-properties', 'Update Node');

      // Angular destroys the services a component provides before the component.
      history.ngOnDestroy();
      comp.ngOnDestroy();

      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0][0].data.nodes).toContainEqual(
        expect.objectContaining({ id: 'a', position: { x: 50, y: 90 } }),
      );
    });

    it('records dragging a container with its children as one entry', async () => {
      const box = graph.addNode({ id: 'box', shape: 'security-boundary', width: 500, height: 300 });
      box.addChild(node);
      box.addChild(graph.getCellById('b'));
      box.addChild(edge);
      const entry = await expectOneEntry(() => drag(() => box.translate(30, 40, { ui: true })));
      expect(ids(entry.cells)).toEqual(['a', 'b', 'box', 'e']);
    });

    it('records a resize from the top-left handle as one entry', async () => {
      const entry = await expectOneEntry(() =>
        drag(() => node.resize(120, 90, { direction: 'top-left' })),
      );
      expect(entry.previousCells[0]).toMatchObject({
        position: { x: 10, y: 20 },
        size: { width: 80, height: 60 },
      });
    });

    it.each([
      ['data-asset', { data_assets: ['asset-1'] }],
      ['metadata', { _metadata: [{ key: 'new', value: 'x' }] }],
    ])('records a %s edit', async (_name, properties) => {
      const entry = await expectOneEntry(() => complete('a', 'user-interaction', { properties }));
      expect(entry.cells).toMatchObject([{ data: properties }]);
    });

    it('records the cells a partly failed deletion did delete', async () => {
      const cells = ['c', 'd'].map(id => graph.addNode({ id, shape: 'process' }));
      history.clear();
      vi.spyOn(nodeService, 'removeNode').mockReturnValueOnce(false);
      const result = await firstValueFrom(facade.deleteCells(cells));
      await settle();
      expect(result.success).toBe(false);
      expect(history.getUndoStack()).toHaveLength(1);
      expect(ids(history.getUndoStack()[0].previousCells)).toEqual(['d']);
    });

    it.each([
      ['from a collaborator', 'remote-collaboration', (): void => {}],
      ['during an undo', 'user-interaction', () => appState.setApplyingUndoRedo(true)],
      ['during a remote change', 'user-interaction', () => appState.setApplyingRemoteChange(true)],
    ] as const)('records nothing for an operation %s', async (_name, source, setUp) => {
      history.clear();
      node.setData({ _metadata: [] }, { overwrite: true });
      setUp();
      complete('a', source);
      await settle();
      expect(history.getUndoStack()).toHaveLength(0);
    });

    it('records a drag that pauses as one entry and one message', () => {
      vi.useFakeTimers();
      const sendDiagramOperation = vi.fn((_operations: CellOperation[]) => of(undefined));
      const strategy = new WebSocketPersistenceStrategy(
        createTypedMockLoggerService(),
        partialMock<WebSocketAdapter>({ isConnected: true }),
        partialMock<InfraWebsocketCollaborationAdapter>({ sendDiagramOperation }),
        history,
        partialMock<DfdCollaborationService>({ leavingSession$: new Subject<void>() }),
      );
      history.clear();

      press();
      node.setPosition(40, 50, { ui: true });
      vi.advanceTimersByTime(1000);
      expect(history.isGestureActive).toBe(true);
      expect(history.getUndoStack()).toHaveLength(0);
      node.setPosition(70, 80, { ui: true });
      release();
      vi.advanceTimersByTime(1000);

      expect(history.getUndoStack()).toHaveLength(1);
      const [entry] = history.getUndoStack();
      expect(entry.previousCells).toMatchObject([{ position: { x: 10, y: 20 } }]);
      expect(entry.cells).toMatchObject([{ position: { x: 70, y: 80 } }]);
      expect(sendDiagramOperation).toHaveBeenCalledTimes(1);
      strategy.ngOnDestroy();
    });

    it('sends an edit made just before leaving a session (#1130)', () => {
      vi.useFakeTimers();
      const sendDiagramOperation = vi.fn((_operations: CellOperation[]) => of(undefined));
      const leavingSession$ = new Subject<void>();
      const strategy = new WebSocketPersistenceStrategy(
        createTypedMockLoggerService(),
        partialMock<WebSocketAdapter>({ isConnected: true }),
        partialMock<InfraWebsocketCollaborationAdapter>({ sendDiagramOperation }),
        history,
        partialMock<DfdCollaborationService>({ leavingSession$ }),
      );
      history.clear();

      press();
      node.setPosition(40, 50, { ui: true });
      release();
      leavingSession$.next();

      expect(sendDiagramOperation).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1000);
      expect(sendDiagramOperation).toHaveBeenCalledTimes(1);
      strategy.ngOnDestroy();
    });

    it('sees a press and a double-click whose events a tool stops', async () => {
      const handle = container.appendChild(document.createElement('div'));
      for (const type of ['mousedown', 'dblclick']) {
        handle.addEventListener(type, event => event.stopPropagation());
      }
      press(handle);
      expect(history.isGestureActive).toBe(true);
      release();
      await settle();

      await expectOneEntry(() => {
        edge.removeVertexAt(0);
        handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      });
    });

    it.each(['touchend', 'touchcancel'])('ends a touch drag on %s', async type => {
      // X6 listens for these too and reads the pointer from the touches.
      const touches = [{ clientX: 0, clientY: 0 }];
      // A lifted finger is in `changedTouches` only.
      const touch = (target: Element, name: string, down: object[]): boolean =>
        target.dispatchEvent(
          Object.assign(new Event(name, { bubbles: true }), {
            changedTouches: touches,
            touches: down,
          }),
        );
      await expectOneEntry(() => {
        touch(container, 'touchstart', touches);
        expect(history.isGestureActive).toBe(true);
        move();
        touch(document.body, type, []);
        expect(history.isGestureActive).toBe(false);
      });
    });

    const mouse = (target: Element, type: string, init: MouseEventInit): boolean =>
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, ...init }));

    it('starts no gesture on a right-button press', () => {
      mouse(container, 'mousedown', { button: 2, buttons: 2 });
      expect(history.isGestureActive).toBe(false);
    });

    it('keeps one gesture while another mouse button is released', async () => {
      const entry = await expectOneEntry(() => {
        press();
        move();
        vi.useFakeTimers();
        mouse(container, 'mousedown', { button: 2, buttons: 3 });
        mouse(container, 'contextmenu', { button: 2, buttons: 3 });
        mouse(document.body, 'mouseup', { button: 2, buttons: 1 });
        vi.runAllTimers();
        vi.useRealTimers();
        node.setPosition(70, 80, { ui: true });
        release();
      });
      expect(entry.cells).toMatchObject([{ position: { x: 70, y: 80 } }]);
    });

    it('keeps one gesture while another finger is still down', async () => {
      const finger = { clientX: 0, clientY: 0 };
      const touch = (target: Element, type: string, touches: object[]): boolean =>
        target.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true }), { changedTouches: [finger], touches }),
        );
      const entry = await expectOneEntry(() => {
        touch(container, 'touchstart', [finger]);
        move();
        vi.useFakeTimers();
        touch(container, 'touchstart', [finger, finger]);
        touch(document.body, 'touchend', [finger]);
        vi.runAllTimers();
        vi.useRealTimers();
        node.setPosition(70, 80, { ui: true });
        touch(document.body, 'touchend', []);
      });
      expect(entry.cells).toMatchObject([{ position: { x: 70, y: 80 } }]);
    });

    it('goes on with a drag when Control and the right button are pressed (#1130)', () => {
      press();
      mouse(container, 'contextmenu', { button: 2, buttons: 3, ctrlKey: true });
      expect(history.isGestureActive).toBe(true);
      release();
    });

    it('keeps undo working after a Control-click whose release a menu swallows', async () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)');
      history.clear();
      drag();
      await settle();
      mouse(container, 'mousedown', { button: 0, buttons: 1, ctrlKey: true });
      mouse(container, 'contextmenu', { button: 0, buttons: 1, ctrlKey: true });
      await undo();
      expect(node.getPosition()).toEqual({ x: 10, y: 20 });
      vi.restoreAllMocks();
    });

    it('changes no port label in read-only mode', () => {
      const before = snapshot();
      component<{ onPortLabelChanged(event: object): void }>({
        isReadOnlyMode: true,
      }).onPortLabelChanged({ nodeId: 'a', portId: 'right', text: 'x', position: 'top' });
      expect(snapshot()).toEqual(before);
    });

    it('records once at the next release when a release is lost', async () => {
      await expectOneEntry(() => {
        press();
        move();
        press();
        release();
      });
    });

    it('ignores undo and redo during a gesture', async () => {
      history.clear();
      drag();
      await settle();
      press();
      expect(await undo()).toMatchObject({ success: true, affectedCellIds: [] });
      expect(node.getPosition()).toEqual({ x: 50, y: 90 });
      release();
      await undo();
      press();
      await redo();
      expect(node.getPosition()).toEqual({ x: 10, y: 20 });
    });

    it('records nothing in read-only mode', async () => {
      history.clear();
      orchestrator.setReadOnly(true);
      press();
      move();
      release();
      manager.execute(updateNode(), context).subscribe();
      await settle();
      expect(history.getUndoStack()).toHaveLength(0);
    });

    it('records an edit that is pending when the user becomes read-only (#1130)', () => {
      history.clear();
      press();
      move();
      release();
      orchestrator.setReadOnly(true);
      expect(history.getUndoStack()).toHaveLength(1);
    });

    it('closes a gesture when the user becomes read-only in the middle of it', () => {
      press();
      orchestrator.setReadOnly(true);
      release();
      expect(history.isGestureActive).toBe(false);
    });

    it('ends the gesture when the window loses focus, which can swallow the release', () => {
      press();
      window.dispatchEvent(new Event('blur'));
      expect(history.isGestureActive).toBe(false);
    });

    it('opens no native menu in the middle of a drag, only outside one', () => {
      const menuPrevented = (): boolean =>
        !mouse(document.body, 'contextmenu', { button: 2, cancelable: true });
      press();
      expect(menuPrevented()).toBe(true);
      release();
      expect(menuPrevented()).toBe(false);
    });

    it('keeps the gesture when focus moves within the page', () => {
      const field = container.appendChild(document.createElement('input'));
      field.focus();
      press();
      field.blur();
      expect(history.isGestureActive).toBe(true);
    });

    it('stops listening once destroyed', async () => {
      history.clear();
      orchestrator.ngOnDestroy();
      press();
      expect(history.isGestureActive).toBe(false);
      move();
      release();
      await settle();
      expect(history.getUndoStack()).toHaveLength(0);
    });

    /** The shipped graph event listeners, on the fixture's graph. */
    function listeningAdapter(): InfraX6GraphAdapter {
      const adapter = Object.assign(Object.create(InfraX6GraphAdapter.prototype), {
        logger: createTypedMockLoggerService(),
        _graph: graph,
        _appStateService: appState,
        _nodeAdded$: new Subject<Node>(),
        _edgeAdded$: new Subject<Edge>(),
        _edgeReconnected$: new Subject(),
        _edgeRemoved$: new Subject(),
        _nodeRemoved$: new Subject(),
        _nodeParentChanged$: new Subject(),
        _historyCoordinator: stateManager,
        _portStateManager: {
          hideUnconnectedPorts: vi.fn(),
          ensureConnectedPortsVisible: vi.fn(),
          onConnectionChange: vi.fn(),
        },
        _zOrderAdapter: zOrder(),
      }) as InfraX6GraphAdapter;
      adapter['_setupEventListeners']();
      return adapter;
    }

    const zOrder = (): InfraX6ZOrderAdapter =>
      partialMock<InfraX6ZOrderAdapter>({
        setEdgeZOrderFromConnectedNodes: vi.fn(),
        recalculateZOrder: vi.fn(),
      });

    it('records a reconnected edge end as one entry', async () => {
      const adapter = listeningAdapter();
      const added = vi.fn();
      const reconnected = vi.fn();
      adapter.edgeAdded$.subscribe(added);
      adapter.edgeReconnected$.subscribe(() => {
        reconnected();
        history.record('change-edge-endpoint', 'Reconnect Edge');
      });

      const entry = await expectOneEntry(() =>
        drag(() => {
          edge.setSource({ x: 5, y: 5 }, { ui: true });
          edge.setSource({ cell: 'b', port: 'right' }, { ui: true });
          graph.trigger('edge:connected', {
            edge,
            isNew: false,
            type: 'source',
            previousCell: node,
            previousPort: 'right',
          });
        }),
      );

      expect(entry.previousCells).toMatchObject([{ source: { cell: 'a', port: 'right' } }]);
      expect(entry.cells).toMatchObject([{ source: { cell: 'b', port: 'right' } }]);
      expect(reconnected).toHaveBeenCalledOnce();
      expect(added).not.toHaveBeenCalled();
    });

    it('records a user embedding and unembedding as one entry each', async () => {
      const changed = vi.fn();
      listeningAdapter().nodeParentChanged$.subscribe(change => {
        changed(change.oldParentId, change.newParentId);
        history.record(change.newParentId ? 'embed-node' : 'unembed-node', 'Update Node');
      });
      const box = graph.addNode({ id: 'box', shape: 'security-boundary', width: 500, height: 300 });

      await expectOneEntry(() => drag(() => void box.insertChild(node, undefined, { ui: true })));
      await expectOneEntry(() => drag(() => void box.unembed(node, { ui: true })));
      box.addChild(node);

      expect(changed.mock.calls).toEqual([
        [null, 'box'],
        ['box', null],
      ]);
    });

    it('takes an edge out of a container that no longer holds both ends (#1130)', () => {
      listeningAdapter();
      const box = graph.addNode({ id: 'box', shape: 'security-boundary', width: 500, height: 300 });
      const other = graph.addNode({ id: 'c', shape: 'process', x: 600, y: 20 });
      const holds = (): boolean => {
        const listed = !!box.getChildren()?.includes(edge);
        expect(edge.getParent() === box).toBe(listed);
        return listed;
      };
      /** Drop node `a` as X6 does at the end of a drag. */
      const drop = (candidateEmbedView: CellView | null): void => {
        const view = graph.findViewByCell(node) as NodeView;
        const event = { type: 'mouseup', clientX: 0, clientY: 0, data: {} } as Dom.MouseUpEvent;
        view.setEventData(event, { moving: true, embedding: true, candidateEmbedView });
        view['stopNodeDragging'](event, 0, 0);
      };
      box.embed(node);
      box.embed(graph.getCellById('b'));
      edge.updateParent();
      expect(holds()).toBe(true);

      edge.setTarget({ cell: other.id });
      edge.updateParent({ ui: true });
      graph.trigger('edge:connected', { edge, isNew: false, type: 'target' });
      expect(holds()).toBe(false);

      edge.setTarget({ cell: 'b' });
      edge.updateParent();
      expect(holds()).toBe(true);
      drop(null);
      expect(holds()).toBe(false);
      drop(graph.findViewByCell(box));
      expect(holds()).toBe(true);
      drop(null);
      expect(holds()).toBe(false);

      setCellParent(graph, 'a', 'box');
      expect(holds()).toBe(true);
      setCellParent(graph, 'a', null);
      expect(holds()).toBe(false);
    });

    it('is in the container of both its ends after a load, so its bends move along (#1130)', () => {
      const logger = createTypedMockLoggerService();
      const ports = new InfraPortStateService(new InfraEdgeQueryService(logger), logger);
      const service = new AppDiagramService(
        logger,
        partialMock({}),
        stateManager,
        ports,
        nodeService,
        new InfraEdgeService(logger, ports, new InfraX6CoreOperationsService(logger), stateManager),
      );
      const at = (id: string, parent?: string): object => ({
        id,
        shape: parent ? 'process' : 'security-boundary',
        position: { x: 10, y: 10 },
        size: { width: 80, height: 60 },
        parent,
      });
      const edgeCell = {
        id: 'e',
        shape: 'flow',
        source: { cell: 'a', port: 'right' },
        target: { cell: 'b', port: 'left' },
        vertices: [{ x: 200, y: 200 }],
      };

      service.loadDiagramCellsBatch(
        [edgeCell, at('a', 'box'), at('b', 'box'), at('box')],
        graph,
        'd',
        new InfraNodeConfigurationService(),
      );

      const box = graph.getCellById('box') as Node;
      const loaded = graph.getCellById('e') as Edge;
      expect(loaded.getParent()).toBe(box);
      box.translate(50, 0);
      expect(loaded.getVertices()).toEqual([{ x: 250, y: 200 }]);
    });

    it('leaves one drawing of a cell that is removed and added again at once (#1130)', async () => {
      listeningAdapter();
      const isDrawn = (): Promise<void> =>
        vi.waitFor(() => {
          const view = graph.findViewByCell(graph.getCellById('b'));
          expect(container.contains(view!.container)).toBe(true);
        });
      await isDrawn();

      const json = graph.getCellById('b').toJSON();
      graph.removeCell('b');
      graph.addNode(json as never);
      await isDrawn();

      expect(container.querySelectorAll('[data-cell-id="b"]')).toHaveLength(1);
    });

    it('records bending a straight edge as one entry', async () => {
      edge.setVertices([]);
      const tool = { ui: true, toolId: 'vertices' };

      const entry = await expectOneEntry(() =>
        drag(() => {
          edge.insertVertex({ x: 100, y: 20 }, 0, tool);
          edge.setVertexAt(0, { x: 100, y: 90 }, tool);
        }),
      );

      expect(entry.previousCells).toMatchObject([{ vertices: [] }]);
    });

    it('records a drawn edge as one add-edge entry', async () => {
      const adapter = listeningAdapter();
      const edgeService = new AppEdgeService(
        createTypedMockLoggerService(),
        partialMock({}),
        zOrder(),
        partialMock({}),
        partialMock({}),
        stateManager,
        manager,
        appState,
      );
      adapter.edgeAdded$.subscribe(added =>
        edgeService.handleEdgeAdded(added, graph, 'd', true).subscribe(),
      );
      history.clear();

      // X6 reports the connection from its own release handler, after ours.
      press();
      const added = graph.addEdge({
        id: 'e2',
        shape: 'flow',
        source: { cell: 'b', port: 'right' },
        target: { cell: 'a', port: 'left' },
      });
      release();
      graph.trigger('edge:connected', { edge: added, isNew: true });
      await settle();

      expect(history.getUndoStack().map(entry => entry.operationType)).toEqual(['add-edge']);
    });

    describe('collaborators', () => {
      const batch = (...operations: CellOperation[]): void => remote$.next({ operations });

      /** The cell as a collaborator who has not seen the local drag sends it. */
      function update(id: string, change: (data: SentCell) => void): CellOperation {
        const data = structuredClone(snapshot()[id]) as SentCell;
        change(data);
        return { id, operation: 'update', data };
      }

      beforeEach(() => {
        const box = graph.addNode({
          id: 'box',
          shape: 'security-boundary',
          width: 500,
          height: 300,
        });
        box.addChild(node);
        history.clear();
      });

      it.each([
        ['recolors', (data: SentCell) => (data['attrs'].body.fill = '#ff0000')],
        ['unembeds', (data: SentCell) => delete data['parent']],
      ])('keeps the change when one %s the dragged node', async (_name, change) => {
        const operation = update('a', change);
        press();
        node.setPosition(30, 40, { ui: true });
        batch(operation);
        const theirs = structuredClone(snapshot()['a']) as Record<string, unknown>;
        move();
        release();
        await settle();

        expect(history.getUndoStack()).toHaveLength(1);
        await undo();
        expect(snapshot()['a']).toEqual({ ...theirs, position: { x: 10, y: 20 } });
      });

      it('keeps an edge inside the container both its ends are put in', () => {
        batch(update('b', data => (data['parent'] = 'box')));
        expect(graph.getCellById('e').getParent()?.id).toBe('box');
      });

      it('shows the ports of an edge that one adds and hides them when it goes', () => {
        const visibility = (): unknown =>
          (node.getPort('top')?.attrs?.['circle']?.['style'] as { visibility?: string } | undefined)
            ?.visibility;
        const data = {
          ...(structuredClone(snapshot()['e']) as SentCell),
          id: 'theirs',
          source: { cell: 'a', port: 'top' },
        } as unknown as SentCell;

        batch({ id: 'theirs', operation: 'add', data });
        expect(visibility()).toBe('visible');
        batch({
          id: 'theirs',
          operation: 'update',
          data: { ...data, source: { cell: 'a', port: 'bottom' } },
        });
        expect(visibility()).toBe('hidden');
      });

      it('keeps the ports when an update has none', () => {
        const count = node.getPorts().length;
        batch(update('a', data => (data['ports'] = { groups: {} })));
        expect(count).toBeGreaterThan(0);
        expect(node.getPorts()).toHaveLength(count);
      });

      it.each([
        ['the dragged node', 'a'],
        ['the other end of its edge', 'b'],
      ])('does not revive %s when one deletes it', async (_name, removed) => {
        press();
        move();
        batch({ id: removed, operation: 'remove' });
        release();
        await settle();

        const stack = history.getUndoStack();
        const recorded = stack.flatMap(e => ids([...e.cells, ...e.previousCells]));
        expect(recorded).not.toContain(removed);
        expect(recorded).not.toContain('e');
        expect(stack).toHaveLength(removed === 'a' ? 0 : 1);
      });

      it('keeps the request of an edit made during a drag they interrupt', async () => {
        const theirs = update('b', data => (data['attrs'].body.fill = '#ff0000'));
        press();
        move();
        complete();
        batch(theirs);
        await settle();
        expect(history.getUndoStack()).toHaveLength(0);
        release();
        await settle();

        expect(history.getUndoStack().map(e => [e.operationId, e.description])).toEqual([
          ['op-a', 'Update Node'],
        ]);
      });
    });

    describe('loads and remote changes', () => {
      const addRemote = (): void =>
        remote$.next({
          operations: [
            {
              id: 'r',
              operation: 'add',
              data: {
                id: 'r',
                shape: 'process',
                position: { x: 1, y: 2 },
                size: { width: 80, height: 60 },
              },
            },
          ],
        });
      const addLoaded = (): { failedCellIds: string[] } => {
        graph.addNode({ id: 'loaded', shape: 'process', width: 80, height: 60 });
        return { failedCellIds: [] };
      };

      it.each([
        ['a remote batch', (): void => addRemote()],
        [
          'a load',
          (): void => {
            loadCells.mockImplementation(addLoaded);
            orchestrator.loadDiagram(true).subscribe();
          },
        ],
        [
          'a collaboration state sync',
          (): void => {
            loadCells.mockImplementation(addLoaded);
            stateSync$.next({ diagram_id: 'd', update_vector: null, cells: [] });
          },
        ],
      ])('records only the next edit after %s', async (_name, arrive) => {
        history.clear();
        arrive();
        await settle();
        expect(history.getUndoStack()).toHaveLength(0);
        const target = graph.getNodes()[0];
        drag(() => move(target));
        await settle();
        expect(history.getUndoStack().map(e => ids([...e.cells, ...e.previousCells]))).toEqual([
          [target.id, target.id],
        ]);
      });

      it('has nothing to record after a load that throws', async () => {
        loadCells.mockImplementation(() => {
          throw new Error('bad cell');
        });
        await expect(firstValueFrom(orchestrator.loadDiagram(true))).rejects.toThrow('bad cell');
        expect(graph.getCells()).toHaveLength(0);
        drag(() => undefined);
        await settle();
        expect(history.getUndoStack()).toHaveLength(0);
      });
    });
  });
});
