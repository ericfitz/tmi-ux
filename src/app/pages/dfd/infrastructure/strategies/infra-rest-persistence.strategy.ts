/**
 * REST API persistence strategy
 * Handles save/load operations via HTTP API
 */

import { HttpErrorResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';
import { map, catchError } from 'rxjs/operators';

import { isAlreadyReported } from '../../../../shared/utils/http-error.utils';
import { LoggerService } from '../../../../core/services/logger.service';
import { AppDiagramService } from '../../application/services/app-diagram.service';
import { ThreatModelService } from '../../../tm/services/threat-model.service';
import {
  SaveOperation,
  SaveResult,
  LoadOperation,
  LoadResult,
} from '../../application/services/app-persistence-coordinator.service';

@Injectable()
export class InfraRestPersistenceStrategy {
  readonly type = 'rest' as const;

  constructor(
    private readonly logger: LoggerService,
    private readonly diagramService: AppDiagramService,
    private readonly threatModelService: ThreatModelService,
  ) {
    this.logger.debugComponent('InfraRestPersistenceStrategy', 'initialized');
  }

  save(operation: SaveOperation): Observable<SaveResult> {
    this.logger.debugComponent('InfraRestPersistenceStrategy', 'save operation started', {
      diagramId: operation.diagramId,
    });

    // Get threatModelId from operation
    const threatModelId = operation.threatModelId;
    if (!threatModelId) {
      const errorMessage = 'Threat model ID is required for saving diagram';
      this.logger.error(errorMessage, { diagramId: operation.diagramId });
      return of({
        success: false,
        operationId: `save-${Date.now()}`,
        diagramId: operation.diagramId,
        timestamp: Date.now(),
        error: errorMessage,
      });
    }

    // Convert the diagram data to cells format
    // operation.data is in format { nodes: [], edges: [] } from X6's toJSON()
    // Just combine them into a single cells array
    const cells = [...(operation.data.nodes || []), ...(operation.data.edges || [])];

    this.logger.debugComponent('InfraRestPersistenceStrategy', 'cells prepared', {
      diagramId: operation.diagramId,
      totalCells: cells.length,
      nodes: operation.data.nodes?.length || 0,
      edges: operation.data.edges?.length || 0,
    });

    // Choose API method based on whether image data is present
    const apiCall = operation.imageData?.svg
      ? this.threatModelService.patchDiagramWithImage(
          threatModelId,
          operation.diagramId,
          cells,
          operation.imageData,
          operation.ifMatch,
        )
      : this.threatModelService.patchDiagramCells(
          threatModelId,
          operation.diagramId,
          cells,
          operation.ifMatch,
        );

    return apiCall.pipe(
      map(response => {
        this.logger.debugComponent('InfraRestPersistenceStrategy', 'save completed successfully', {
          diagramId: operation.diagramId,
          updateVector: response.update_vector,
        });
        return {
          success: true,
          operationId: `save-${Date.now()}`,
          diagramId: operation.diagramId,
          timestamp: Date.now(),
          version: response.version,
          metadata: {
            update_vector: response.update_vector, // Pass to auto-save manager
            cellsSaved: cells.length,
          },
        };
      }),
      catchError(error => {
        const errorMessage = `REST save failed: ${error.message || 'Unknown error'}`;
        this.logger.error(errorMessage, {
          diagramId: operation.diagramId,
          error,
        });
        const httpError = error instanceof HttpErrorResponse ? error : undefined;
        const errorCode: unknown = (httpError?.error as { error?: unknown } | null)?.error;
        return of({
          success: false,
          operationId: `save-${Date.now()}`,
          diagramId: operation.diagramId,
          timestamp: Date.now(),
          error: errorMessage,
          errorStatus: httpError?.status,
          errorCode: typeof errorCode === 'string' ? errorCode : undefined,
          alreadyReported: isAlreadyReported(error),
        });
      }),
    );
  }

  load(operation: LoadOperation): Observable<LoadResult> {
    this.logger.debugComponent('InfraRestPersistenceStrategy', 'load operation started', {
      diagramId: operation.diagramId,
      threatModelId: operation.threatModelId,
    });

    if (!operation.threatModelId) {
      const errorMessage = 'Threat model ID is required for loading diagram';
      this.logger.error(errorMessage, { diagramId: operation.diagramId });
      return of({
        success: false,
        diagramId: operation.diagramId,
        source: 'api' as const,
        timestamp: Date.now(),
        error: errorMessage,
      });
    }

    // Use AppDiagramService to load diagram data from the API
    return this.diagramService.loadDiagram(operation.diagramId, operation.threatModelId).pipe(
      map(loadResult => {
        if (loadResult.success && loadResult.diagram) {
          this.logger.debugComponent(
            'InfraRestPersistenceStrategy',
            'load completed successfully',
            {
              diagramId: operation.diagramId,
              cellCount: loadResult.diagram.cells?.length || 0,
              updateVector: loadResult.diagram.update_vector,
            },
          );

          // Return diagram cells in the expected format
          return {
            success: true,
            diagramId: operation.diagramId,
            data: {
              cells: loadResult.diagram.cells || [],
              name: loadResult.diagram.name,
              description: loadResult.diagram.description,
              threatModelId: loadResult.diagram.threatModelId,
              threatModelName: loadResult.diagram.threatModelName,
              update_vector: loadResult.diagram.update_vector,
              version: loadResult.diagram.version,
              timmy_enabled: loadResult.diagram.timmy_enabled,
              include_in_report: loadResult.diagram.include_in_report,
            },
            source: 'api' as const,
            timestamp: Date.now(),
          };
        } else {
          const errorMessage = loadResult.error || 'Failed to load diagram';
          this.logger.error('REST load failed', {
            diagramId: operation.diagramId,
            error: errorMessage,
          });
          return {
            success: false,
            diagramId: operation.diagramId,
            source: 'api' as const,
            timestamp: Date.now(),
            error: errorMessage,
          };
        }
      }),
      catchError(error => {
        const errorMessage = `REST load failed: ${error.message || 'Unknown error'}`;
        this.logger.error(errorMessage, {
          diagramId: operation.diagramId,
          error,
        });
        return of({
          success: false,
          diagramId: operation.diagramId,
          source: 'api' as const,
          timestamp: Date.now(),
          error: errorMessage,
        });
      }),
    );
  }
}
