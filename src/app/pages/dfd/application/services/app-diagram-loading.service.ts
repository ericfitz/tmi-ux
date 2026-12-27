/**
 * Diagram Loading Service
 *
 * Shared service responsible for loading diagram cells into the X6 graph.
 * Handles proper history suppression, port visibility management, and
 * embedding appearance updates. Used by both initial diagram loading
 * and resynchronization operations.
 */

import { Injectable } from '@angular/core';
import { Graph } from '@antv/x6';
import { Observable, Subject } from 'rxjs';

import { LoggerService } from '../../../../core/services/logger.service';
import { InfraNodeConfigurationService } from '../../infrastructure/services/infra-node-configuration.service';
import { InfraEmbeddingService } from '../../infrastructure/services/infra-embedding.service';
import { InfraX6GraphAdapter } from '../../infrastructure/adapters/infra-x6-graph.adapter';
import { AppDiagramService } from './app-diagram.service';
import { AppOperationStateManager } from './app-operation-state-manager.service';
import { AppHistoryService } from './app-history.service';
import { AppStateService } from './app-state.service';
import { DfdIconService } from '../../presentation/services/dfd-icon.service';
import { LayoutGraph } from '../../types/layout-cell.types';
import { DFD_STYLING } from '../../constants/styling-constants';
import { migrateCustomFillFlags } from '../../utils/custom-fill-migration.util';

/**
 * Options for cell loading operations
 */
export interface CellLoadingOptions {
  /** Clear existing cells before loading new ones */
  clearExisting?: boolean;
  /** Update embedding appearances after load */
  updateEmbedding?: boolean;
  /** Source of the loading operation for logging */
  source?: string;
}

/** What a load left in the graph: every stored cell, only some of them, or neither. */
export type CellLoadOutcome = 'loaded' | 'incomplete' | 'failed';

/** The label of a stored cell, or its id if it has none. */
function cellName(id: string, cells: any[]): string {
  const cell = cells.find(candidate => candidate?.id === id);
  const label: unknown = cell?.attrs?.text?.text ?? cell?.labels?.[0]?.attrs?.text?.text;
  return typeof label === 'string' && label.trim() ? label.trim() : id;
}

@Injectable()
export class AppDiagramLoadingService {
  private _isDiagramLoaded = false;
  private readonly _cellsLoaded$ = new Subject<CellLoadOutcome>();
  private _notLoadedCells: string[] = [];

  constructor(
    private logger: LoggerService,
    private infraNodeConfigurationService: InfraNodeConfigurationService,
    private diagramService: AppDiagramService,
    private historyCoordinator: AppOperationStateManager,
    private historyService: AppHistoryService,
    private appStateService: AppStateService,
    private infraEmbeddingService: InfraEmbeddingService,
    private dfdIcon: DfdIconService,
  ) {
    // this.logger.info('AppDiagramLoadingService initialized');
  }

  /** Whether the graph holds every stored cell. If not, saving it would erase the others. */
  get isDiagramLoaded(): boolean {
    return this._isDiagramLoaded;
  }

  /** The names of the cells that the last load left out, or their ids. */
  get notLoadedCells(): string[] {
    return this._notLoadedCells;
  }

  /** Emits after each load. */
  get cellsLoaded$(): Observable<CellLoadOutcome> {
    return this._cellsLoaded$.asObservable();
  }

  /**
   * Load diagram cells into the graph with proper history management
   * This is the shared implementation used by both initial loading and resync
   */
  loadCellsIntoGraph(
    cells: any[],
    graph: Graph,
    diagramId: string,
    infraX6GraphAdapter: InfraX6GraphAdapter,
    options: CellLoadingOptions = {},
  ): void {
    const { clearExisting = false, updateEmbedding = true, source = 'unknown' } = options;

    this.logger.debugComponent('DfdDiagram', 'Loading diagram cells into graph', {
      cellCount: cells.length,
      diagramId,
      source,
      options: { clearExisting, updateEmbedding },
      cells: cells.map(cell => ({ id: cell.id, shape: cell.shape })),
    });

    this._isDiagramLoaded = false;
    let outcome: CellLoadOutcome;

    try {
      // Set isApplyingRemoteChange flag to prevent collaboration broadcasts
      // This prevents diagram load operations from being broadcast to collaborators
      // CRITICAL: Must be set BEFORE clearing cells to prevent broadcasts
      const wasApplyingRemoteChange = this.appStateService.getCurrentState().isApplyingRemoteChange;
      if (!wasApplyingRemoteChange) {
        this.appStateService.setApplyingRemoteChange(true);
        this.logger.debugComponent(
          'AppDiagramLoadingService',
          'Set isApplyingRemoteChange flag - broadcasts suppressed',
        );
      }

      // Clear existing cells if requested
      // This must happen AFTER setting isApplyingRemoteChange to prevent broadcasts
      if (clearExisting) {
        graph.clearCells();
        this.logger.debugComponent('AppDiagramLoadingService', 'Cleared existing cells from graph');
      }

      try {
        // Delegate to the existing AppDiagramService which has all the proper logic
        // for cell conversion, creation, and loading
        const { failedCellIds } = this.diagramService.loadDiagramCellsBatch(
          cells,
          graph,
          diagramId,
          this.infraNodeConfigurationService,
        );
        this._notLoadedCells = failedCellIds.map(id => cellName(id, cells));
        this._isDiagramLoaded = failedCellIds.length === 0;
        outcome = this._isDiagramLoaded ? 'loaded' : 'incomplete';
        if (!this._isDiagramLoaded) {
          this.logger.error('Some cells did not load', { diagramId, failedCellIds });
        }

        this.logger.debugComponent(
          'DfdDiagram',
          'Successfully loaded cells into graph using AppDiagramService',
          {
            cellCount: cells.length,
            source,
          },
        );

        // Verify cells were added
        const graphCells = graph.getCells();
        this.logger.debugComponent('AppDiagramLoadingService', 'Graph state after loading', {
          totalCellsInGraph: graphCells.length,
          cellIds: graphCells.map(cell => cell.id),
        });

        // Infer customFill for diagrams saved before the flag existed; this must
        // precede the embedding refresh and is excluded from history.
        this.historyCoordinator.executeVisualEffect(graph, () => {
          const migrated = migrateCustomFillFlags(graph.getCells(), {
            fillColor: depth => this.infraEmbeddingService.calculateEmbeddingFillColor(depth),
            opacity: depth => this.infraEmbeddingService.calculateEmbeddingOpacity(depth),
          });
          if (migrated > 0) {
            this.logger.debugComponent('AppDiagramLoadingService', 'Migrated customFill flags', {
              migrated,
            });
          }
        });

        // Update embedding appearances if requested (while history is still suppressed)
        if (updateEmbedding) {
          infraX6GraphAdapter.updateAllEmbeddingAppearances();
          this.logger.debugComponent(
            'AppDiagramLoadingService',
            'Updated embedding appearances after cell loading',
          );
        }

        // Recalculate z-order for all cells to fix any violations after loading
        infraX6GraphAdapter.recalculateZOrder();
        this.logger.debugComponent(
          'AppDiagramLoadingService',
          'Recalculated z-order after diagram load',
        );

        // Apply persisted icons, auto-layout and lock badges. Wire cells carry no
        // icon or lockBadge attrs, so every load path (REST, collaboration join,
        // resync) must derive them from cell data, inside the suppression window.
        // A decoration failure must not abort the load (zoom, history reset).
        try {
          this.dfdIcon.applyIconsOnLoad(graph as unknown as LayoutGraph);
        } catch (error) {
          this.logger.error('Failed to apply icons after diagram load', error);
        }

        // Center and fit diagram to viewport after initial load
        if (cells.length > 0) {
          graph.zoomToFit({ padding: 20, maxScale: DFD_STYLING.VIEWPORT.MAX_ZOOM });
          this.logger.debugComponent(
            'AppDiagramLoadingService',
            'Centered and fitted diagram to viewport',
          );
        }
      } finally {
        // Also after a load that threw: history would otherwise take the cells
        // that did not load for deletions and send them to collaborators.
        try {
          this.historyService.clear();
          this.logger.debugComponent(
            'AppDiagramLoadingService',
            'Cleared AppHistoryService history after diagram load',
          );
        } finally {
          // Restore isApplyingRemoteChange flag if it was modified
          if (!wasApplyingRemoteChange) {
            this.appStateService.setApplyingRemoteChange(false);
            this.logger.debugComponent(
              'AppDiagramLoadingService',
              'Cleared isApplyingRemoteChange flag - broadcasts restored',
            );
          }
        }
      }
    } catch (error) {
      this.logger.error('Error loading diagram cells', error);
      this._cellsLoaded$.next('failed');
      throw error;
    }
    this._cellsLoaded$.next(outcome);
  }
}
