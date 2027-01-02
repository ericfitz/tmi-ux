/**
 * Tests for InfraRestPersistenceStrategy
 *
 * Covers: save/load operations via REST API, error handling,
 * data transformation, and missing field validation.
 */

import '@angular/compiler';

import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { LoggerService } from '../../../../core/services/logger.service';
import { AppDiagramService } from '../../application/services/app-diagram.service';
import { ThreatModelService } from '../../../tm/services/threat-model.service';
import {
  SaveOperation,
  SaveResult,
  LoadOperation,
} from '../../application/services/app-persistence-coordinator.service';
import { InfraRestPersistenceStrategy } from './infra-rest-persistence.strategy';
import { createMockLoggerService } from '@testing/mocks';

describe('InfraRestPersistenceStrategy', () => {
  let strategy: InfraRestPersistenceStrategy;
  let loggerService: LoggerService;
  let mockDiagramService: { loadDiagram: ReturnType<typeof vi.fn> };
  let mockThreatModelService: {
    patchDiagramCells: ReturnType<typeof vi.fn>;
    patchDiagramWithImage: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    loggerService = createMockLoggerService();

    mockDiagramService = {
      loadDiagram: vi.fn(),
    };

    mockThreatModelService = {
      patchDiagramCells: vi.fn(),
      patchDiagramWithImage: vi.fn(),
    };

    strategy = new InfraRestPersistenceStrategy(
      loggerService,
      mockDiagramService as unknown as AppDiagramService,
      mockThreatModelService as unknown as ThreatModelService,
    );
  });

  describe('save()', () => {
    it('should save successfully with valid threatModelId and data', () => {
      const mockResponse = { update_vector: 5, cells: [] };
      mockThreatModelService.patchDiagramCells.mockReturnValue(of(mockResponse));

      const operation: SaveOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
        data: {
          nodes: [{ id: 'n1', shape: 'rect' }],
          edges: [{ id: 'e1', shape: 'flow' }],
        },
      };

      let result: any;
      strategy.save(operation).subscribe(r => (result = r));

      expect(result.success).toBe(true);
      expect(result.diagramId).toBe('diagram-1');
      expect(result.metadata?.update_vector).toBe(5);
      expect(result.metadata?.cellsSaved).toBe(2);

      // Verify cells were combined from nodes + edges
      expect(mockThreatModelService.patchDiagramCells).toHaveBeenCalledWith(
        'tm-1',
        'diagram-1',
        [
          { id: 'n1', shape: 'rect' },
          { id: 'e1', shape: 'flow' },
        ],
        undefined,
      );
    });

    it('should return failure when threatModelId is missing', () => {
      const operation: SaveOperation = {
        diagramId: 'diagram-1',
        threatModelId: '',
        data: { nodes: [], edges: [] },
      };

      let result: any;
      strategy.save(operation).subscribe(r => (result = r));

      expect(result.success).toBe(false);
      expect(result.error).toContain('Threat model ID is required');
      expect(mockThreatModelService.patchDiagramCells).not.toHaveBeenCalled();
    });

    it('should handle API error gracefully and return failure result', () => {
      mockThreatModelService.patchDiagramCells.mockReturnValue(
        throwError(() => new Error('Network timeout')),
      );

      const operation: SaveOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
        data: { nodes: [{ id: 'n1' }], edges: [] },
      };

      let result: any;
      strategy.save(operation).subscribe(r => (result = r));

      expect(result.success).toBe(false);
      expect(result.error).toContain('REST save failed');
      expect(result.error).toContain('Network timeout');
    });

    it('should report the HTTP status of a failed save', () => {
      mockThreatModelService.patchDiagramCells.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 409 })),
      );

      let result: SaveResult | undefined;
      strategy
        .save({ diagramId: 'diagram-1', threatModelId: 'tm-1', data: { nodes: [], edges: [] } })
        .subscribe(r => (result = r));

      expect(result).toMatchObject({ success: false, errorStatus: 409 });
    });

    it.each([
      [403, true],
      [500, false],
    ])('should tell whether the user already knows of a %s: %s', (status, alreadyReported) => {
      mockThreatModelService.patchDiagramCells.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status })),
      );
      const onResult = vi.fn();
      strategy
        .save({ diagramId: 'diagram-1', threatModelId: 'tm-1', data: { nodes: [], edges: [] } })
        .subscribe(onResult);
      expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ alreadyReported }));
    });

    it.each([{ imageData: undefined }, { imageData: { svg: '<svg/>' } }])(
      'should send ifMatch and return the new version with image $imageData',
      ({ imageData }) => {
        const method = imageData
          ? mockThreatModelService.patchDiagramWithImage
          : mockThreatModelService.patchDiagramCells;
        method.mockReturnValue(of({ version: 6 }));

        let result: SaveResult | undefined;
        strategy
          .save({
            diagramId: 'diagram-1',
            threatModelId: 'tm-1',
            data: { nodes: [], edges: [] },
            imageData,
            ifMatch: 5,
          })
          .subscribe(r => (result = r));

        expect(method.mock.calls[0].at(-1)).toBe(5);
        expect(result).toMatchObject({ success: true, version: 6 });
      },
    );

    it('should report the error code of a refused save', () => {
      mockThreatModelService.patchDiagramCells.mockReturnValue(
        throwError(
          () => new HttpErrorResponse({ status: 409, error: { error: 'version_mismatch' } }),
        ),
      );

      let result: SaveResult | undefined;
      strategy
        .save({ diagramId: 'diagram-1', threatModelId: 'tm-1', data: { nodes: [], edges: [] } })
        .subscribe(r => (result = r));

      expect(result).toMatchObject({
        success: false,
        errorStatus: 409,
        errorCode: 'version_mismatch',
      });
    });

    it('should handle data with empty nodes and edges arrays', () => {
      const mockResponse = { update_vector: 1, cells: [] };
      mockThreatModelService.patchDiagramCells.mockReturnValue(of(mockResponse));

      const operation: SaveOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
        data: { nodes: [], edges: [] },
      };

      let result: any;
      strategy.save(operation).subscribe(r => (result = r));

      expect(result.success).toBe(true);
      expect(result.metadata?.cellsSaved).toBe(0);
      expect(mockThreatModelService.patchDiagramCells).toHaveBeenCalledWith(
        'tm-1',
        'diagram-1',
        [],
        undefined,
      );
    });

    it('should handle data with missing nodes or edges gracefully', () => {
      const mockResponse = { update_vector: 1, cells: [] };
      mockThreatModelService.patchDiagramCells.mockReturnValue(of(mockResponse));

      const operation: SaveOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
        data: {}, // No nodes or edges properties
      };

      let result: any;
      strategy.save(operation).subscribe(r => (result = r));

      expect(result.success).toBe(true);
      expect(mockThreatModelService.patchDiagramCells).toHaveBeenCalledWith(
        'tm-1',
        'diagram-1',
        [],
        undefined,
      );
    });

    it('should handle API error without message property', () => {
      mockThreatModelService.patchDiagramCells.mockReturnValue(throwError(() => ({ status: 500 })));

      const operation: SaveOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
        data: { nodes: [], edges: [] },
      };

      let result: any;
      strategy.save(operation).subscribe(r => (result = r));

      expect(result.success).toBe(false);
      expect(result.error).toContain('Unknown error');
    });

    it('should call patchDiagramWithImage when imageData.svg is present', () => {
      const mockResponse = { update_vector: 6, cells: [] };
      mockThreatModelService.patchDiagramWithImage.mockReturnValue(of(mockResponse));

      const operation: SaveOperation = {
        diagramId: 'diag-1',
        threatModelId: 'tm-1',
        data: { nodes: [{ id: 'n1', shape: 'process' }], edges: [] },
        imageData: { svg: 'base64svgdata' },
      };

      let result: any;
      strategy.save(operation).subscribe(r => (result = r));

      expect(result.success).toBe(true);
      expect(mockThreatModelService.patchDiagramWithImage).toHaveBeenCalledWith(
        'tm-1',
        'diag-1',
        expect.any(Array),
        { svg: 'base64svgdata' },
        undefined,
      );
      expect(mockThreatModelService.patchDiagramCells).not.toHaveBeenCalled();
    });

    it('should call patchDiagramCells when imageData is absent', () => {
      const mockResponse = { update_vector: 3, cells: [] };
      mockThreatModelService.patchDiagramCells.mockReturnValue(of(mockResponse));

      const operation: SaveOperation = {
        diagramId: 'diag-1',
        threatModelId: 'tm-1',
        data: { nodes: [{ id: 'n1', shape: 'process' }], edges: [] },
      };

      let result: any;
      strategy.save(operation).subscribe(r => (result = r));

      expect(result.success).toBe(true);
      expect(mockThreatModelService.patchDiagramCells).toHaveBeenCalled();
      expect(mockThreatModelService.patchDiagramWithImage).not.toHaveBeenCalled();
    });
  });

  describe('load()', () => {
    it('should load diagram successfully', () => {
      const mockDiagram = {
        success: true,
        diagram: {
          cells: [{ id: 'n1', shape: 'rect' }],
          name: 'Test Diagram',
          description: 'A test',
          threatModelId: 'tm-1',
          threatModelName: 'Test TM',
          update_vector: 3,
          version: 7,
          timmy_enabled: false,
        },
      };
      mockDiagramService.loadDiagram.mockReturnValue(of(mockDiagram));

      const operation: LoadOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
      };

      let result: any;
      strategy.load(operation).subscribe(r => (result = r));

      expect(result.success).toBe(true);
      expect(result.diagramId).toBe('diagram-1');
      expect(result.source).toBe('api');
      expect(result.data.cells).toHaveLength(1);
      expect(result.data.update_vector).toBe(3);
      expect(result.data.version).toBe(7);
      expect(result.data.timmy_enabled).toBe(false);
    });

    it('should return failure when threatModelId is missing', () => {
      const operation: LoadOperation = {
        diagramId: 'diagram-1',
        threatModelId: '',
      };

      let result: any;
      strategy.load(operation).subscribe(r => (result = r));

      expect(result.success).toBe(false);
      expect(result.error).toContain('Threat model ID is required');
      expect(mockDiagramService.loadDiagram).not.toHaveBeenCalled();
    });

    it('should handle load failure from diagram service', () => {
      mockDiagramService.loadDiagram.mockReturnValue(
        of({
          success: false,
          error: 'Diagram not found',
        }),
      );

      const operation: LoadOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
      };

      let result: any;
      strategy.load(operation).subscribe(r => (result = r));

      expect(result.success).toBe(false);
      expect(result.error).toBe('Diagram not found');
    });

    it('should handle API network error gracefully', () => {
      mockDiagramService.loadDiagram.mockReturnValue(
        throwError(() => new Error('Connection refused')),
      );

      const operation: LoadOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
      };

      let result: any;
      strategy.load(operation).subscribe(r => (result = r));

      expect(result.success).toBe(false);
      expect(result.error).toContain('REST load failed');
      expect(result.error).toContain('Connection refused');
    });

    it('should handle load result with no diagram data', () => {
      mockDiagramService.loadDiagram.mockReturnValue(
        of({
          success: true,
          diagram: {
            cells: null,
            name: 'Empty Diagram',
            update_vector: 0,
          },
        }),
      );

      const operation: LoadOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
      };

      let result: any;
      strategy.load(operation).subscribe(r => (result = r));

      expect(result.success).toBe(true);
      expect(result.data.cells).toEqual([]);
    });

    it('should handle load failure with no error message', () => {
      mockDiagramService.loadDiagram.mockReturnValue(
        of({
          success: false,
        }),
      );

      const operation: LoadOperation = {
        diagramId: 'diagram-1',
        threatModelId: 'tm-1',
      };

      let result: any;
      strategy.load(operation).subscribe(r => (result = r));

      expect(result.success).toBe(false);
      expect(result.error).toBe('Failed to load diagram');
    });
  });
});
