// This project uses vitest for all unit tests, with native vitest syntax
// This project uses playwright for all integration tests
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project
// Execute all tests using: "pnpm run test"
// Execute this test only using:  "pnpm run test" followed by the relative path to this test file from the project root.
// Do not disable or skip failing tests, ask the user what to do

import '@angular/compiler';
import '../../../../../testing/x6-jsdom';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Edge, Graph } from '@antv/x6';
import { InfraX6GraphAdapter } from './infra-x6-graph.adapter';
import { InfraX6SelectionAdapter } from './infra-x6-selection.adapter';
import { registerCustomShapes } from './infra-x6-shape-definitions';
import { InfraPortStateService } from '../services/infra-port-state.service';
import { AppOperationStateManager } from '../../application/services/app-operation-state-manager.service';
import { createTypedMockLoggerService, type MockLoggerService } from '../../../../../testing/mocks';
import { partialMock } from '@testing/partial-mock';

describe('InfraX6GraphAdapter - Read-Only Mode', () => {
  let adapter: InfraX6GraphAdapter;
  let graph: Graph;
  let mockLogger: MockLoggerService;
  let container: HTMLElement;
  let mockSelectionAdapter: any;
  let mockKeyboardHandler: any;

  beforeEach(() => {
    // Create DOM container for X6 graph
    container = document.createElement('div');
    container.style.width = '800px';
    container.style.height = '600px';
    document.body.appendChild(container);

    // Register shapes before creating graph
    registerCustomShapes();

    // Create graph instance with interacting enabled (default edit mode)
    graph = new Graph({
      container,
      width: 800,
      height: 600,
      interacting: {
        nodeMovable: true,
        edgeMovable: true,
        edgeLabelMovable: true,
        arrowheadMovable: true,
        vertexMovable: true,
        vertexAddable: true,
        vertexDeletable: true,
        magnetConnectable: true,
      },
    });

    // Create mock services
    mockLogger = createTypedMockLoggerService();
    mockSelectionAdapter = {
      setResizingEnabled: vi.fn(),
      restoreCellTools: vi.fn(),
      initializePlugins: vi.fn(),
      setPortStateManager: vi.fn(),
    };
    mockKeyboardHandler = {
      cleanup: vi.fn(),
      setupKeyboardHandling: vi.fn(),
    };

    // Create adapter with minimal mocks — we only need the dependencies
    // that setReadOnlyMode() actually uses
    adapter = new InfraX6GraphAdapter(
      mockLogger, // logger
      partialMock({}), // _nodeConfigurationService
      partialMock({}), // _embeddingService
      partialMock<InfraPortStateService>({ setHistoryCoordinator: vi.fn() }), // _portStateManager
      partialMock({}), // _visualEffectsService
      mockKeyboardHandler, // _keyboardHandler
      partialMock({}), // _zOrderAdapter
      partialMock({}), // _embeddingAdapter
      mockSelectionAdapter, // _selectionAdapter
      partialMock({}), // _x6EventLogger
      partialMock({}), // _tooltipAdapter
      partialMock({}), // _dfdValidation
      partialMock({}), // _historyCoordinator
      partialMock({}), // _x6CoreOps
      partialMock({}), // _injector
      partialMock({}), // _appStateService
    );

    // Inject the graph directly into the adapter's private field
    adapter['_graph'] = graph;
  });

  afterEach(() => {
    document.querySelector('textarea')?.remove();
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
    if (graph && graph.dispose) {
      try {
        graph.dispose();
      } catch {
        // Ignore cleanup errors
      }
    }
  });

  it('creates a hand-drawn edge with the arrowhead that is saved and loaded', () => {
    Object.assign(adapter as unknown as Record<string, unknown>, {
      _setupPlugins: vi.fn(),
      _setupEventListeners: vi.fn(),
      _scheduleInitialResize: vi.fn(),
      _x6EventLogger: null,
      _embeddingAdapter: { initializeEmbedding: vi.fn() },
      _tooltipAdapter: { initialize: vi.fn(), dispose: vi.fn() },
      _dfdValidation: { getLocalizedFlowLabel: () => 'Flow' },
    });
    adapter['_graph'] = null;
    adapter.initialize(container);
    graph = adapter.getGraph();

    const edge = (graph.options.connecting.createEdge as () => Edge).call(graph);

    expect(edge.getAttrByPath('line/targetMarker')).toEqual({ name: 'classic', size: 8 });
  });

  it('limits the node and edge label to the length the API accepts', () => {
    const node = graph.addNode({ shape: 'rect', x: 0, y: 0, width: 80, height: 40 });

    adapter.startLabelEditing(node, new MouseEvent('dblclick'));

    const editor = document.querySelector('textarea');
    expect(editor?.maxLength).toBe(256);
    editor?.remove();
  });

  it('cleans a pasted label and keeps its line breaks (#1130)', () => {
    const node = graph.addNode({ shape: 'rect', x: 0, y: 0, width: 80, height: 40 });
    adapter.startLabelEditing(node, new MouseEvent('dblclick'));
    const editor = document.querySelector('textarea')!;

    editor.value = 'a\tb\u200B\nc';
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    expect(adapter.getCellLabel(node)).toBe('a b\nc');
  });

  it('commits a label as soon as its editor loses focus (#1130)', () => {
    const node = graph.addNode({ shape: 'rect', x: 0, y: 0, width: 80, height: 40 });
    adapter.startLabelEditing(node, new MouseEvent('dblclick'));
    const editor = document.querySelector('textarea')!;

    editor.value = 'New';
    editor.dispatchEvent(new FocusEvent('blur'));

    expect(adapter.getCellLabel(node)).toBe('New');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('keeps the old label when Escape removes the focused editor', () => {
    const node = graph.addNode({ shape: 'rect', x: 0, y: 0, width: 80, height: 40 });
    adapter.setCellLabel(node, 'Old');
    adapter.startLabelEditing(node, new MouseEvent('dblclick'));
    const editor = document.querySelector('textarea')!;

    vi.useFakeTimers();
    editor.value = 'New';
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    // Browsers blur a focused element that is removed
    editor.dispatchEvent(new FocusEvent('blur'));
    vi.advanceTimersByTime(200);
    vi.useRealTimers();

    expect(adapter.getCellLabel(node)).toBe('Old');
  });

  describe('setReadOnlyMode()', () => {
    it('should disable all interactions when set to read-only', () => {
      adapter.setReadOnlyMode(true);

      const interacting = graph.options.interacting as Record<string, boolean>;
      expect(interacting['nodeMovable']).toBe(false);
      expect(interacting['edgeMovable']).toBe(false);
      expect(interacting['edgeLabelMovable']).toBe(false);
      expect(interacting['arrowheadMovable']).toBe(false);
      expect(interacting['vertexMovable']).toBe(false);
      expect(interacting['vertexAddable']).toBe(false);
      expect(interacting['vertexDeletable']).toBe(false);
      expect(interacting['magnetConnectable']).toBe(false);
    });

    it('should re-enable all interactions when set to edit mode', () => {
      // First go read-only
      adapter.setReadOnlyMode(true);
      // Then restore edit mode
      adapter.setReadOnlyMode(false);

      const interacting = graph.options.interacting as Record<string, boolean>;
      expect(interacting['nodeMovable']).toBe(true);
      expect(interacting['edgeMovable']).toBe(true);
      expect(interacting['edgeLabelMovable']).toBe(true);
      expect(interacting['arrowheadMovable']).toBe(true);
      expect(interacting['vertexMovable']).toBe(true);
      expect(interacting['vertexAddable']).toBe(true);
      expect(interacting['vertexDeletable']).toBe(true);
      expect(interacting['magnetConnectable']).toBe(true);
    });

    it('should disable keyboard handling when entering read-only mode', () => {
      adapter.setReadOnlyMode(true);
      expect(mockKeyboardHandler.cleanup).toHaveBeenCalled();
    });

    it('should re-enable keyboard handling when exiting read-only mode', () => {
      adapter.setReadOnlyMode(true);
      adapter.setReadOnlyMode(false);
      expect(mockKeyboardHandler.setupKeyboardHandling).toHaveBeenCalledWith(graph);
    });

    it('should clear transform widgets when entering read-only mode', () => {
      const clearSpy = vi.fn();
      Object.assign(graph, { clearTransformWidgets: clearSpy }); // plugin method, not on the Graph type

      adapter.setReadOnlyMode(true);
      expect(clearSpy).toHaveBeenCalled();
    });

    it('should remove tools from all cells when entering read-only mode', () => {
      // Add a node to the graph
      const node = graph.addNode({
        x: 100,
        y: 100,
        width: 80,
        height: 40,
      });
      node.addTools(['boundary']);

      adapter.setReadOnlyMode(true);
      expect(node.hasTools()).toBe(false);
    });

    it('should set internal _readOnly flag', () => {
      adapter.setReadOnlyMode(true);
      expect(adapter['_readOnly']).toBe(true);

      adapter.setReadOnlyMode(false);
      expect(adapter['_readOnly']).toBe(false);
    });

    it('does nothing but warn if the graph is not initialized', () => {
      adapter['_graph'] = null;
      adapter.setReadOnlyMode(true);
      expect(mockLogger.warn).toHaveBeenCalled();
    });

    it('lets a reader select a node, without resize handles or editing tools', () => {
      const selection = new InfraX6SelectionAdapter(
        mockLogger,
        partialMock({}),
        partialMock<AppOperationStateManager>({ executeVisualEffect: vi.fn() }),
        partialMock({}),
      );
      for (const name of ['initializePlugins', 'setResizingEnabled'] as const) {
        mockSelectionAdapter[name] = selection[name].bind(selection);
      }
      mockSelectionAdapter.setupSelectionEvents = vi.fn();
      adapter['_setupPlugins']();
      const node = graph.addNode({ x: 100, y: 100, width: 80, height: 40 });
      const click = (): { handles: number; tools: boolean; selected: boolean } => {
        graph.cleanSelection();
        graph.select(node);
        graph.trigger('node:click', { node });
        const view = graph.findViewByCell(node)!;
        view.addTools({ items: ['boundary'] });
        return {
          handles: container.querySelectorAll('.x6-widget-transform').length,
          tools: view.hasTools(),
          selected: graph.isSelected(node),
        };
      };
      expect(click()).toEqual({ handles: 1, tools: true, selected: true });

      adapter.setReadOnlyMode(true);
      expect(click()).toEqual({ handles: 0, tools: false, selected: true });

      adapter.setReadOnlyMode(false);
      expect(click()).toEqual({ handles: 1, tools: true, selected: true });
    });
  });

  describe('initialize()', () => {
    beforeEach(() => {
      Object.assign(mockSelectionAdapter, { setupSelectionEvents: vi.fn() });
      mockKeyboardHandler.setupKeyboardHandling = vi.fn();
      Object.assign(adapter['_embeddingAdapter'], { initializeEmbedding: vi.fn() });
      Object.assign(adapter['_tooltipAdapter'], { initialize: vi.fn(), dispose: vi.fn() });
      Object.assign(adapter['_x6EventLogger'], {
        initializeEventLogging: vi.fn(),
        dispose: vi.fn(),
      });
      Object.assign(adapter['_historyCoordinator'], {
        dispose: vi.fn(),
        executeVisualEffect: vi.fn(),
      });
      Object.assign(adapter['_dfdValidation'], {
        getLocalizedFlowLabel: () => 'Flow',
        isMagnetValid: () => true,
        isConnectionValid: () => false,
      });
    });

    it('starts the new graph editable', () => {
      adapter.setReadOnlyMode(true);
      adapter.initialize(container);
      expect(adapter['_readOnly']).toBe(false);
      graph = adapter.getGraph();
    });

    it.each([
      ['a Control-click on macOS', 'Mozilla/5.0 (Macintosh)', 0],
      ['a Control-click elsewhere', 'Mozilla/5.0 (Windows NT 10.0)', 1],
    ])('starts edges on a port press: %s', async (_case, userAgent, edges) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
      adapter.initialize(container);
      graph = adapter.getGraph();
      graph.addNode({
        width: 80,
        height: 40,
        ports: {
          groups: { out: { attrs: { circle: { r: 4, magnet: true } } } },
          items: [{ id: 'p', group: 'out' }],
        },
      });
      await vi.waitFor(() => expect(container.querySelector('.x6-port [magnet]')).not.toBeNull());

      container
        .querySelector('.x6-port [magnet]')!
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, ctrlKey: true }));

      expect(graph.getEdges()).toHaveLength(edges);
      vi.restoreAllMocks();
    });
  });

  describe('double-click label editing guard', () => {
    it('should not trigger label editor when in read-only mode', () => {
      // Set read-only mode
      adapter.setReadOnlyMode(true);

      // Spy on _addLabelEditor to verify it's not called
      const addLabelEditorSpy = vi.spyOn(
        adapter as unknown as { _addLabelEditor: () => void },
        '_addLabelEditor',
      ); // private;

      // Add a node and trigger dblclick
      const node = graph.addNode({
        x: 100,
        y: 100,
        width: 80,
        height: 40,
      });

      graph.trigger('cell:dblclick', {
        cell: node,
        e: new MouseEvent('dblclick'),
      });

      expect(addLabelEditorSpy).not.toHaveBeenCalled();
    });
  });
});
