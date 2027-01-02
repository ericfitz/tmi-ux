/**
 * Test suite for AppDfdOrchestrator
 */

import '@angular/compiler';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { firstValueFrom, of, throwError, Subject } from 'rxjs';

// Mock X6 Graph before importing AppDfdOrchestrator
vi.mock('@antv/x6', () => {
  const createMockGraph = () => ({
    // Core graph methods
    dispose: vi.fn(),
    resize: vi.fn(),
    clearCells: vi.fn(),
    addNode: vi.fn(),
    addEdge: vi.fn(),
    getCells: vi.fn().mockReturnValue([]),
    getNodes: vi.fn().mockReturnValue([]),
    getEdges: vi.fn().mockReturnValue([]),
    getCellById: vi.fn(),

    // Selection methods
    select: vi.fn(),
    unselect: vi.fn(),
    getSelectedCells: vi.fn().mockReturnValue([]),

    // Export methods
    toSVG: vi.fn((callback: (svgString: string) => void) => {
      // Simulate X6's callback-based API
      callback('<svg></svg>');
    }),
    toPNG: vi.fn((callback: (dataUri: string) => void) => {
      // Simulate X6's callback-based API with a base64 data URI
      callback(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      );
    }),

    // Mock properties that don't exist
    selectAll: vi.fn(),
    cleanSelection: vi.fn(),

    // Event system for integration
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
  });

  return {
    Graph: vi.fn().mockImplementation(() => createMockGraph()),
  };
});

import { AppDfdOrchestrator, DfdInitializationParams } from './app-dfd-orchestrator.service';
import { OperationResult, CreateNodeOperation } from '../../types/graph-operation.types';
// The coordinator's LoadResult is loadDiagram()'s declared return type (#866).
import { LoadResult, SaveResult } from './app-persistence-coordinator.service';
import { AppPendingSavesService } from './app-pending-saves.service';

describe('AppDfdOrchestrator', () => {
  let service: AppDfdOrchestrator;
  let mockLogger: any;
  let mockAuthService: any;
  let mockCollaborationService: any;
  let mockGraphOperationManager: any;
  let mockPersistenceCoordinator: any;
  let mockDiagramLoadingService: any;
  let mockExportService: any;
  let mockDfdFacade: any;
  let mockContainerElement: HTMLElement;
  let mockAppStateService: any;
  let mockInfraWebsocketAdapter: any;
  let mockWebsocketCollaborationAdapter: any;
  let mockUiPresenterCoordinator: any;
  let mockSelectionAdapter: any;
  let mockDfdStateStore: any;
  let mockAppDiagramResyncService: any;
  let mockAppRemoteOperationHandler: any;
  let mockAppHistoryService: any;
  let mockAppOperationRejectionHandler: any;
  let mockThreatModelService: any;
  let diagramStateSyncSubject: Subject<unknown>;
  let pendingSaves: AppPendingSavesService;

  beforeEach(() => {
    // Create all required mocks
    mockLogger = {
      info: vi.fn(),
      debug: vi.fn(),
      debugComponent: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    mockAuthService = {
      getCurrentUser: vi.fn().mockReturnValue(of({ id: 'user-1', email: 'test@example.com' })),
      isAuthenticated: vi.fn().mockReturnValue(of(true)),
    };

    mockCollaborationService = {
      isCollaborating: vi.fn().mockReturnValue(false),
    };

    mockGraphOperationManager = {
      execute: vi.fn(),
      executeBatch: vi.fn(),
      validate: vi.fn(),
      canExecute: vi.fn(),
      operationCompleted$: new Subject(),
    };

    mockPersistenceCoordinator = {
      save: vi.fn().mockReturnValue(
        of({
          success: true,
          operationId: 'save-123',
          diagramId: 'test-diagram',
          timestamp: Date.now(),
        }),
      ),
      load: vi.fn().mockReturnValue(
        of({
          success: true,
          diagramId: 'test-diagram',
          data: { cells: [] },
          source: 'api',
          timestamp: Date.now(),
        }),
      ),
      saveStatus$: new Subject(),
    };

    mockDiagramLoadingService = {
      loadDiagram: vi.fn().mockReturnValue(of({ success: true, data: { cells: [] } })),
      loadCellsIntoGraph: vi.fn(),
      isDiagramLoaded: true,
    };
    pendingSaves = new AppPendingSavesService();

    mockExportService = {
      exportDiagram: vi.fn(),
      prepareImageExport: vi.fn().mockReturnValue({
        width: 800,
        height: 600,
        cells: [],
        viewBox: '0 0 800 600',
        exportOptions: { padding: 20 },
      }),
      processSvg: vi.fn((svgString: string) => svgString),
      prepareRasterExport: vi.fn((format: string) => ({
        backgroundColor: 'white',
        padding: 20,
        quality: format === 'jpeg' ? 0.8 : 1,
        beforeSerialize: vi.fn(),
      })),
    };

    // Create a mock graph that will be returned by facade.getGraph()
    const mockGraph = {
      dispose: vi.fn(),
      resize: vi.fn(),
      clearCells: vi.fn(),
      addNode: vi.fn(),
      addEdge: vi.fn(),
      getCells: vi.fn().mockReturnValue([]),
      getNodes: vi.fn().mockReturnValue([]),
      getEdges: vi.fn().mockReturnValue([]),
      getCellById: vi.fn(),
      select: vi.fn(),
      unselect: vi.fn(),
      getSelectedCells: vi.fn().mockReturnValue([]),
      toJSON: vi.fn().mockReturnValue({ cells: [] }),
      toSVG: vi.fn((callback: (svgString: string) => void) => {
        callback('<svg></svg>');
      }),
      toPNG: vi.fn((callback: (dataUri: string) => void) => {
        callback(
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        );
      }),
      selectAll: vi.fn(),
      cleanSelection: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      emit: vi.fn(),
    };

    const historyModifiedSubject = new Subject();
    const triggerResyncSubject = new Subject();
    diagramStateSyncSubject = new Subject();

    mockDfdFacade = {
      initializeGraph: vi.fn().mockReturnValue(of(true)),
      getGraph: vi.fn().mockReturnValue(mockGraph),
      graphAdapter: {},
      selectAll: vi.fn(),
      clearSelection: vi.fn(),
      getSelectedCells: vi.fn().mockReturnValue([]),
      deleteSelected: vi.fn(),
      deleteSelectedCells: vi.fn().mockReturnValue(of({ success: true, deletedCount: 0 })),
      handleResize: vi.fn(),
      destroy: vi.fn(),
      dispose: vi.fn(),
      setReadOnlyMode: vi.fn(),
      historyModified$: historyModifiedSubject.asObservable(),
    };

    mockAppStateService = {
      triggerResyncEvents$: triggerResyncSubject.asObservable(),
      diagramStateSyncEvents$: diagramStateSyncSubject.asObservable(),
      getState: vi.fn(),
      setState: vi.fn(),
      initialize: vi.fn(),
      setReadOnly: vi.fn(),
      getCurrentState: vi.fn().mockReturnValue({
        isApplyingRemoteChange: false,
        readOnly: false,
      }),
    };

    mockInfraWebsocketAdapter = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      send: vi.fn(),
      onMessage: vi.fn(),
      initialize: vi.fn(),
    };

    mockWebsocketCollaborationAdapter = {
      initialize: vi.fn(),
      destroy: vi.fn(),
      sendPresenterRequest: vi.fn(),
      sendChangePresenter: vi.fn(),
      sendPresenterCursor: vi.fn(),
      sendPresenterSelection: vi.fn(),
    };

    mockUiPresenterCoordinator = {
      setPresenterMode: vi.fn(),
      clearPresenterMode: vi.fn(),
      initialize: vi.fn(),
    };

    mockSelectionAdapter = {
      initializePlugins: vi.fn(),
      selectAll: vi.fn(),
      clearSelection: vi.fn(),
      getSelectedCells: vi.fn().mockReturnValue([]),
    };

    mockDfdStateStore = {
      getState: vi.fn(),
      setState: vi.fn(),
      updateState: vi.fn(),
      reset: vi.fn(),
    };

    mockAppDiagramResyncService = {
      triggerResync: vi.fn(),
      supersedeResync: vi.fn(),
      resync: vi.fn(),
      initialize: vi.fn(),
      resyncCompleted$: new Subject(),
    };

    mockThreatModelService = {
      patchDiagramProperties: vi.fn(),
    };

    mockAppRemoteOperationHandler = {
      initialize: vi.fn(),
      getStats: vi.fn().mockReturnValue({
        totalOperations: 0,
        successfulOperations: 0,
        failedOperations: 0,
      }),
      resetStats: vi.fn(),
    };

    mockAppHistoryService = {
      endGesture: vi.fn(),
      flushPending: vi.fn(),
      initialize: vi.fn(),
      record: vi.fn(),
      isGestureActive: false,
      undo: vi.fn().mockReturnValue(of({ success: true })),
      redo: vi.fn().mockReturnValue(of({ success: true })),
      canUndo: vi.fn().mockReturnValue(false),
      canRedo: vi.fn().mockReturnValue(false),
      clear: vi.fn(),
      getUndoStack: vi.fn().mockReturnValue([]),
      getRedoStack: vi.fn().mockReturnValue([]),
      historyStateChange$: new Subject(),
    };

    mockAppOperationRejectionHandler = {
      initialize: vi.fn(),
      ngOnDestroy: vi.fn(),
    };

    // Create mock container element
    mockContainerElement = document.createElement('div');
    mockContainerElement.style.width = '800px';
    mockContainerElement.style.height = '600px';
    document.body.appendChild(mockContainerElement);

    // Create service with correct dependencies
    service = new AppDfdOrchestrator(
      mockLogger,
      mockAuthService,
      mockCollaborationService,
      mockGraphOperationManager,
      mockPersistenceCoordinator,
      mockDiagramLoadingService,
      mockExportService,
      mockAppStateService,
      mockInfraWebsocketAdapter,
      mockWebsocketCollaborationAdapter,
      mockDfdFacade,
      mockAppRemoteOperationHandler,
      mockAppHistoryService,
      mockUiPresenterCoordinator,
      mockSelectionAdapter,
      mockDfdStateStore,
      mockAppDiagramResyncService,
      mockAppOperationRejectionHandler,
      pendingSaves,
      mockThreatModelService,
    );
  });

  afterEach(() => {
    document.body.removeChild(mockContainerElement);
  });

  describe('Service Initialization', () => {
    it('should be created', () => {
      expect(service).toBeTruthy();
    });

    it('should have initial state', () => {
      const state = service.getState();
      expect(state.initialized).toBe(false);
      expect(state.loading).toBe(false);
      expect(state.readOnly).toBe(false);
      expect(state.hasUnsavedChanges).toBe(false);
      expect(state.lastSaved).toBeNull();
      expect(state.error).toBeNull();
    });

    it('should have empty statistics initially', () => {
      const stats = service.getStats();
      expect(stats.totalOperations).toBe(0);
      expect(stats.operationsPerMinute).toBe(0);
      expect(stats.errorRate).toBe(0);
    });
  });

  describe('DFD System Initialization', () => {
    let initParams: DfdInitializationParams;

    beforeEach(() => {
      initParams = {
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        containerElement: mockContainerElement,
        readOnly: false,
        autoSaveMode: 'auto',
        joinCollaboration: false,
      };

      // Mock successful load
      mockPersistenceCoordinator.load.mockReturnValue(
        of({
          success: true,
          operationId: 'load-123',
          diagramId: 'test-diagram',
          data: { cells: [] },
          timestamp: Date.now(),
          metadata: {},
        }),
      );
    });

    it('should initialize successfully', () => {
      return new Promise<void>((resolve, reject) => {
        service.initialize(initParams).subscribe({
          next: (success: boolean) => {
            expect(success).toBe(true);

            const state = service.getState();
            expect(state.initialized).toBe(true);
            expect(state.loading).toBe(false);
            expect(state.readOnly).toBe(false);
            expect(state.error).toBeNull();

            resolve();
          },
          error: reject,
        });
      });
    });

    it('should handle read-only mode', () => {
      const readOnlyParams = { ...initParams, readOnly: true };

      return new Promise<void>((resolve, reject) => {
        service.initialize(readOnlyParams).subscribe({
          next: () => {
            const state = service.getState();
            expect(state.readOnly).toBe(true);
            resolve();
          },
          error: reject,
        });
      });
    });

    it('makes the canvas read-only for a reader before the diagram loads', () => {
      service.initialize({ ...initParams, readOnly: true }).subscribe();
      expect(mockDfdFacade.setReadOnlyMode).toHaveBeenCalledWith(true);
    });

    it('leaves the canvas editable for a writer', () => {
      service.initialize(initParams).subscribe();
      expect(mockDfdFacade.setReadOnlyMode).not.toHaveBeenCalled();
    });

    it('reports a start that throws as an error', () => {
      mockDfdFacade.initializeGraph.mockImplementation(() => {
        throw new Error('no canvas');
      });
      const error = vi.fn();
      service.initialize(initParams).subscribe({ error });
      expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'no canvas' }));
      expect(service.getState().loading).toBe(false);
    });

    it('should handle collaboration mode', () => {
      const collabParams = { ...initParams, joinCollaboration: true };

      return new Promise<void>((resolve, reject) => {
        service.initialize(collabParams).subscribe({
          next: () => {
            const state = service.getState();
            // Collaboration state is managed by DfdCollaborationService
            // Just verify initialization succeeded
            expect(state.initialized).toBe(true);
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should prevent double initialization', () => {
      return new Promise<void>((resolve, reject) => {
        service.initialize(initParams).subscribe({
          next: () => {
            // Try to initialize again
            service.initialize(initParams).subscribe({
              next: () => reject(new Error('Should have rejected double initialization')),
              error: error => {
                expect(error.message).toContain('already initialized');
                resolve();
              },
            });
          },
          error: reject,
        });
      });
    });

    it.each([
      ['throws', () => throwError(() => new Error('Load failed'))],
      ['reports a failure', () => of({ success: false, error: 'Load failed' })],
    ])('should report a load that %s', async (_case, load) => {
      mockPersistenceCoordinator.load.mockImplementation(load);

      expect(await firstValueFrom(service.initialize(initParams))).toBe(false);
      expect(service.getState()).toMatchObject({ loading: false, error: 'Load failed' });
    });

    it('should set loading state during initialization', () => {
      let loadingStateObserved = false;

      return new Promise<void>((resolve, reject) => {
        service.state$.subscribe(state => {
          if (state.loading) {
            loadingStateObserved = true;
          }
        });

        service.initialize(initParams).subscribe({
          next: () => {
            expect(loadingStateObserved).toBe(true);
            resolve();
          },
          error: reject,
        });
      });
    });
  });

  describe('Operation Execution', () => {
    let createNodeOperation: CreateNodeOperation;
    let mockResult: OperationResult;

    beforeEach(async () => {
      // Initialize the service first
      const initParams: DfdInitializationParams = {
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        containerElement: mockContainerElement,
        readOnly: false,
        autoSaveMode: 'auto',
      };

      mockPersistenceCoordinator.load.mockReturnValue(
        of({
          success: true,
          operationId: 'load-123',
          diagramId: 'test-diagram',
          data: { cells: [] },
          timestamp: Date.now(),
          metadata: {},
        }),
      );

      await service.initialize(initParams).toPromise();

      createNodeOperation = {
        id: 'op-123',
        type: 'create-node',
        source: 'user-interaction',
        priority: 'normal',
        timestamp: Date.now(),
        nodeData: {
          nodeType: 'process',
          position: { x: 100, y: 100 },
          size: { width: 120, height: 60 },
          label: 'Test Node',
          style: {},
          properties: {},
        },
      };

      mockResult = {
        success: true,
        operationId: 'op-123',
        operationType: 'create-node',
        affectedCellIds: ['node-123'],
        timestamp: Date.now(),
        metadata: {},
      };
    });

    it('should execute operations successfully', () => {
      mockGraphOperationManager.execute.mockReturnValue(of(mockResult));

      return new Promise<void>((resolve, reject) => {
        service.executeOperation(createNodeOperation).subscribe({
          next: (result: OperationResult) => {
            expect(result.success).toBe(true);
            expect(mockGraphOperationManager.execute).toHaveBeenCalled();
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should prevent operations when not initialized', () => {
      // Create a new service instance that's not initialized
      const uninitializedService = new AppDfdOrchestrator(
        mockLogger,
        mockAuthService,
        mockCollaborationService,
        mockGraphOperationManager,
        mockPersistenceCoordinator,
        mockDiagramLoadingService,
        mockExportService,
        mockAppStateService,
        mockInfraWebsocketAdapter,
        mockWebsocketCollaborationAdapter,
        mockDfdFacade,
        mockAppRemoteOperationHandler,
        mockAppHistoryService,
        mockUiPresenterCoordinator,
        mockSelectionAdapter,
        mockDfdStateStore,
        mockAppDiagramResyncService,
        mockAppOperationRejectionHandler,
        pendingSaves,
        mockThreatModelService,
      );

      return new Promise<void>((resolve, reject) => {
        uninitializedService.executeOperation(createNodeOperation).subscribe({
          next: () => reject(new Error('Should have failed')),
          error: error => {
            expect(error.message).toContain('not initialized');
            resolve();
          },
        });
      });
    });

    it('should prevent write operations in read-only mode', () => {
      service.setReadOnly(true);

      return new Promise<void>((resolve, reject) => {
        service.executeOperation(createNodeOperation).subscribe({
          next: () => reject(new Error('Should have rejected write operation')),
          error: error => {
            expect(error.message).toContain('read-only mode');
            resolve();
          },
        });
      });
    });

    it('should execute batch operations', () => {
      const operations = [createNodeOperation];
      const batchResults = [mockResult];

      mockGraphOperationManager.executeBatch.mockReturnValue(of(batchResults));

      return new Promise<void>((resolve, reject) => {
        service.executeBatch(operations).subscribe({
          next: (results: OperationResult[]) => {
            expect(results).toHaveLength(1);
            expect(results[0].success).toBe(true);
            expect(mockGraphOperationManager.executeBatch).toHaveBeenCalled();
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should update statistics on operation completion', () => {
      mockGraphOperationManager.execute.mockReturnValue(of(mockResult));

      return new Promise<void>((resolve, reject) => {
        service.executeOperation(createNodeOperation).subscribe({
          next: () => {
            const stats = service.getStats();
            expect(stats.totalOperations).toBe(1);
            resolve();
          },
          error: reject,
        });
      });
    });

    // Test removed: Obsolete after history-based auto-save refactor
    // Auto-save is now triggered through a different mechanism
  });

  describe('High-Level User Actions', () => {
    beforeEach(async () => {
      const initParams: DfdInitializationParams = {
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        containerElement: mockContainerElement,
        readOnly: false,
        autoSaveMode: 'auto',
      };

      mockPersistenceCoordinator.load.mockReturnValue(
        of({
          success: true,
          operationId: 'load-123',
          diagramId: 'test-diagram',
          data: { cells: [] },
          timestamp: Date.now(),
          metadata: {},
        }),
      );

      await service.initialize(initParams).toPromise();
    });

    it('should delete selected cells when cells are selected', () => {
      // Mock graph with selected cells
      const mockGraph = {
        getSelectedCells: vi.fn().mockReturnValue([{ id: 'cell-1' }]),
      };

      // Replace the graph in the service
      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);
      vi.spyOn(service, 'getSelectedCells').mockReturnValue(['cell-1']);

      // Mock the facade to return success
      mockDfdFacade.deleteSelectedCells.mockReturnValue(of({ success: true, deletedCount: 1 }));

      return new Promise<void>((resolve, reject) => {
        service.deleteSelectedCells().subscribe({
          next: (result: OperationResult) => {
            expect(result.success).toBe(true);
            expect(mockDfdFacade.deleteSelectedCells).toHaveBeenCalled();
            expect(result.affectedCellIds).toEqual(['cell-1']);
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should handle deletion when no cells are selected', () => {
      const mockGraph = {
        getSelectedCells: vi.fn().mockReturnValue([]),
      };

      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);

      return new Promise<void>((resolve, reject) => {
        service.deleteSelectedCells().subscribe({
          next: (result: OperationResult) => {
            expect(result.success).toBe(true);
            expect(result.affectedCellIds).toHaveLength(0);
            expect(result.metadata?.['message']).toContain('No cells selected');
            resolve();
          },
          error: reject,
        });
      });
    });
  });

  describe('Save and Load Operations', () => {
    beforeEach(async () => {
      const initParams: DfdInitializationParams = {
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        containerElement: mockContainerElement,
        readOnly: false,
        autoSaveMode: 'auto',
      };

      mockPersistenceCoordinator.load.mockReturnValue(
        of({
          success: true,
          operationId: 'load-123',
          diagramId: 'test-diagram',
          data: { cells: [] },
          timestamp: Date.now(),
          metadata: {},
        }),
      );

      await service.initialize(initParams).toPromise();
    });

    it('should not add a type key to the nodes and edges sent for persistence', () => {
      const fakeNode = {
        id: 'n1',
        shape: 'process',
        isNode: () => true,
        isEdge: () => false,
        getAttrs: () => ({ body: { fill: '#fff' }, text: { text: 'P' } }),
        position: () => ({ x: 1, y: 2 }),
        size: () => ({ width: 10, height: 20 }),
        getZIndex: () => 1,
        getProp: () => undefined,
        getData: () => ({}),
        getParent: () => null,
      };
      const fakeEdge = {
        id: 'e1',
        shape: 'flow',
        isNode: () => false,
        isEdge: () => true,
        getSource: () => ({ cell: 'n1' }),
        getTarget: () => ({ cell: 'n1' }),
        getAttrs: () => ({ line: { stroke: '#000' } }),
        getVertices: () => [],
        getZIndex: () => 2,
        getData: () => ({}),
        getLabels: () => [],
      };
      mockDfdFacade.getGraph().getCells.mockReturnValue([fakeNode, fakeEdge]);

      // Deliberate access to the private method that builds the save payload.
      const privateService = service as unknown as {
        _getGraphData(): { nodes: unknown[]; edges: unknown[] } | null;
      };
      const data = JSON.parse(JSON.stringify(privateService._getGraphData()));

      expect(data.nodes).toHaveLength(1);
      expect(data.edges).toHaveLength(1);
      expect(Object.keys(data.nodes[0]).sort()).toEqual(
        ['attrs', 'data', 'id', 'position', 'shape', 'size'].sort(),
      );
      expect(Object.keys(data.edges[0]).sort()).toEqual(
        ['attrs', 'data', 'id', 'shape', 'source', 'target', 'vertices'].sort(),
      );
    });

    it('should save manually', () => {
      // mockPersistenceCoordinator.save is already set up to return success in beforeEach

      return new Promise<void>((resolve, reject) => {
        service.saveManually().subscribe({
          next: (result: boolean) => {
            expect(result).toBe(true);
            expect(mockPersistenceCoordinator.save).toHaveBeenCalled();

            const state = service.getState();
            expect(state.hasUnsavedChanges).toBe(false);
            expect(state.lastSaved).not.toBeNull();
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should load diagram, also over unsaved changes', () => {
      service['_hasUnsavedChanges'] = true;
      const loadResult: LoadResult = {
        success: true,
        diagramId: 'test-diagram',
        data: { cells: [] },
        source: 'api',
        timestamp: Date.now(),
      };

      mockPersistenceCoordinator.load.mockReturnValue(of(loadResult));

      return new Promise<void>((resolve, reject) => {
        service.loadDiagram().subscribe({
          next: (result: LoadResult) => {
            expect(result.success).toBe(true);
            expect(mockPersistenceCoordinator.load).toHaveBeenCalled();

            const state = service.getState();
            expect(state.hasUnsavedChanges).toBe(false);
            expect(state.lastSaved).not.toBeNull();
            resolve();
          },
          error: reject,
        });
      });
    });
  });

  describe('Export Functionality', () => {
    beforeEach(async () => {
      const initParams: DfdInitializationParams = {
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        containerElement: mockContainerElement,
        readOnly: false,
        autoSaveMode: 'auto',
      };

      mockPersistenceCoordinator.load.mockReturnValue(
        of({
          success: true,
          operationId: 'load-123',
          diagramId: 'test-diagram',
          data: { cells: [] },
          timestamp: Date.now(),
          metadata: {},
        }),
      );

      await service.initialize(initParams).toPromise();
    });

    it('should export diagram as PNG', () => {
      const mockGraph = {
        getSelectedCells: vi.fn(() => []),
        unselect: vi.fn(),
        toPNG: vi.fn((callback: (dataUri: string) => void) => {
          // Simulate X6's callback-based API with a base64 data URI
          callback(
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          );
        }),
      };

      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);

      return new Promise<void>((resolve, reject) => {
        service.exportDiagram('png').subscribe({
          next: (blob: Blob) => {
            expect(blob.type).toBe('image/png');
            expect(mockGraph.toPNG).toHaveBeenCalled();
            expect(mockGraph.toPNG).toHaveBeenCalledWith(
              expect.any(Function),
              expect.objectContaining({
                backgroundColor: 'white',
                padding: 20,
                quality: 1,
                beforeSerialize: expect.any(Function),
              }),
            );
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should export diagram as SVG', () => {
      const mockGraph = {
        getSelectedCells: vi.fn(() => []),
        unselect: vi.fn(),
        toSVG: vi.fn((callback: (svgString: string) => void) => {
          // Simulate X6's callback-based API
          callback('<svg>test</svg>');
        }),
      };

      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);

      return new Promise<void>((resolve, reject) => {
        service.exportDiagram('svg').subscribe({
          next: (blob: Blob) => {
            expect(blob.type).toBe('image/svg+xml');
            expect(mockGraph.toSVG).toHaveBeenCalled();
            expect(mockGraph.toSVG).toHaveBeenCalledWith(
              expect.any(Function),
              expect.objectContaining({ padding: 20 }),
            );
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should handle unsupported export formats', () => {
      return new Promise<void>((resolve, reject) => {
        service.exportDiagram('pdf').subscribe({
          next: () => reject(new Error('Should have failed')),
          error: error => {
            expect(error.message).toContain('Unsupported export format');
            resolve();
          },
        });
      });
    });
  });

  describe('Auto-Save Management', () => {
    it('should get auto-save state', () => {
      const state = service.getAutoSaveState();
      expect(state.enabled).toBeDefined();
      expect(state.hasUnsavedChanges).toBeDefined();
      expect(state.lastSaved).toBeDefined();
    });

    it('should enable auto-save', () => {
      service.enableAutoSave();
      const state = service.getAutoSaveState();
      expect(state.enabled).toBe(true);
    });

    it('should disable auto-save', () => {
      service.disableAutoSave();
      const state = service.getAutoSaveState();
      expect(state.enabled).toBe(false);
    });
  });

  describe('Auto-save on edits', () => {
    beforeEach(async () => {
      await firstValueFrom(
        service.initialize({
          diagramId: 'test-diagram',
          threatModelId: 'test-tm',
          containerElement: mockContainerElement,
          readOnly: false,
          autoSaveMode: 'auto',
        }),
      );
      mockDfdFacade.graphAdapter = {
        clearAllVisualEffects: vi.fn(),
        updateAllEmbeddingAppearances: vi.fn(),
        recalculateZOrder: vi.fn(),
        updateAllPortVisibility: vi.fn(),
      };
      mockPersistenceCoordinator.save.mockClear();
    });

    // The undo stack stops growing at its size limit and shrinks on undo (#1131)
    it.each([
      ['the undo stack is full', [50, 50, 50]],
      ['an undo shortened the undo stack', [3, 2]],
    ])('should save every edit when %s', (_case, undoStackSizes) => {
      for (const undoStackSize of undoStackSizes) {
        mockAppHistoryService.historyStateChange$.next({
          changeType: 'entry-added',
          undoStackSize,
        });
      }

      expect(mockPersistenceCoordinator.save).toHaveBeenCalledTimes(undoStackSizes.length);
    });

    it.each(['undo', 'redo'] as const)('should save after %s', async direction => {
      await firstValueFrom(service[direction]());

      expect(mockPersistenceCoordinator.save).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'in a collaboration session',
        () => {
          mockCollaborationService.isCollaborating.mockReturnValue(true);
          mockWebsocketCollaborationAdapter.requestUndo = vi.fn(() => of(undefined));
        },
      ],
      ['with autosave off', () => service.disableAutoSave()],
      [
        'when the undo fails',
        () =>
          mockAppHistoryService.undo.mockReturnValue(throwError(() => new Error('undo failed'))),
      ],
    ])('should send no save after an undo %s', async (_case, arrange) => {
      arrange();

      await firstValueFrom(service.undo()).catch(() => undefined);

      expect(mockPersistenceCoordinator.save).not.toHaveBeenCalled();
    });

    describe('saving as the editor is left (#1130)', () => {
      const whenSaved = (): ReturnType<typeof vi.fn> => {
        const loadable = vi.fn();
        pendingSaves.whenSaved('test-diagram').subscribe(loadable);
        return loadable;
      };

      it('counts as pending while the thumbnail is captured', async () => {
        let captured!: (svg: string) => void;
        const saved = firstValueFrom(
          service.saveWithThumbnail(() => new Promise<string>(resolve => (captured = resolve))),
        );
        const loadable = whenSaved();
        expect(loadable).not.toHaveBeenCalled();

        captured('svg');
        await saved;

        expect(mockPersistenceCoordinator.save.mock.calls[0][0].imageData).toEqual({ svg: 'svg' });
        expect(loadable).toHaveBeenCalled();
      });

      it('saves without a thumbnail when the capture fails', async () => {
        await firstValueFrom(service.saveWithThumbnail(() => Promise.reject(new Error('no svg'))));

        expect(mockPersistenceCoordinator.save).toHaveBeenCalledTimes(1);
        expect(whenSaved()).toHaveBeenCalled();
      });

      it('saves without a thumbnail when the capture never ends', async () => {
        vi.useFakeTimers();
        try {
          service.saveWithThumbnail(() => new Promise<string>(() => {})).subscribe();
          await vi.advanceTimersByTimeAsync(5000);

          expect(mockPersistenceCoordinator.save).toHaveBeenCalledTimes(1);
          expect(whenSaved()).toHaveBeenCalled();
        } finally {
          vi.useRealTimers();
        }
      });
    });

    describe('while another save is in flight (#1130)', () => {
      let responses: Subject<Partial<SaveResult>>[];

      const edit = (): void =>
        mockAppHistoryService.historyStateChange$.next({ changeType: 'entry-added' });
      const respond = (index: number, result: Partial<SaveResult>): void => {
        responses[index].next(result);
        responses[index].complete();
      };
      const sentImage = (index: number): unknown =>
        mockPersistenceCoordinator.save.mock.calls[index][0].imageData;

      beforeEach(() => {
        vi.useFakeTimers();
        responses = [];
        mockPersistenceCoordinator.save.mockImplementation(() => {
          const response = new Subject<Partial<SaveResult>>();
          responses.push(response);
          return response;
        });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      // The closing save of an editor that is gone can still be waiting (#1130)
      it('should load the diagram only after every save of it has finished', () => {
        edit();
        service.saveManually().subscribe();
        mockPersistenceCoordinator.load.mockClear();

        service.loadDiagram().subscribe();
        respond(0, { success: true });
        expect(mockPersistenceCoordinator.load).not.toHaveBeenCalled();

        respond(1, { success: false });
        expect(mockPersistenceCoordinator.load).toHaveBeenCalledTimes(1);
      });

      it('should not send a diagram that did not load', () => {
        const onError = vi.fn();
        mockDiagramLoadingService.isDiagramLoaded = false;

        edit();
        service.saveManuallyWithImage({ svg: 'image' }).subscribe({ error: onError });

        expect(responses).toHaveLength(0);
        expect(onError).toHaveBeenCalledTimes(1);
      });

      it('should hold later saves and send only the latest', () => {
        edit();
        edit();
        service.saveManuallyWithImage({ svg: 'latest' }).subscribe();
        expect(responses).toHaveLength(1);

        respond(0, { success: true });
        expect(responses).toHaveLength(2);
        expect(sentImage(1)).toEqual({ svg: 'latest' });

        respond(1, { success: true });
        expect(responses).toHaveLength(2);
      });

      it('should give a replaced manual save the result of the save that replaced it', () => {
        const results: boolean[] = [];
        edit();
        service.saveManuallyWithImage({ svg: 'kept' }).subscribe(result => results.push(result));
        edit();

        respond(0, { success: true });
        expect(results).toEqual([]);
        expect(sentImage(1)).toEqual({ svg: 'kept' });
        respond(1, { success: false });
        expect(results).toEqual([false]);
      });

      it('should keep the unsaved mark until the waiting save succeeds', () => {
        edit();
        edit();

        respond(0, { success: true });
        expect(service.getState().hasUnsavedChanges).toBe(true);
        respond(1, { success: true });
        expect(service.getState().hasUnsavedChanges).toBe(false);
      });

      it('should keep a waiting thumbnail when the next capture fails', () => {
        edit();
        service.saveManuallyWithImage({ svg: 'kept' }).subscribe();
        service.saveManuallyWithImage({ svg: undefined }).subscribe();

        respond(0, { success: true });
        expect(sentImage(1)).toEqual({ svg: 'kept' });
      });

      it('should send the waiting save after the one in flight throws', () => {
        edit();
        edit();
        expect(responses).toHaveLength(1);

        responses[0].error(new Error('connection lost'));

        expect(responses).toHaveLength(2);
      });

      it.each([undefined, 0, 503])('should retry once after a failure (status %s)', errorStatus => {
        edit();
        respond(0, { success: false, errorStatus });
        vi.advanceTimersByTime(4999);
        expect(responses).toHaveLength(1);

        vi.advanceTimersByTime(1);
        expect(responses).toHaveLength(2);

        respond(1, { success: false, errorStatus });
        vi.advanceTimersByTime(60000);
        expect(responses).toHaveLength(2);
        expect(service.getState().hasUnsavedChanges).toBe(true);
      });

      it.each([
        [undefined, false, 1],
        [0, false, 1],
        [500, false, 1],
        [401, false, 1],
        [401, true, 0],
        [409, false, 0],
      ])(
        'should report a failed manual save (status %s, already reported: %s) %s times (#1175)',
        (errorStatus, alreadyReported, times) => {
          const onFailed = vi.fn();
          service.saveFailed$.subscribe(onFailed);
          edit();
          service.saveManually().subscribe();
          // The manual save will store what the autosave could not
          respond(0, { success: false, errorStatus, alreadyReported });
          expect(onFailed).not.toHaveBeenCalled();

          respond(1, { success: false, errorStatus, alreadyReported });
          expect(onFailed).toHaveBeenCalledTimes(times);
        },
      );

      it('should report a failed autosave only once its retry has failed too (#1175)', () => {
        const onFailed = vi.fn();
        service.saveFailed$.subscribe(onFailed);
        edit();
        respond(0, { success: false, errorStatus: 500 });
        expect(onFailed).not.toHaveBeenCalled();

        vi.advanceTimersByTime(5000);
        respond(1, { success: false, errorStatus: 500 });
        expect(onFailed).toHaveBeenCalledTimes(1);
      });

      it('should not report a failed save without unsaved changes (#1175)', () => {
        const onFailed = vi.fn();
        service.saveFailed$.subscribe(onFailed);
        service.saveManuallyWithImage({ svg: 'thumbnail' }).subscribe();
        respond(0, { success: false, errorStatus: 500 });
        expect(onFailed).not.toHaveBeenCalled();
      });

      // The saved position could be mid-drag, and the drag may end without an edit
      it('should hold the retry until a drag has ended (#1178)', () => {
        edit();
        respond(0, { success: false });
        mockAppHistoryService.isGestureActive = true;
        vi.advanceTimersByTime(60000);
        expect(responses).toHaveLength(1);

        mockAppHistoryService.isGestureActive = false;
        vi.advanceTimersByTime(5000);
        expect(responses).toHaveLength(2);
      });

      it('should report a failed autosave at once when the editor has closed (#1178)', () => {
        const onFailed = vi.fn();
        service.saveFailed$.subscribe(onFailed);
        service.ngOnDestroy();
        edit();
        respond(0, { success: false, errorStatus: 500 });
        expect(onFailed).toHaveBeenCalledTimes(1);
      });

      it('should report, and not retry, a save refused for an active session (#1138)', () => {
        let refused = 0;
        service.saveRefused$.subscribe(() => refused++);
        edit();
        respond(0, { success: false, errorStatus: 409, errorCode: 'conflict' });
        vi.advanceTimersByTime(60000);

        expect(responses).toHaveLength(1);
        expect(refused).toBe(1);
      });

      it('should not save a read-only canvas, which may be stale (#1138)', () => {
        service.setReadOnlyMode(true);
        service.saveManually().subscribe({ error: () => undefined });

        expect(responses).toHaveLength(0);
      });

      it('should not retry a manual save', () => {
        service.saveManually().subscribe();
        respond(0, { success: false });
        vi.advanceTimersByTime(60000);

        expect(responses).toHaveLength(1);
      });

      // The history service records the last edit after this service is destroyed
      it('should save an edit recorded while the editor closes', () => {
        service.ngOnDestroy();
        edit();

        expect(responses).toHaveLength(1);
      });

      it('should drop the retry when a newer save is requested', () => {
        edit();
        respond(0, { success: false });
        edit();
        respond(1, { success: true });
        vi.advanceTimersByTime(60000);

        expect(responses).toHaveLength(2);
      });

      // A late retry could overwrite newer work
      it.each<[string, () => void]>([
        ['a session started', () => mockCollaborationService.isCollaborating.mockReturnValue(true)],
        ['the diagram was reloaded', () => service.loadDiagram().subscribe()],
        ['the editor closed', () => service.ngOnDestroy()],
      ])('should drop the retry when %s', (_case, change) => {
        edit();
        respond(0, { success: false });
        change();
        vi.advanceTimersByTime(60000);

        expect(responses).toHaveLength(1);
      });
    });

    describe('version check on saves (#1152)', () => {
      let saves: Subject<Partial<SaveResult>>[];
      let patches: Subject<{ version?: number }>[];

      const edit = (): void =>
        mockAppHistoryService.historyStateChange$.next({ changeType: 'entry-added' });
      const respond = (index: number, result: Partial<SaveResult>): void => {
        saves[index].next(result);
        saves[index].complete();
      };
      const respondPatch = (index: number, version: number): void => {
        patches[index].next({ version });
        patches[index].complete();
      };
      const sent = (index: number): any => mockPersistenceCoordinator.save.mock.calls[index][0];
      const load = async (version: number): Promise<void> => {
        mockPersistenceCoordinator.load.mockReturnValue(
          of({ success: true, data: { cells: [], version } }),
        );
        await firstValueFrom(service.loadDiagram());
      };
      const conflict = { success: false, errorStatus: 409, errorCode: 'version_mismatch' };

      beforeEach(async () => {
        saves = [];
        patches = [];
        mockPersistenceCoordinator.save.mockImplementation(() => {
          const response = new Subject<Partial<SaveResult>>();
          saves.push(response);
          return response;
        });
        mockThreatModelService.patchDiagramProperties.mockImplementation(() => {
          const response = new Subject<{ version?: number }>();
          patches.push(response);
          return response;
        });
        await load(5);
      });

      it('sends the version of the load, then that of each response', () => {
        edit();
        expect(sent(0).ifMatch).toBe(5);
        respond(0, { success: true, version: 6 });
        edit();

        expect(sent(1).ifMatch).toBe(6);
      });

      it('takes the version, name and flags of a resync', () => {
        mockAppDiagramResyncService.resyncCompleted$.next({
          success: true,
          diagram: {
            version: 9,
            name: 'Renamed',
            description: 'New',
            include_in_report: false,
            timmy_enabled: true,
          },
        });
        edit();

        expect(sent(0).ifMatch).toBe(9);
        expect(service.getState()).toMatchObject({
          diagramName: 'Renamed',
          diagramDescription: 'New',
          includeInReport: false,
          timmyEnabled: true,
        });
      });

      it.each([5, 8])(
        'keeps the version of a resync (%s) that a save in flight outlives',
        version => {
          edit();
          mockAppDiagramResyncService.resyncCompleted$.next({
            success: true,
            diagram: { version },
          });
          respond(0, { success: true, version: 6 });
          edit();

          expect(sent(1).ifMatch).toBe(version);
        },
      );

      it('sends no version over the WebSocket and keeps the held one', () => {
        mockCollaborationService.isCollaborating.mockReturnValue(true);
        edit();
        expect(sent(0).ifMatch).toBeUndefined();
        respond(0, { success: true });
        mockCollaborationService.isCollaborating.mockReturnValue(false);
        edit();

        expect(sent(1).ifMatch).toBe(5);
      });

      it('sends a cell save after a property edit in flight, with its version', () => {
        service.saveProperties({ name: 'a' }).subscribe();
        edit();
        expect(saves).toHaveLength(0);
        respondPatch(0, 6);

        expect(mockThreatModelService.patchDiagramProperties).toHaveBeenCalledWith(
          'test-tm',
          'test-diagram',
          { name: 'a' },
        );
        expect(sent(0).ifMatch).toBe(6);
      });

      it('sends a waiting property edit before a waiting cell save', () => {
        edit();
        edit();
        service.saveProperties({ name: 'a' }).subscribe();
        expect(patches).toHaveLength(0);
        respond(0, { success: true, version: 6 });

        expect(patches).toHaveLength(1);
        expect(saves).toHaveLength(1);
        respondPatch(0, 7);
        expect(sent(1).ifMatch).toBe(7);
      });

      it('keeps the held version when someone else also wrote', () => {
        service.saveProperties({ name: 'a' }).subscribe();
        respondPatch(0, 8);
        edit();

        expect(sent(0).ifMatch).toBe(5);
      });

      it('finishes a property edit nobody waits for, even one that throws', () => {
        mockThreatModelService.patchDiagramProperties.mockImplementationOnce(() => {
          throw new Error('no request');
        });
        const onError = vi.fn();
        const loadable = vi.fn();
        service.saveProperties({ name: 'a' }).subscribe({ error: onError });
        service.saveProperties({ name: 'b' }).subscribe().unsubscribe();
        pendingSaves.whenSaved('test-diagram').subscribe(loadable);

        expect(onError).toHaveBeenCalled();
        expect(patches).toHaveLength(1);
        expect(patches[0].observed).toBe(true);
        expect(loadable).not.toHaveBeenCalled();
        respondPatch(0, 6);
        expect(loadable).toHaveBeenCalled();
      });

      it('stops saving and reports a conflict', () => {
        const onConflict = vi.fn();
        const onRefused = vi.fn();
        const results: boolean[] = [];
        const completed = vi.fn();
        const loadable = vi.fn();
        const collect = { next: (r: boolean) => results.push(r), complete: completed };
        service.saveConflict$.subscribe(onConflict);
        service.saveRefused$.subscribe(onRefused);
        service.saveManually().subscribe(collect);
        edit();
        service.saveManually().subscribe(collect);
        pendingSaves.whenSaved('test-diagram').subscribe(loadable);

        respond(0, conflict);

        expect(results).toEqual([false, false]);
        expect(completed).toHaveBeenCalledTimes(2);
        expect(loadable).toHaveBeenCalled();
        expect(onConflict).toHaveBeenCalledTimes(1);
        expect(onRefused).not.toHaveBeenCalled();
        expect(service.getState().readOnly).toBe(true);
        expect(saves).toHaveLength(1);
        const onError = vi.fn();
        service.saveManually().subscribe({ error: onError });
        expect(onError).toHaveBeenCalled();
        expect(saves).toHaveLength(1);
      });

      it('reports nothing when a refused save had no changes to lose', () => {
        const onConflict = vi.fn();
        const onRefused = vi.fn();
        const results: boolean[] = [];
        service.saveConflict$.subscribe(onConflict);
        service.saveRefused$.subscribe(onRefused);
        service.saveManually().subscribe(result => results.push(result));

        respond(0, conflict);

        expect(results).toEqual([false]);
        expect(onConflict).not.toHaveBeenCalled();
        expect(onRefused).not.toHaveBeenCalled();
        expect(service.getState().readOnly).toBe(false);
      });

      it('overwrites with the canvas as it is now, then holds the new version', () => {
        edit();
        respond(0, conflict);
        // The component unlocks the editor before it overwrites
        service.setReadOnlyMode(false);
        mockDfdFacade.getGraph().getCells.mockClear();

        service.overwriteStoredDiagram().subscribe();

        expect(mockDfdFacade.getGraph().getCells).toHaveBeenCalled();
        expect(sent(1).ifMatch).toBe('*');
        respond(1, { success: true, version: 12 });
        edit();
        expect(sent(2).ifMatch).toBe(12);
      });

      it('overwrites with the thumbnail of the refused save', () => {
        edit();
        respond(0, { success: false, errorStatus: 0 });
        service.saveManuallyWithImage({ svg: 'thumbnail' }).subscribe();
        respond(1, conflict);
        service.setReadOnlyMode(false);

        service.overwriteStoredDiagram().subscribe();

        expect(sent(2).imageData).toEqual({ svg: 'thumbnail' });
      });

      it('reloads only once the writes in flight are stored', () => {
        mockAppDiagramResyncService.triggerResync.mockClear();
        service.saveProperties({ name: 'New' }).subscribe();

        service.reload().subscribe();
        expect(mockAppDiagramResyncService.triggerResync).not.toHaveBeenCalled();

        patches[0].next({ version: 6 });
        patches[0].complete();
        expect(mockAppDiagramResyncService.triggerResync).toHaveBeenCalledTimes(1);
      });

      it('ends a reload when a session sends its diagram, also while it waits for a save', () => {
        mockDiagramLoadingService.loadCellsIntoGraph = vi.fn();
        mockAppDiagramResyncService.triggerResync.mockClear();
        const done = vi.fn();
        service.saveProperties({ name: 'New' }).subscribe();
        service.reload().subscribe(done);

        diagramStateSyncSubject.next({ diagram_id: 'test-diagram', update_vector: 7, cells: [] });
        respondPatch(0, 6);

        expect(done).toHaveBeenCalledExactlyOnceWith(true);
        expect(mockAppDiagramResyncService.supersedeResync).toHaveBeenCalled();
        expect(mockAppDiagramResyncService.triggerResync).not.toHaveBeenCalled();
      });

      it('retries a failed overwrite with any version', async () => {
        vi.useFakeTimers();
        try {
          edit();
          respond(0, conflict);
          service.setReadOnlyMode(false);
          service.keepThumbnailForOverwrite(() => Promise.resolve('thumbnail'));
          service.overwriteStoredDiagram().subscribe();
          await vi.advanceTimersByTimeAsync(0);
          respond(1, { success: false, errorStatus: 0 });
          vi.advanceTimersByTime(5000);

          expect(saves).toHaveLength(3);
          expect(sent(2).ifMatch).toBe('*');
          expect(sent(2).imageData).toEqual({ svg: 'thumbnail' });
        } finally {
          vi.useRealTimers();
        }
      });

      it('overwrites with the thumbnail still being captured, or without it after 5 s (#1171)', async () => {
        vi.useFakeTimers();
        try {
          edit();
          respond(0, conflict);
          service.keepThumbnailForOverwrite(() => new Promise(() => {}));
          service.ngOnDestroy();
          const settled = vi.fn();
          service.overwriteStoredDiagram().subscribe();
          service.whenSettled().subscribe(settled);
          await vi.advanceTimersByTimeAsync(4999);
          expect(saves).toHaveLength(1);
          expect(settled).not.toHaveBeenCalled();

          await vi.advanceTimersByTimeAsync(1);
          expect(sent(1).ifMatch).toBe('*');
          respond(1, { success: true, version: 9 });
          expect(settled).toHaveBeenCalledWith(true);
        } finally {
          vi.useRealTimers();
        }
      });

      it('overwrites after the editor is left, and again after a failure', () => {
        edit();
        service.saveManuallyWithImage({ svg: 'thumbnail' }).subscribe();
        service.ngOnDestroy();
        respond(0, conflict);

        service.overwriteStoredDiagram().subscribe();
        respond(1, { success: false, errorStatus: 0 });
        service.overwriteStoredDiagram().subscribe();

        expect(saves).toHaveLength(3);
        for (const index of [1, 2]) {
          expect(sent(index).ifMatch).toBe('*');
          expect(sent(index).imageData).toEqual({ svg: 'thumbnail' });
        }
        expect(mockDfdFacade.setReadOnlyMode).not.toHaveBeenCalled();
      });
    });
  });

  describe('Selection Management', () => {
    beforeEach(async () => {
      const initParams: DfdInitializationParams = {
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        containerElement: mockContainerElement,
        readOnly: false,
        autoSaveMode: 'auto',
      };

      mockPersistenceCoordinator.load.mockReturnValue(
        of({
          success: true,
          operationId: 'load-123',
          diagramId: 'test-diagram',
          data: { cells: [] },
          timestamp: Date.now(),
          metadata: {},
        }),
      );

      await service.initialize(initParams).toPromise();
    });

    it('should select all cells', () => {
      const mockGraph = {
        selectAll: vi.fn(),
      };
      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);

      service.selectAll();
      expect(mockGraph.selectAll).toHaveBeenCalled();
    });

    it('should clear selection', () => {
      const mockCell1 = { id: 'cell-1' };
      const mockCell2 = { id: 'cell-2' };
      const mockGraph = {
        getSelectedCells: vi.fn().mockReturnValue([mockCell1, mockCell2]),
        getCellById: vi.fn((id: string) => (id === 'cell-1' ? mockCell1 : mockCell2)),
        unselect: vi.fn(),
      };
      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);

      service.clearSelection();
      expect(mockGraph.unselect).toHaveBeenCalledWith(mockCell1);
      expect(mockGraph.unselect).toHaveBeenCalledWith(mockCell2);
    });

    it('should get selected cells', () => {
      const mockGraph = {
        getSelectedCells: vi.fn(),
      };
      const mockCells = [{ id: 'cell-1' }, { id: 'cell-2' }];
      mockGraph.getSelectedCells.mockReturnValue(mockCells);
      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);

      const selectedIds = service.getSelectedCells();
      expect(selectedIds).toEqual(['cell-1', 'cell-2']);
    });

    it('should return empty array when no graph', () => {
      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(null);

      const selectedIds = service.getSelectedCells();
      expect(selectedIds).toEqual([]);
    });
  });

  describe('State Management', () => {
    it('should set read-only mode', () => {
      service.setReadOnly(true);
      const state = service.getState();
      expect(state.readOnly).toBe(true);

      service.setReadOnly(false);
      const updatedState = service.getState();
      expect(updatedState.readOnly).toBe(false);
    });

    it('should emit state changes', () => {
      let stateEmissions = 0;

      return new Promise<void>((resolve, _reject) => {
        service.state$.subscribe(state => {
          stateEmissions++;

          if (stateEmissions === 1) {
            // Initial state
            expect(state.readOnly).toBe(false);
          } else if (stateEmissions === 2) {
            // After setReadOnly
            expect(state.readOnly).toBe(true);
            resolve();
          }
        });

        service.setReadOnly(true);
      });
    });
  });

  describe('Event Handling', () => {
    beforeEach(async () => {
      const initParams: DfdInitializationParams = {
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        containerElement: mockContainerElement,
        readOnly: false,
        autoSaveMode: 'auto',
      };

      mockPersistenceCoordinator.load.mockReturnValue(
        of({
          success: true,
          operationId: 'load-123',
          diagramId: 'test-diagram',
          data: { cells: [] },
          timestamp: Date.now(),
          metadata: {},
        }),
      );

      await service.initialize(initParams).toPromise();
    });

    it('resizes the graph to the given container size', () => {
      // X6's resize() without arguments reuses its stored size, so the graph
      // must be given the current dimensions.
      const mockGraph = { resize: vi.fn() };
      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);

      service.handleWindowResize(1463, 372);

      expect(mockGraph.resize).toHaveBeenCalledWith(1463, 372);
    });

    it('skips the resize while the container has no size', () => {
      const mockGraph = { resize: vi.fn() };
      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);

      service.handleWindowResize(0, 0);

      expect(mockGraph.resize).not.toHaveBeenCalled();
    });

    it('should handle keyboard shortcuts', () => {
      const mockGraph = {
        selectAll: vi.fn(),
        getSelectedCells: vi.fn().mockReturnValue([]),
        getCellById: vi.fn(),
        unselect: vi.fn(),
        toJSON: vi.fn().mockReturnValue({ cells: [] }),
      };
      vi.spyOn(service, 'getGraph', 'get').mockReturnValue(mockGraph);

      // Test Ctrl+S (save) - spy on save method
      const saveSpy = vi.spyOn(service, 'saveManually').mockReturnValue(of(true));

      const saveEvent = new KeyboardEvent('keydown', { key: 's', ctrlKey: true });
      service.onKeyDown(saveEvent);
      expect(saveSpy).toHaveBeenCalled();

      // Test Ctrl+A (select all)
      const selectAllEvent = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true });
      service.onKeyDown(selectAllEvent);
      expect(mockGraph.selectAll).toHaveBeenCalled();

      // Test Escape (clear selection)
      const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape' });
      service.onKeyDown(escapeEvent);
      expect(mockGraph.getSelectedCells).toHaveBeenCalled();
    });

    it('should handle context menu', () => {
      const contextMenuEvent = new MouseEvent('contextmenu');
      vi.spyOn(contextMenuEvent, 'preventDefault');

      service.onContextMenu(contextMenuEvent);
      expect(contextMenuEvent.preventDefault).toHaveBeenCalled();
    });
  });

  describe('Cleanup and Destruction', () => {
    beforeEach(async () => {
      const initParams: DfdInitializationParams = {
        diagramId: 'test-diagram',
        threatModelId: 'test-tm',
        containerElement: mockContainerElement,
        readOnly: false,
        autoSaveMode: 'auto',
      };

      mockPersistenceCoordinator.load.mockReturnValue(
        of({
          success: true,
          operationId: 'load-123',
          diagramId: 'test-diagram',
          data: { cells: [] },
          timestamp: Date.now(),
          metadata: {},
        }),
      );

      await service.initialize(initParams).toPromise();
    });

    it('should destroy cleanly', () => {
      // mockPersistenceCoordinator.save is already set up to return success

      return new Promise<void>((resolve, reject) => {
        service.destroy().subscribe({
          next: () => {
            const state = service.getState();
            expect(state.initialized).toBe(false);
            expect(state.hasUnsavedChanges).toBe(false);
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should reset to initial state', () => {
      return new Promise<void>((resolve, reject) => {
        service.reset().subscribe({
          next: () => {
            const state = service.getState();
            expect(state.hasUnsavedChanges).toBe(false);
            expect(state.lastSaved).toBeNull();
            expect(state.error).toBeNull();

            const stats = service.getStats();
            expect(stats.totalOperations).toBe(0);
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should prevent operations on uninitialized system', () => {
      return new Promise<void>((resolve, reject) => {
        service.destroy().subscribe({
          next: () => {
            const operation: CreateNodeOperation = {
              id: 'op-123',
              type: 'create-node',
              source: 'user-interaction',
              priority: 'normal',
              timestamp: Date.now(),
              nodeData: {
                nodeType: 'process',
                position: { x: 100, y: 100 },
                size: { width: 120, height: 60 },
                label: 'Test Node',
                style: {},
                properties: {},
              },
            };

            service.executeOperation(operation).subscribe({
              next: () => reject(new Error('Should have prevented operation')),
              error: error => {
                expect(error.message).toContain('not initialized');
                resolve();
              },
            });
          },
          error: reject,
        });
      });
    });
  });

  describe('Statistics and Monitoring', () => {
    it('should reset statistics', () => {
      service.resetStats();
      const stats = service.getStats();

      expect(stats.totalOperations).toBe(0);
      expect(stats.operationsPerMinute).toBe(0);
      expect(stats.errorRate).toBe(0);
      expect(stats.collaborativeOperations).toBe(0);
      expect(stats.autoSaves).toBe(0);
    });
  });
});
