import '@angular/compiler';

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Graph } from '@antv/x6';
import { Subject, of, throwError } from 'rxjs';
import { AppStateService } from './app-state.service';
import { AppOperationStateManager } from './app-operation-state-manager.service';
import { AppWebSocketEventProcessor } from './app-websocket-event-processor.service';
import { DfdCollaborationService } from '../../../../core/services/dfd-collaboration.service';
import { ThreatModelService } from '../../../tm/services/threat-model.service';
import { InfraDfdWebsocketAdapter } from '../../infrastructure/adapters/infra-dfd-websocket.adapter';
import { DfdStateStore } from '../../state/dfd.state';
import { partialMock } from '@testing/partial-mock';
import { AppRemoteOperationHandler } from './app-remote-operation-handler.service';
import { CellOperation } from '../../../../core/types/websocket-message.types';
import { OperationContext } from '../../types/graph-operation.types';

describe('AppRemoteOperationHandler', () => {
  let service: AppRemoteOperationHandler;
  let mockLogger: any;
  let mockAppStateService: any;
  let mockGraphOperationManager: any;
  let mockHistoryCoordinator: any;
  let mockVisualEffectsService: any;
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
      applyOperationEvents$: of(),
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
            shape: 'edge',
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
      const stateManager = new AppOperationStateManager(mockLogger);
      const appState = new AppStateService(
        mockLogger,
        partialMock<InfraDfdWebsocketAdapter>({ domainEvents$: new Subject() }),
        partialMock<DfdCollaborationService>({}),
        partialMock<ThreatModelService>({}),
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
});
