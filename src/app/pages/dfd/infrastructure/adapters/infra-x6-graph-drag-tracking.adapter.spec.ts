// This project uses vitest for all unit tests, with native vitest syntax
// This project uses playwright for all integration tests
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project
// Execute all tests using: "pnpm run test"
// Execute this test only using:  "pnpm run test" followed by the relative path to this test file from the project root.
// Do not disable or skip failing tests, ask the user what to do

import '@angular/compiler';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Subject } from 'rxjs';
import { Graph } from '@antv/x6';
import { InfraX6GraphAdapter } from './infra-x6-graph.adapter';
import { registerCustomShapes } from './infra-x6-shape-definitions';
import { captureCellForHistory } from '../../utils/cell-extraction.util';
import { normalizeCells } from '../../utils/cell-normalization.util';
import { AppCellOperationConverterService } from '../../application/services/app-cell-operation-converter.service';
import { AppOperationStateManager } from '../../application/services/app-operation-state-manager.service';
import { AppStateService, DfdDiagramState } from '../../application/services/app-state.service';

import { createTypedMockLoggerService } from '../../../../../testing/mocks';
import { partialMock } from '@testing/partial-mock';

// Mock SVG methods that X6 expects
const mockSVGElement = {
  getCTM: vi.fn(() => ({
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    e: 0,
    f: 0,
  })),
  getScreenCTM: vi.fn(() => ({
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    e: 0,
    f: 0,
  })),
  createSVGMatrix: vi.fn(() => ({
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    e: 0,
    f: 0,
    rotate: function (_angle: number) {
      return this;
    },
    translate: function (_x: number, _y: number) {
      return this;
    },
    scale: function (_factor: number) {
      return this;
    },
    inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  })),
};

// Mock SVG geometry methods that jsdom does not implement (X6 needs them)
Object.defineProperty(SVGElement.prototype, 'getCTM', {
  value: mockSVGElement.getCTM,
  configurable: true,
});
Object.defineProperty(SVGElement.prototype, 'getScreenCTM', {
  value: mockSVGElement.getScreenCTM,
  configurable: true,
});
Object.defineProperty(SVGSVGElement.prototype, 'createSVGMatrix', {
  value: mockSVGElement.createSVGMatrix,
  configurable: true,
});

// #1091: drag tracking must record the geometry a drag started from, so the
// drag history entry can rebuild the whole previous cell.
describe('InfraX6GraphAdapter - drag start tracking', () => {
  let adapter: InfraX6GraphAdapter;
  let graph: Graph;
  let container: HTMLElement;
  let diagramState: { isApplyingUndoRedo: boolean; isApplyingRemoteChange: boolean };
  let historyCoordinator: {
    dragCompletions$: Subject<unknown>;
    isDragInProgress: ReturnType<typeof vi.fn>;
    startDragTracking: ReturnType<typeof vi.fn>;
    updateDragTracking: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    registerCustomShapes();
    graph = new Graph({ container, width: 800, height: 600 });

    const active = new Set<string>();
    historyCoordinator = {
      dragCompletions$: new Subject(),
      isDragInProgress: vi.fn((id: string) => active.has(id)),
      startDragTracking: vi.fn((id: string) => active.add(id)),
      updateDragTracking: vi.fn(),
    };
    diagramState = { isApplyingUndoRedo: false, isApplyingRemoteChange: false };

    adapter = new InfraX6GraphAdapter(
      createTypedMockLoggerService(),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock<AppOperationStateManager>(historyCoordinator),
      partialMock({}),
      partialMock({}),
      partialMock<AppStateService>({
        getCurrentState: () => partialMock<DfdDiagramState>(diagramState),
      }),
    );
    adapter['_graph'] = graph;
  });

  afterEach(() => {
    container.remove();
    graph.dispose();
  });

  it('records the starting size along with the position when a move starts', () => {
    adapter['_setupEventListeners']();
    const node = graph.addNode({ shape: 'rect', x: 10, y: 20, width: 140, height: 60 });

    node.setPosition(50, 60);

    expect(historyCoordinator.startDragTracking).toHaveBeenCalledWith(node.id, 'move', {
      position: { x: 10, y: 20 },
      size: { width: 140, height: 60 },
    });
  });

  it('records the starting position along with the size when a top-left resize starts', () => {
    adapter['_setupEventListeners']();
    const node = graph.addNode({ shape: 'rect', x: 100, y: 100, width: 140, height: 60 });

    node.resize(180, 90, { direction: 'top-left' });

    expect(historyCoordinator.startDragTracking).toHaveBeenCalledTimes(1);
    expect(historyCoordinator.startDragTracking).toHaveBeenCalledWith(node.id, 'resize', {
      size: { width: 140, height: 60 },
      position: { x: 100, y: 100 },
    });
  });

  // #1103: the completion would fire after these flags are reset and record the
  // change as a new drag, clearing the redo stack.
  it.each(['isApplyingUndoRedo', 'isApplyingRemoteChange'] as const)(
    'does not start tracking a move or resize while %s',
    flag => {
      adapter['_setupEventListeners']();
      const node = graph.addNode({ shape: 'rect', x: 100, y: 100, width: 140, height: 60 });
      diagramState[flag] = true;

      node.setPosition(50, 60);
      node.resize(180, 90, { direction: 'top-left' });

      expect(historyCoordinator.startDragTracking).not.toHaveBeenCalled();
    },
  );

  // #1103: one bend is one completion, carrying the vertices it started from.
  describe('edge bends', () => {
    let manager: AppOperationStateManager;
    let completions: any[];
    let edge: any;
    const tool = { ui: true, toolId: 'vertices' };

    beforeEach(() => {
      vi.useFakeTimers();
      manager = new AppOperationStateManager();
      completions = [];
      manager.dragCompletions$.subscribe(c => completions.push(c));
      Object.assign(adapter, { _historyCoordinator: manager });
      adapter['_setupEventListeners']();
      edge = graph.addEdge({ shape: 'edge', source: { x: 0, y: 0 }, target: { x: 200, y: 0 } });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('completes a tool drag once, on mouseup, even after the pointer rests', () => {
      edge.insertVertex({ x: 100, y: 20 }, 0, tool);
      edge.setVertexAt(0, { x: 100, y: 50 }, tool);
      vi.advanceTimersByTime(1000);
      expect(completions).toHaveLength(0);
      edge.setVertexAt(0, { x: 100, y: 90 }, tool);
      graph.trigger('edge:mouseup', { edge });
      vi.advanceTimersByTime(1000);

      expect(completions).toHaveLength(1);
      expect(completions[0]).toMatchObject({ dragType: 'vertex', initialState: { vertices: [] } });

      // Undo goes back to no vertices: the empty list must survive conversion.
      const [current] = normalizeCells([captureCellForHistory(edge)]);
      const undo = new AppCellOperationConverterService().createEdgeUpdateOperation(
        { ...current, vertices: completions[0].initialState.vertices },
        current,
        {},
      );
      expect(undo.updates.vertices).toEqual([]);
    });

    it('completes a vertex removal on the timer', () => {
      edge.setVertices([{ x: 100, y: 50 }]);

      edge.removeVertexAt(0, { ui: true });
      vi.advanceTimersByTime(1000);

      expect(completions).toHaveLength(1);
      expect(completions[0].initialState.vertices).toEqual([{ x: 100, y: 50 }]);
    });

    it('ignores programmatic, selection-drag and undo or remote vertex changes', () => {
      edge.setVertices([{ x: 100, y: 50 }]);
      edge.setVertices([{ x: 100, y: 60 }], { ui: true, selection: 's1' });
      diagramState.isApplyingUndoRedo = true;
      edge.setVertices([], { ui: true });
      diagramState.isApplyingUndoRedo = false;
      diagramState.isApplyingRemoteChange = true;
      edge.setVertices([{ x: 1, y: 1 }], { ui: true });

      expect(manager.isAnyDragInProgress()).toBe(false);
    });
  });
});

// #1091: the drag history entry is sent as WebSocket `update` data, which the
// server stores as the whole cell. X6's toJSON() drops attrs equal to the
// shape defaults, so the capture must read the cell store instead.
describe('captureCellForHistory with a real X6 graph', () => {
  let graph: Graph;
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    registerCustomShapes();
    graph = new Graph({ container, width: 800, height: 600 });
  });

  afterEach(() => {
    container.remove();
    graph.dispose();
  });

  it('keeps attrs that equal the shape defaults', () => {
    const node = graph.addNode({ shape: 'process', x: 10, y: 20, width: 140, height: 60 });
    const defaultBody = node.getAttrs()['body'];
    expect(defaultBody).toBeTruthy();
    // Premise: toJSON() omits the default body attrs.
    expect((node.toJSON().attrs as Record<string, unknown> | undefined)?.['body']).toBeUndefined();

    const captured = captureCellForHistory(node);

    expect((captured['attrs'] as Record<string, unknown>)['body']).toEqual(defaultBody);
    expect(captured).toMatchObject({
      id: node.id,
      shape: 'process',
      position: { x: 10, y: 20 },
      size: { width: 140, height: 60 },
    });
  });
});
