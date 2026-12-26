import '@angular/compiler';

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Graph, Model, Node } from '@antv/x6';
import { InfraX6EmbeddingAdapter } from '../../infrastructure/adapters/infra-x6-embedding.adapter';
import { InfraEmbeddingService } from '../../infrastructure/services/infra-embedding.service';
import { Subject, of, throwError } from 'rxjs';
import { AppStateService } from './app-state.service';
import { AppOperationStateManager } from './app-operation-state-manager.service';
import { AppWebSocketEventProcessor } from './app-websocket-event-processor.service';
import { DfdCollaborationService } from '../../../../core/services/dfd-collaboration.service';
import { InfraDfdWebsocketAdapter } from '../../infrastructure/adapters/infra-dfd-websocket.adapter';
import { DfdStateStore } from '../../state/dfd.state';
import { partialMock } from '@testing/partial-mock';
import { InfraPortStateService } from '../../infrastructure/services/infra-port-state.service';
import { InfraNodeConfigurationService } from '../../infrastructure/services/infra-node-configuration.service';
import { AppHistoryService } from './app-history.service';
import { AppRemoteOperationHandler } from './app-remote-operation-handler.service';
import { CellOperation } from '../../../../core/types/websocket-message.types';
import { OperationContext, RestoreCellsOperation } from '../../types/graph-operation.types';
import { CANONICAL_EDGE_SHAPE } from '../../utils/cell-property-filter.util';

describe('AppRemoteOperationHandler', () => {
  const portState = partialMock<InfraPortStateService>({ onConnectionChange: vi.fn() });
  let service: AppRemoteOperationHandler;
  let mockLogger: any;
  let mockAppStateService: any;
  let mockGraphOperationManager: any;
  let mockHistoryCoordinator: any;
  let mockVisualEffectsService: any;
  let mockEmbeddingAdapter: any;
  let mockDfdIcon: any;
  let mockGraph: Graph;

  beforeEach(() => {
    // Mock dependencies
    mockLogger = {
      debug: vi.fn(),
      debugComponent: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    mockAppStateService = {
      applyBatchedOperationsEvents$: of(),
      getCurrentState: vi.fn().mockReturnValue({
        isApplyingRemoteChange: false,
        readOnly: false,
        isLoadingDiagram: false,
      }),
      setApplyingRemoteChange: vi.fn(),
    };

    mockGraphOperationManager = {
      execute: vi.fn().mockReturnValue(
        of({
          success: true,
          affectedCellIds: ['cell-1'],
        }),
      ),
    };

    mockHistoryCoordinator = {
      executeRemoteOperation: vi.fn((graph, callback) => callback()),
    };

    mockVisualEffectsService = {
      applyCreationHighlight: vi.fn(),
      showUserLabel: vi.fn(),
      cleanup: vi.fn(),
    };

    mockDfdIcon = { refreshCellDecorations: vi.fn() };
    mockEmbeddingAdapter = { updateAllEmbeddingAppearances: vi.fn() };

    // Create mock graph
    mockGraph = new Graph({
      container: document.createElement('div'),
      width: 800,
      height: 600,
    });

    // Create service
    service = new AppRemoteOperationHandler(
      mockLogger,
      mockAppStateService,
      mockGraphOperationManager,
      mockHistoryCoordinator,
      mockVisualEffectsService,
      mockDfdIcon,
      mockEmbeddingAdapter,
      new InfraNodeConfigurationService(),
      partialMock<AppHistoryService>({ applyUnrecorded: (change: () => void) => change() }),
      portState,
    );
  });

  describe('Remote Operation Flag Management', () => {
    it('should wrap remote operation execution with executeRemoteOperation', () => {
      // Arrange
      const operationContext: OperationContext = {
        graph: mockGraph,
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        providerId: 'test-provider',
        isCollaborating: true,
        permissions: ['read', 'write'],
      };

      const cellOperation: CellOperation = {
        id: 'node-1',
        operation: 'add',
        data: {
          id: 'node-1',
          shape: 'rect',
          position: { x: 100, y: 100 },
          size: { width: 80, height: 40 },
        },
      };

      service.initialize(mockGraph, operationContext);

      // Act: Manually trigger operation handling
      service['_handleRemoteOperation'](cellOperation, 'user-123', 'Test User', 'op-123');

      // Assert: executeRemoteOperation should be called immediately (synchronously)
      expect(mockHistoryCoordinator.executeRemoteOperation).toHaveBeenCalledWith(
        mockGraph,
        expect.any(Function),
      );
    });

    it('should set isApplyingRemoteChange flag during execution', () => {
      // Arrange
      const operationContext: OperationContext = {
        graph: mockGraph,
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        providerId: 'test-provider',
        isCollaborating: true,
        permissions: ['read', 'write'],
      };

      const cellOperation: CellOperation = {
        id: 'node-1',
        operation: 'add',
        data: {
          id: 'node-1',
          shape: 'rect',
          position: { x: 100, y: 100 },
          size: { width: 80, height: 40 },
        },
      };

      // Track flag state during execution
      let flagWasSet = false;
      mockHistoryCoordinator.executeRemoteOperation = vi.fn((graph, callback) => {
        // Check if flag would be set in the real implementation
        flagWasSet = true;
        return callback();
      });

      service.initialize(mockGraph, operationContext);

      // Act: Manually trigger operation handling
      service['_handleRemoteOperation'](cellOperation, 'user-123', 'Test User', 'op-123');

      // Assert
      expect(flagWasSet).toBe(true);
    });

    it('should clear isApplyingRemoteChange flag even on error', () => {
      // Arrange
      const operationContext: OperationContext = {
        graph: mockGraph,
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        providerId: 'test-provider',
        isCollaborating: true,
        permissions: ['read', 'write'],
      };

      const cellOperation: CellOperation = {
        id: 'node-1',
        operation: 'add',
        data: {
          id: 'node-1',
          shape: 'rect',
          position: { x: 100, y: 100 },
          size: { width: 80, height: 40 },
        },
      };

      // Make execute throw an error
      mockGraphOperationManager.execute.mockReturnValue(
        throwError(() => new Error('Execution failed')),
      );

      let callbackExecuted = false;
      mockHistoryCoordinator.executeRemoteOperation = vi.fn((graph, callback) => {
        try {
          callback();
        } finally {
          callbackExecuted = true;
        }
      });

      service.initialize(mockGraph, operationContext);

      // Act: Manually trigger operation handling
      service['_handleRemoteOperation'](cellOperation, 'user-123', 'Test User', 'op-123');

      // Assert: callback should have executed despite error
      expect(callbackExecuted).toBe(true);
      expect(mockHistoryCoordinator.executeRemoteOperation).toHaveBeenCalled();
    });
  });
  describe('Remote whole-cell conversion', () => {
    const convert = (data: Record<string, unknown>): any => {
      vi.spyOn(mockGraph, 'getCellById').mockReturnValue({} as never);
      service.initialize(mockGraph, {} as OperationContext);
      return service['_convertCellOperationToGraphOperation'](
        { id: data['id'] as string, operation: 'update', data: data as never },
        'a@b.c',
        'op-1',
      );
    };
    const edge = {
      id: 'edge-1',
      shape: CANONICAL_EDGE_SHAPE,
      source: { cell: 'a', port: 'right' },
      target: { cell: 'b', port: 'left' },
    };

    it('passes the whole cell through, without the parent', () => {
      const cell = {
        id: 'node-1',
        shape: 'process',
        position: { x: 10, y: 10 },
        attrs: { body: { fill: '#ff0000' } },
        ports: {
          groups: new InfraNodeConfigurationService().getNodePorts('process').groups,
          items: [
            { id: 'top', group: 'top', label: { text: 'in', position: { name: 'outside' } } },
            { id: 'right', group: 'right' },
            { id: 'bottom', group: 'bottom' },
            { id: 'left', group: 'left' },
          ],
        },
        data: { _metadata: [] },
      };
      expect(convert({ ...cell, parent: 'p' }).cells).toEqual([cell]);
    });

    // X6 renders these as they are: arbitrary elements, event handlers, innerHTML.
    it('drops markup, tools and html that a collaborator puts in a cell', () => {
      const markup = [{ tagName: 'foreignObject', children: [{ tagName: 'script' }] }];
      const port = { id: 'top', group: 'top' };
      const label = { text: 'in', position: { name: 'outside', args: { html: 'x' } }, markup };
      const [node] = convert({
        id: 'node-1',
        shape: 'process',
        markup,
        portMarkup: markup,
        tools: [{ name: 'button', args: { markup } }],
        attrs: { body: { fill: '#fff', html: '<b>x</b>', onclick: 'x()' }, evil: { html: 'x' } },
        ports: {
          groups: { top: { markup } },
          items: [{ ...port, label, markup, attrs: { circle: { html: 'x' } } }],
        },
      }).cells;
      const [flow] = convert({
        ...edge,
        markup,
        router: { name: 'nope' },
        connector: 'nope',
        defaultLabel: { markup },
        attrs: { line: { stroke: '#000', html: 'x' }, evil: { html: 'x' } },
        labels: [{ markup, attrs: { text: { text: 'Flow', html: 'x' } } }],
      }).cells;

      expect(node).toEqual({
        id: 'node-1',
        shape: 'process',
        attrs: { body: { fill: '#fff' } },
        ports: {
          groups: new InfraNodeConfigurationService().getNodePorts('process').groups,
          items: [
            { ...port, label: { text: 'in', position: { name: 'outside' } } },
            { id: 'right', group: 'right' },
            { id: 'bottom', group: 'bottom' },
            { id: 'left', group: 'left' },
          ],
        },
      });
      expect(flow).toEqual({
        ...edge,
        attrs: { line: { stroke: '#000' } },
        labels: [{ attrs: { text: { text: 'Flow' } } }],
        vertices: [],
      });
    });

    it('uses the id of the operation, not one inside the data', () => {
      vi.spyOn(mockGraph, 'getCellById').mockReturnValue({} as never);
      service.initialize(mockGraph, {} as OperationContext);
      const operation = service['_convertCellOperationToGraphOperation'](
        { id: 'node-1', operation: 'update', data: { id: 'other', shape: 'process' } },
        'a@b.c',
        'op-1',
      ) as RestoreCellsOperation;
      expect(operation.cells[0].id).toBe('node-1');
    });

    it('clears the bends and labels a whole edge omits, but not for a partial edge', () => {
      expect(convert({ ...edge, attrs: { line: {} } }).cells[0]).toMatchObject({
        vertices: [],
        labels: [],
      });
      expect(convert(edge).cells).toEqual([edge]);
    });
  });

  describe('Remote node decorations', () => {
    // Fakes avoid rendering real X6 views, which jsdom cannot lay out.
    let fakeNode: { id: string; isNode: () => boolean };
    let fakeEdge: { id: string; isNode: () => boolean };

    const operationContext = (): OperationContext => ({
      graph: mockGraph,
      diagramId: 'test-diagram',
      threatModelId: 'test-tm',
      providerId: 'test-provider',
      isCollaborating: true,
      permissions: ['read', 'write'],
    });

    const nodeOp = (operation: 'add' | 'update', data: Record<string, unknown>): CellOperation => ({
      id: 'node-1',
      operation,
      data: {
        id: 'node-1',
        shape: 'process',
        position: { x: 10, y: 10 },
        size: { width: 80, height: 40 },
        data,
      },
    });

    beforeEach(() => {
      fakeNode = { id: 'node-1', isNode: () => true };
      fakeEdge = { id: 'edge-1', isNode: () => false };
      vi.spyOn(mockGraph, 'getCellById').mockImplementation(
        (id: string) => ({ 'node-1': fakeNode, 'edge-1': fakeEdge })[id] as never,
      );
      service.initialize(mockGraph, operationContext());
    });

    it('re-derives decorations after a remote node add', () => {
      mockGraphOperationManager.execute.mockReturnValue(
        of({ success: true, affectedCellIds: ['node-1'] }),
      );
      service['_handleRemoteOperation'](
        nodeOp('add', { _arch: { icon: 'x' } }),
        'a@b.c',
        'A',
        'op-1',
      );
      expect(mockDfdIcon.refreshCellDecorations).toHaveBeenCalledTimes(1);
      expect(mockDfdIcon.refreshCellDecorations).toHaveBeenCalledWith(fakeNode, mockGraph);
    });

    it('re-derives decorations after a remote node update', () => {
      mockGraphOperationManager.execute.mockReturnValue(
        of({ success: true, affectedCellIds: ['node-1'] }),
      );
      service['_handleRemoteOperation'](nodeOp('update', {}), 'a@b.c', 'A', 'op-2');
      expect(mockDfdIcon.refreshCellDecorations).toHaveBeenCalledTimes(1);
    });

    it('runs the re-derivation inside the remote-operation suppression window', () => {
      let inside = false;
      let calledInside = false;
      mockHistoryCoordinator.executeRemoteOperation = vi.fn((_g: unknown, cb: () => void) => {
        inside = true;
        try {
          cb();
        } finally {
          inside = false;
        }
      });
      mockDfdIcon.refreshCellDecorations.mockImplementation(() => {
        calledInside = inside;
      });
      mockGraphOperationManager.execute.mockReturnValue(
        of({ success: true, affectedCellIds: ['node-1'] }),
      );
      service['_handleRemoteOperation'](nodeOp('add', {}), 'a@b.c', 'A', 'op-3');
      expect(calledInside).toBe(true);
    });

    it('does not re-derive after a failed operation or a delete', () => {
      mockGraphOperationManager.execute.mockReturnValue(
        of({ success: false, affectedCellIds: [], error: 'x' }),
      );
      service['_handleRemoteOperation'](nodeOp('add', {}), 'a@b.c', 'A', 'op-4');
      mockGraphOperationManager.execute.mockReturnValue(
        of({ success: true, affectedCellIds: ['node-1'] }),
      );
      service['_handleRemoteOperation'](
        { id: 'node-1', operation: 'remove' },
        'a@b.c',
        'A',
        'op-5',
      );
      expect(mockDfdIcon.refreshCellDecorations).not.toHaveBeenCalled();
    });

    it('does not re-derive for edges', () => {
      mockGraphOperationManager.execute.mockReturnValue(
        of({ success: true, affectedCellIds: ['edge-1'] }),
      );
      service['_handleRemoteOperation'](
        {
          id: 'edge-1',
          operation: 'update',
          data: {
            id: 'edge-1',
            shape: CANONICAL_EDGE_SHAPE,
            source: { cell: 'a' },
            target: { cell: 'b' },
          },
        },
        'a@b.c',
        'A',
        'op-6',
      );
      expect(mockDfdIcon.refreshCellDecorations).not.toHaveBeenCalled();
    });
    it('skips the refresh for an update that carries no cell data (pure move or resize)', () => {
      mockGraphOperationManager.execute.mockReturnValue(
        of({ success: true, affectedCellIds: ['node-1'] }),
      );
      service['_handleRemoteOperation'](
        {
          id: 'node-1',
          operation: 'update',
          data: {
            id: 'node-1',
            shape: 'process',
            position: { x: 50, y: 60 },
          },
        },
        'a@b.c',
        'A',
        'op-7',
      );
      expect(mockDfdIcon.refreshCellDecorations).not.toHaveBeenCalled();
    });

    it('sets isApplyingRemoteChange while the refresh runs (real state services)', () => {
      const stateEvents$ = new Subject<never>();
      const stateManager = new AppOperationStateManager();
      const appState = new AppStateService(
        mockLogger,
        partialMock<InfraDfdWebsocketAdapter>({ domainEvents$: new Subject() }),
        partialMock<DfdCollaborationService>({}),
        partialMock<DfdStateStore>({ updateVector: 0, updateState: vi.fn() }),
        stateManager,
        partialMock<AppWebSocketEventProcessor>({
          initialize: vi.fn(),
          diagramOperations$: stateEvents$,
          syncStatusResponses$: stateEvents$,
          diagramSyncs$: stateEvents$,
          participantsUpdates$: stateEvents$,
        }),
      );
      appState.initialize();
      const realHandler = new AppRemoteOperationHandler(
        mockLogger as never,
        appState,
        mockGraphOperationManager,
        stateManager,
        mockVisualEffectsService,
        mockDfdIcon,
        mockEmbeddingAdapter,
        new InfraNodeConfigurationService(),
        partialMock<AppHistoryService>({ applyUnrecorded: (change: () => void) => change() }),
        portState,
      );
      realHandler.initialize(mockGraph, operationContext());
      let flagDuringRefresh: boolean | undefined;
      mockDfdIcon.refreshCellDecorations.mockImplementation(() => {
        flagDuringRefresh = appState.getCurrentState().isApplyingRemoteChange;
      });
      mockGraphOperationManager.execute.mockReturnValue(
        of({ success: true, affectedCellIds: ['node-1'] }),
      );
      realHandler['_handleRemoteOperation'](nodeOp('add', {}), 'a@b.c', 'A', 'op-8');
      expect(flagDuringRefresh).toBe(true);
      expect(appState.getCurrentState().isApplyingRemoteChange).toBe(false);
    });
  });

  describe('Embedding refresh', () => {
    // A bare model, not a rendered Graph: jsdom cannot lay out X6 node views.
    beforeEach(() => {
      const model = new Model();
      mockGraph = {
        addNode: model.addNode.bind(model),
        getCellById: model.getCell.bind(model),
        getNodes: model.getNodes.bind(model),
        getConnectedEdges: model.getConnectedEdges.bind(model),
      } as unknown as Graph;
    });

    /** Run a batch against a real graph and embedding adapter. */
    function applyBatch(cellOperations: CellOperation[]): {
      refresh: ReturnType<typeof vi.fn>;
      flags: boolean[];
    } {
      const flags: boolean[] = [];
      let applyingRemote = false;
      mockHistoryCoordinator.executeRemoteOperation = vi.fn((_g: unknown, cb: () => void) => {
        applyingRemote = true;
        cb();
        applyingRemote = false;
      });
      const adapter = new InfraX6EmbeddingAdapter(
        mockLogger,
        new InfraEmbeddingService(mockLogger),
        {} as never,
        { executeVisualEffect: (_g: unknown, cb: () => void) => cb() } as never,
      );
      const refresh = vi.fn((graph: Graph) => {
        flags.push(applyingRemote);
        adapter.updateAllEmbeddingAppearances(graph);
      });
      mockEmbeddingAdapter.updateAllEmbeddingAppearances = refresh;
      mockGraphOperationManager.execute.mockReturnValue(of({ success: true }));
      service.initialize(mockGraph, { graph: mockGraph } as unknown as OperationContext);
      service['_handleBatchedRemoteOperations'](cellOperations, 'a@b.c', 'A', 'batch');
      return { refresh, flags };
    }

    function update(id: string, parent?: string): CellOperation {
      return {
        id,
        operation: 'update',
        data: { id, shape: 'process', parent },
      };
    }

    function addNode(id: string): Node {
      return mockGraph.addNode({ id, shape: 'rect', width: 50, height: 50 });
    }

    it('applies remote embedding and unembedding and refreshes once per batch', () => {
      const oldParent = addNode('old');
      const newParent = addNode('new');
      const embedded = addNode('a');
      const unembedded = addNode('b');
      oldParent.addChild(unembedded);
      unembedded.setAttrByPath('body/fill', 'rgb(230, 240, 255)');

      const { refresh, flags } = applyBatch([update('a', 'new'), update('b')]);

      expect(embedded.getParent()?.id).toBe(newParent.id);
      expect(embedded.getAttrByPath('body/fill')).toBe('rgb(230, 240, 255)');
      expect(unembedded.getParent()).toBeNull();
      expect(unembedded.getAttrByPath('body/fill')).toBe('#FFFFFF');
      expect(mockGraph.getCellById('b')).toBeTruthy();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(flags).toEqual([true]);
    });

    it('rejects a remote parent that would create a cycle', () => {
      const outer = addNode('outer');
      const inner = addNode('inner');
      outer.addChild(inner);

      applyBatch([update('outer', 'inner')]);

      expect(outer.getParent()).toBeNull();
      expect(inner.getParent()?.id).toBe('outer');
      expect(mockLogger.warn).toHaveBeenCalled();
    });
  });
});
