/**
 * Unit tests for AppDiagramLoadingService
 * Tests: Vitest Framework
 * Run: pnpm test -- src/app/pages/dfd/application/services/app-diagram-loading.service.spec.ts
 * Policy: No tests are skipped or disabled
 */

import '@angular/compiler';
import { vi, expect, beforeEach, afterEach, describe, it } from 'vitest';
import type { Cell } from '@antv/x6';
import { AppDiagramLoadingService } from './app-diagram-loading.service';
import {
  createMockLogger,
  createMockAppStateService,
  createMockHistoryService,
  createMockOperationStateManager,
  createMockDiagramService,
  createMockNodeConfigurationService,
  createMockX6GraphAdapter,
  createMockGraph,
} from './test-helpers/mock-services';

describe('AppDiagramLoadingService', () => {
  let service: AppDiagramLoadingService;
  let mockLogger: ReturnType<typeof createMockLogger>;
  let mockNodeConfigurationService: ReturnType<typeof createMockNodeConfigurationService>;
  let mockDiagramService: ReturnType<typeof createMockDiagramService>;
  let mockOperationStateManager: ReturnType<typeof createMockOperationStateManager>;
  let mockHistoryService: ReturnType<typeof createMockHistoryService>;
  let mockAppStateService: ReturnType<typeof createMockAppStateService>;
  let mockGraph: ReturnType<typeof createMockGraph>;
  let mockX6GraphAdapter: ReturnType<typeof createMockX6GraphAdapter>;
  let mockDfdIcon: { applyIconsOnLoad: ReturnType<typeof vi.fn> };

  const mockCells = [
    { id: 'cell1', shape: 'process', x: 100, y: 100 },
    { id: 'cell2', shape: 'actor', x: 200, y: 200 },
    { id: 'cell3', shape: 'store', x: 300, y: 300 },
  ];

  beforeEach(() => {
    vi.clearAllMocks();

    // Create mocks using shared factories
    mockLogger = createMockLogger();
    mockNodeConfigurationService = createMockNodeConfigurationService();
    mockDiagramService = createMockDiagramService();
    mockOperationStateManager = createMockOperationStateManager();
    mockHistoryService = createMockHistoryService();
    mockAppStateService = createMockAppStateService();
    mockGraph = createMockGraph();
    mockX6GraphAdapter = createMockX6GraphAdapter();
    mockDfdIcon = { applyIconsOnLoad: vi.fn() };

    // Create service with mocks
    service = new AppDiagramLoadingService(
      mockLogger,
      mockNodeConfigurationService,
      mockDiagramService,
      mockOperationStateManager,
      mockHistoryService,
      mockAppStateService,
      {
        calculateEmbeddingFillColor: vi.fn(() => 'rgb(230, 240, 255)'),
        calculateEmbeddingOpacity: vi.fn(() => 0.9),
      } as never,
      mockDfdIcon as never,
    );
  });

  afterEach(() => {
    // Service doesn't have ngOnDestroy
  });

  describe('Service Initialization', () => {
    it('should create the service', () => {
      expect(service).toBeDefined();
    });
  });

  describe('isDiagramLoaded', () => {
    const load = (): void =>
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-1', mockX6GraphAdapter);

    it('reports whether each load put the cells in the graph (#1130)', () => {
      const reports: string[] = [];
      service.cellsLoaded$.subscribe(outcome => reports.push(outcome));
      mockDiagramService.loadDiagramCellsBatch.mockImplementationOnce(() => {
        throw new Error('bad cell');
      });

      expect(load).toThrow('bad cell');
      load();

      expect(reports).toEqual(['failed', 'loaded']);
    });

    it('is false while some cells did not load, so they are not saved away (#1142)', () => {
      const reports: string[] = [];
      service.cellsLoaded$.subscribe(outcome => reports.push(outcome));
      mockDiagramService.loadDiagramCellsBatch.mockReturnValueOnce({ failedCellIds: ['bad'] });

      load();
      expect(service.isDiagramLoaded).toBe(false);
      load();
      expect(service.isDiagramLoaded).toBe(true);
      expect(reports).toEqual(['incomplete', 'loaded']);
    });

    it('is true once the cells are in the graph', () => {
      expect(service.isDiagramLoaded).toBe(false);
      load();
      expect(service.isDiagramLoaded).toBe(true);
    });

    it('is false after a reload that threw, which leaves the graph incomplete', () => {
      load();
      mockDiagramService.loadDiagramCellsBatch.mockImplementation(() => {
        throw new Error('bad cells');
      });

      expect(load).toThrow('bad cells');
      expect(service.isDiagramLoaded).toBe(false);
    });
  });

  describe('loadCellsIntoGraph()', () => {
    it.each(['collaboration-sync', 'resync', 'initial-load'])(
      'applies icons, auto-layout and lock badges inside the suppression window (%s)',
      source => {
        service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-1', mockX6GraphAdapter, {
          source,
        });
        expect(mockDfdIcon.applyIconsOnLoad).toHaveBeenCalledTimes(1);
        expect(mockDfdIcon.applyIconsOnLoad).toHaveBeenCalledWith(mockGraph);
        const iconOrder = mockDfdIcon.applyIconsOnLoad.mock.invocationCallOrder[0];
        const setCalls = mockAppStateService.setApplyingRemoteChange.mock.invocationCallOrder;
        expect(iconOrder).toBeGreaterThan(setCalls[0]);
        expect(iconOrder).toBeLessThan(setCalls[setCalls.length - 1]);
      },
    );

    it('finishes the load and logs when applying icons throws', () => {
      mockDfdIcon.applyIconsOnLoad.mockImplementation(() => {
        throw new Error('layout failed');
      });

      expect(() =>
        service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-1', mockX6GraphAdapter),
      ).not.toThrow();
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to apply icons after diagram load',
        expect.any(Error),
      );
      expect(mockHistoryService.clear).toHaveBeenCalled();
      const setCalls = mockAppStateService.setApplyingRemoteChange.mock.calls;
      expect(setCalls[setCalls.length - 1]).toEqual([false]);
    });

    it('should load cells with default options', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockDiagramService.loadDiagramCellsBatch).toHaveBeenCalledWith(
        mockCells,
        mockGraph,
        'diagram-123',
        mockNodeConfigurationService,
      );
      expect(mockHistoryService.clear).toHaveBeenCalled();
      expect(mockX6GraphAdapter.updateAllEmbeddingAppearances).toHaveBeenCalled();
      expect(mockX6GraphAdapter.recalculateZOrder).toHaveBeenCalled();
      expect(mockGraph.zoomToFit).toHaveBeenCalledWith({ padding: 20, maxScale: 1.25 });
    });

    it('should clear existing cells when clearExisting is true', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter, {
        clearExisting: true,
      });

      expect(mockGraph.clearCells).toHaveBeenCalled();
      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'AppDiagramLoadingService',
        'Cleared existing cells from graph',
      );
    });

    it('should not clear cells when clearExisting is false', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter, {
        clearExisting: false,
      });

      expect(mockGraph.clearCells).not.toHaveBeenCalled();
    });

    it('should set and restore isApplyingRemoteChange flag', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockAppStateService.setApplyingRemoteChange).toHaveBeenCalledWith(true);
      expect(mockAppStateService.setApplyingRemoteChange).toHaveBeenCalledWith(false);
      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'AppDiagramLoadingService',
        'Set isApplyingRemoteChange flag - broadcasts suppressed',
      );
      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'AppDiagramLoadingService',
        'Cleared isApplyingRemoteChange flag - broadcasts restored',
      );
    });

    it('should not modify isApplyingRemoteChange if already true', () => {
      mockAppStateService.getCurrentState.mockReturnValue({
        isApplyingRemoteChange: true,
        isApplyingUndoRedo: false,
      });

      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      // Should be called once by getCurrentState check, but not restored
      expect(mockAppStateService.setApplyingRemoteChange).not.toHaveBeenCalled();
    });

    it('should update embedding appearances when updateEmbedding is true', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter, {
        updateEmbedding: true,
      });

      expect(mockX6GraphAdapter.updateAllEmbeddingAppearances).toHaveBeenCalled();
      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'AppDiagramLoadingService',
        'Updated embedding appearances after cell loading',
      );
    });

    it('should infer customFill for legacy nodes before updating embedding appearances', () => {
      const setData = vi.fn();
      const legacyNode = {
        id: 'n1',
        shape: 'security-boundary',
        isNode: () => true,
        getData: () => ({ customStyles: true }),
        getAttrByPath: () => ({ fill: '#123456' }),
        setData,
      };
      mockGraph.getCells.mockReturnValue([legacyNode] as unknown as Cell[]);
      const order: string[] = [];
      setData.mockImplementation(() => order.push('migrate'));
      mockX6GraphAdapter.updateAllEmbeddingAppearances.mockImplementation(() =>
        order.push('embed'),
      );

      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(setData).toHaveBeenCalledWith(
        { customStyles: true, customFill: true },
        { silent: true },
      );
      expect(order).toEqual(['migrate', 'embed']);
    });

    it('should not update embedding when updateEmbedding is false', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter, {
        updateEmbedding: false,
      });

      expect(mockX6GraphAdapter.updateAllEmbeddingAppearances).not.toHaveBeenCalled();
    });

    it('should always recalculate z-order after loading', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockX6GraphAdapter.recalculateZOrder).toHaveBeenCalled();
      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'AppDiagramLoadingService',
        'Recalculated z-order after diagram load',
      );
    });

    it('should zoom to fit when cells are loaded', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockGraph.zoomToFit).toHaveBeenCalledWith({ padding: 20, maxScale: 1.25 });
      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'AppDiagramLoadingService',
        'Centered and fitted diagram to viewport',
      );
    });

    it('should not zoom to fit when no cells are loaded', () => {
      service.loadCellsIntoGraph([], mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockGraph.zoomToFit).not.toHaveBeenCalled();
    });

    it('should clear history service after loading', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockHistoryService.clear).toHaveBeenCalled();
      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'AppDiagramLoadingService',
        'Cleared AppHistoryService history after diagram load',
      );
    });

    it('should log source when provided', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter, {
        source: 'initial-load',
      });

      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'DfdDiagram',
        'Loading diagram cells into graph',
        expect.objectContaining({
          source: 'initial-load',
        }),
      );
    });

    it('should use "unknown" as default source', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'DfdDiagram',
        'Loading diagram cells into graph',
        expect.objectContaining({
          source: 'unknown',
        }),
      );
    });

    it('should log cell information before loading', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'DfdDiagram',
        'Loading diagram cells into graph',
        expect.objectContaining({
          cellCount: 3,
          diagramId: 'diagram-123',
          cells: [
            { id: 'cell1', shape: 'process' },
            { id: 'cell2', shape: 'actor' },
            { id: 'cell3', shape: 'store' },
          ],
        }),
      );
    });

    it('should log graph state after loading', () => {
      // Id-only stand-ins: the service only logs the cell count
      mockGraph.getCells.mockReturnValue([
        { id: 'cell1', isNode: () => false },
        { id: 'cell2', isNode: () => false },
        { id: 'cell3', isNode: () => false },
      ] as unknown as Cell[]);

      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockLogger.debugComponent).toHaveBeenCalledWith(
        'AppDiagramLoadingService',
        'Graph state after loading',
        expect.objectContaining({
          totalCellsInGraph: 3,
          cellIds: ['cell1', 'cell2', 'cell3'],
        }),
      );
    });
  });

  describe('Error Handling', () => {
    it('should restore state flags even when loading throws error', () => {
      mockDiagramService.loadDiagramCellsBatch.mockImplementation(() => {
        throw new Error('Loading failed');
      });

      expect(() => {
        service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);
      }).toThrow('Loading failed');

      // Verify cleanup happened despite error
      expect(mockAppStateService.setApplyingRemoteChange).toHaveBeenCalledWith(false);
    });

    it('should log error when loading fails', () => {
      const error = new Error('Loading failed');
      mockDiagramService.loadDiagramCellsBatch.mockImplementation(() => {
        throw error;
      });

      expect(() => {
        service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);
      }).toThrow('Loading failed');

      expect(mockLogger.error).toHaveBeenCalledWith('Error loading diagram cells', error);
    });

    it('should rethrow error after cleanup', () => {
      mockDiagramService.loadDiagramCellsBatch.mockImplementation(() => {
        throw new Error('Loading failed');
      });

      expect(() => {
        service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);
      }).toThrow('Loading failed');
    });

    it('restores isApplyingRemoteChange when clearing the history throws', () => {
      mockHistoryService.clear.mockImplementation(() => {
        throw new Error('clear failed');
      });

      expect(() => {
        service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);
      }).toThrow('clear failed');
      expect(mockAppStateService.setApplyingRemoteChange).toHaveBeenLastCalledWith(false);
    });

    it('should not restore isApplyingRemoteChange if it was already true', () => {
      mockAppStateService.getCurrentState.mockReturnValue({
        isApplyingRemoteChange: true,
        isApplyingUndoRedo: false,
      });

      mockDiagramService.loadDiagramCellsBatch.mockImplementation(() => {
        throw new Error('Loading failed');
      });

      expect(() => {
        service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);
      }).toThrow('Loading failed');

      // Should not call setApplyingRemoteChange at all
      expect(mockAppStateService.setApplyingRemoteChange).not.toHaveBeenCalled();
    });
  });

  describe('Edge Cases', () => {
    it('should handle empty cell array', () => {
      service.loadCellsIntoGraph([], mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockDiagramService.loadDiagramCellsBatch).toHaveBeenCalledWith(
        [],
        mockGraph,
        'diagram-123',
        mockNodeConfigurationService,
      );
      expect(mockGraph.zoomToFit).not.toHaveBeenCalled();
    });

    it('should handle cells with minimal properties', () => {
      const minimalCells = [{ id: 'cell1', shape: 'process' }];

      service.loadCellsIntoGraph(minimalCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(mockDiagramService.loadDiagramCellsBatch).toHaveBeenCalledWith(
        minimalCells,
        mockGraph,
        'diagram-123',
        mockNodeConfigurationService,
      );
    });

    it('should handle all options set to false', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter, {
        clearExisting: false,
        updateEmbedding: false,
      });

      expect(mockGraph.clearCells).not.toHaveBeenCalled();
      expect(mockX6GraphAdapter.updateAllEmbeddingAppearances).not.toHaveBeenCalled();
      // Z-order should still be recalculated
      expect(mockX6GraphAdapter.recalculateZOrder).toHaveBeenCalled();
    });

    it('should handle all options set to true', () => {
      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter, {
        clearExisting: true,
        updateEmbedding: true,
      });

      expect(mockGraph.clearCells).toHaveBeenCalled();
      expect(mockX6GraphAdapter.updateAllEmbeddingAppearances).toHaveBeenCalled();
      expect(mockX6GraphAdapter.recalculateZOrder).toHaveBeenCalled();
    });
  });

  describe('State Management Flow', () => {
    it('should set states in correct order', () => {
      const callOrder: string[] = [];

      mockAppStateService.setApplyingRemoteChange.mockImplementation((value: boolean) => {
        callOrder.push(`remote:${value}`);
      });
      mockDiagramService.loadDiagramCellsBatch.mockImplementation(() => {
        callOrder.push('load');
        return { failedCellIds: [], relationshipFixesApplied: false };
      });

      service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);

      expect(callOrder).toEqual(['remote:true', 'load', 'remote:false']);
    });

    it('should maintain state consistency even with nested errors', () => {
      mockX6GraphAdapter.updateAllEmbeddingAppearances.mockImplementation(() => {
        throw new Error('Embedding update failed');
      });

      expect(() => {
        service.loadCellsIntoGraph(mockCells, mockGraph, 'diagram-123', mockX6GraphAdapter);
      }).toThrow('Embedding update failed');

      // State should still be restored
      expect(mockAppStateService.setApplyingRemoteChange).toHaveBeenCalledWith(false);
    });
  });
});
