// This project uses vitest for all unit tests, with native vitest syntax.
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project.

import '@angular/compiler';

import { Graph } from '@antv/x6';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { InfraX6EmbeddingAdapter } from '../../infrastructure/adapters/infra-x6-embedding.adapter';
import { InfraEmbeddingService } from '../../infrastructure/services/infra-embedding.service';
import { DfdStylingService } from '../services/dfd-styling.service';
import { DfdComponent } from './dfd.component';

describe('DfdComponent clear custom formatting', () => {
  it('restores the nesting shade of an embedded node immediately', () => {
    const logger = { debugComponent: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const embeddingService = new InfraEmbeddingService(logger as never);
    const adapter = new InfraX6EmbeddingAdapter(
      logger as never,
      embeddingService,
      {} as never,
      { executeVisualEffect: (_graph: Graph, op: () => void) => op() } as never,
    );
    const graph = new Graph({ container: document.createElement('div') });
    const parent = graph.addNode({ id: 'p', shape: 'rect', width: 200, height: 200 });
    const child = graph.addNode({
      id: 'c',
      shape: 'rect',
      width: 50,
      height: 50,
      data: { nodeType: 'process', customStyles: true, customFill: true },
      attrs: { body: { fill: '#ff0000' } },
    });
    parent.addChild(child);

    const comp = Object.create(DfdComponent.prototype) as Record<string, unknown>;
    comp['isReadOnlyMode'] = false;
    comp['appDfdOrchestrator'] = { getGraph: graph, executeOperation: () => of({ success: true }) };
    comp['dfdStyling'] = new DfdStylingService();
    comp['dfdInfrastructure'] = {
      graphAdapter: {
        updateAllEmbeddingAppearances: () => adapter.updateAllEmbeddingAppearances(graph),
      },
    };
    comp['logger'] = logger;
    comp['cdr'] = { detectChanges: vi.fn() };
    comp['updateStylePanelCells'] = vi.fn();
    comp['updateIconPickerCells'] = vi.fn();

    (comp as unknown as DfdComponent).onClearCustomFormatting(['c']);

    expect(child.getAttrByPath('body/fill')).toBe(embeddingService.calculateEmbeddingFillColor(1));
    graph.dispose();
  });
});
