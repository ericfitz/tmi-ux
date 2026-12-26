/**
 * The edits dfd.component makes straight to the graph must each be one undo
 * step. These tests run the component's handlers against a real X6 graph, the
 * real history service and the real icon and layout services.
 */
import '@angular/compiler';
import '../../../../../testing/x6-jsdom';

import { Graph, Node } from '@antv/x6';
import { BehaviorSubject, firstValueFrom, of, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { partialMock } from '@testing/partial-mock';
import { createTypedMockLoggerService } from '../../../../../testing/mocks';
import { UserPreferencesService } from '../../../../core/services/user-preferences.service';
import { AppGraphOperationManager } from '../../application/services/app-graph-operation-manager.service';
import { AppHistoryService } from '../../application/services/app-history.service';
import { AppOperationStateManager } from '../../application/services/app-operation-state-manager.service';
import { AppStateService } from '../../application/services/app-state.service';
import { InfraX6EmbeddingAdapter } from '../../infrastructure/adapters/infra-x6-embedding.adapter';
import { InfraX6ZOrderAdapter } from '../../infrastructure/adapters/infra-x6-z-order.adapter';
import { registerCustomShapes } from '../../infrastructure/adapters/infra-x6-shape-definitions';
import { ArchitectureIconService } from '../../infrastructure/services/architecture-icon.service';
import { InfraNodeConfigurationService } from '../../infrastructure/services/infra-node-configuration.service';
import { InfraNodeService } from '../../infrastructure/services/infra-node.service';
import { InfraX6CoreOperationsService } from '../../infrastructure/services/infra-x6-core-operations.service';
import { captureCellForHistory } from '../../utils/cell-extraction.util';
import { normalizeCells } from '../../utils/cell-normalization.util';
import { DfdIconService } from '../services/dfd-icon.service';
import { DfdLayoutService } from '../services/dfd-layout.service';
import { DfdComponent } from './dfd.component';

describe('DfdComponent history', () => {
  type Internals = {
    onIconSelected(event: unknown): void;
    onIconRemoved(event: unknown): void;
    onIconPlacementChanged(event: unknown): void;
    onPortLabelChanged(event: unknown): void;
    dfdLayout: { applyAutoLayout(cell: unknown, graph: unknown): boolean };
    toggleLayoutLock(): void;
    addInverseConnection(): void;
    subscribeToAutoLayoutTriggers(): void;
    subscribeToAutoLayoutPreferences(): void;
    _rightClickedCell: unknown;
    isReadOnlyMode: boolean;
  };

  let graph: Graph;
  let container: HTMLElement;
  let history: AppHistoryService;
  let comp: Internals;
  let a: Node;
  let b: Node;
  let box: Node;
  let preferences$: BehaviorSubject<Record<string, unknown>>;

  const arch = {
    provider: 'aws',
    type: 'services',
    subcategory: 'compute',
    icon: 'ec2',
    placement: { vertical: 'middle', horizontal: 'center' },
  };

  beforeEach(() => {
    registerCustomShapes();
    container = document.createElement('div');
    document.body.appendChild(container);
    graph = new Graph({ container, width: 800, height: 600 });
    const logger = createTypedMockLoggerService();
    const flags = { isApplyingRemoteChange: false, isApplyingUndoRedo: false };
    const appState = partialMock<AppStateService>({
      getCurrentState: () => flags as ReturnType<AppStateService['getCurrentState']>,
      setApplyingUndoRedo: (value: boolean) => void (flags.isApplyingUndoRedo = value),
    });
    history = new AppHistoryService(
      logger,
      new AppGraphOperationManager(logger, partialMock({})),
      appState,
    );
    history.initialize(
      {
        graph,
        diagramId: 'd',
        threatModelId: 'tm',
        providerId: 'p',
        isCollaborating: false,
        permissions: [],
      },
      'd',
      'tm',
    );

    preferences$ = new BehaviorSubject<Record<string, unknown>>({
      autoLayoutEnabled: true,
      showShapeBordersWithIcons: true,
      autoLayoutOrientation: 'auto',
    });
    const preferences = partialMock<UserPreferencesService>({
      getPreferences: () =>
        preferences$.value as unknown as ReturnType<UserPreferencesService['getPreferences']>,
      preferences$: preferences$ as unknown as UserPreferencesService['preferences$'],
    });
    const layout = new DfdLayoutService(preferences);
    const ports = new InfraNodeConfigurationService().getNodePorts('process');
    // Each at its shape's default size, so auto-layout may fit it.
    const addNode = (id: string, shape: string, x: number, width: number, height: number): Node =>
      graph.addNode({ id, shape, x, y: 20, width, height, ports, attrs: { text: { text: id } } });
    a = addNode('a', 'process', 10, 140, 60);
    b = addNode('b', 'store', 200, 160, 80);
    box = addNode('box', 'security-boundary', 400, 200, 150);

    comp = Object.assign(Object.create(DfdComponent.prototype), {
      isReadOnlyMode: false,
      isIconPickerPanelOpen: false,
      _inLayoutCycle: false,
      _destroy$: new Subject<void>(),
      _rightClickedCell: null,
      logger,
      cdr: { detectChanges: vi.fn() },
      appStateService: appState,
      userPreferencesService: preferences,
      dfdLayout: layout,
      dfdIcon: new DfdIconService(
        preferences,
        partialMock<ArchitectureIconService>({ getIconPath: () => '/icon.svg' }),
        layout,
        createTypedMockLoggerService() as any,
      ),
      appDfdOrchestrator: { getGraph: graph, getHistoryService: () => history },
    }) as Internals;
  });

  afterEach(() => {
    history.ngOnDestroy();
    graph.dispose();
    container.remove();
  });

  const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));
  const snapshot = (): Record<string, unknown> =>
    Object.fromEntries(
      normalizeCells(graph.getCells().map(cell => captureCellForHistory(cell))).map(cell => [
        cell.id,
        cell,
      ]),
    );

  /** Run `change`, record it, and forget it. */
  async function given(change: () => void): Promise<void> {
    change();
    await settle();
    history.clear();
  }

  /** One entry for the edit, which undo takes back and redo applies again. */
  async function expectOneEntry(
    edit: () => void,
    ids: string[],
    operationType: string,
    description: string,
  ): Promise<void> {
    history.clear();
    const before = snapshot();
    edit();
    await settle();
    const after = snapshot();
    expect(after).not.toEqual(before);
    const stack = history.getUndoStack();
    expect(stack).toHaveLength(1);
    expect(stack[0]).toMatchObject({ operationType, description });
    expect(stack[0].cells.map(cell => cell.id).sort()).toEqual(ids);
    await firstValueFrom(history.undo());
    expect(snapshot()).toEqual(before);
    await firstValueFrom(history.redo());
    expect(snapshot()).toEqual(after);
  }

  const setIcons = (): void => comp.onIconSelected({ cellIds: ['a', 'b'], arch });

  it('records an icon set on two cells as one entry', async () => {
    await expectOneEntry(setIcons, ['a', 'b'], 'change-properties', 'Update Properties');
  });

  it('records an icon removed from two cells as one entry', async () => {
    await given(setIcons);
    await expectOneEntry(
      () => comp.onIconRemoved({ cellIds: ['a', 'b'] }),
      ['a', 'b'],
      'change-properties',
      'Update Properties',
    );
  });

  it('records an icon moved on two cells as one entry', async () => {
    await given(setIcons);
    await expectOneEntry(
      () =>
        comp.onIconPlacementChanged({
          cellIds: ['a', 'b'],
          placement: { vertical: 'top', horizontal: 'left' },
        }),
      ['a', 'b'],
      'change-properties',
      'Update Properties',
    );
  });

  it('records a layout lock and unlock as one entry each', async () => {
    comp._rightClickedCell = a;
    const toggle = (): void => comp.toggleLayoutLock();

    await expectOneEntry(toggle, ['a'], 'change-properties', 'Update Node');
    await expectOneEntry(toggle, ['a'], 'change-properties', 'Update Node');
  });

  it('records a port label as one entry', async () => {
    const portId = a.getPorts()[0].id!;
    await expectOneEntry(
      () => comp.onPortLabelChanged({ nodeId: 'a', portId, text: 'in', position: 'outside' }),
      ['a'],
      'change-label',
      'Update Node',
    );
  });

  it('records an inverse connection as one entry', async () => {
    const edge = graph.addEdge({ id: 'e', shape: 'flow', source: 'a', target: 'b' });
    Object.assign(comp, {
      _rightClickedCell: edge,
      dfdInfrastructure: {
        addInverseConnection: () => {
          edge.setVertices([{ x: 200, y: 200 }]);
          graph.addEdge({ id: 'inverse', shape: 'flow', source: 'b', target: 'a' });
          return of(undefined);
        },
      },
    });

    await expectOneEntry(
      () => comp.addInverseConnection(),
      ['e', 'inverse'],
      'add-edge',
      'Add Inverse Connection',
    );
  });

  /** What X6 does when the user drops `node` on `parent`. */
  const drop = (node: Node, parent: Node): void => {
    history.beginGesture();
    parent.insertChild(node, undefined, { ui: true });
    history.endGesture();
  };

  it('fits a container to the first node dropped into it, as one entry', async () => {
    await given(() => comp.subscribeToAutoLayoutTriggers());

    await expectOneEntry(() => drop(a, box), ['a', 'box'], 'batch', 'Auto-layout');
    expect(box.getSize()).not.toEqual({ width: 200, height: 150 });
  });

  it('moves the nodes of a container that is dropped into another one along with it', async () => {
    const inner = graph.addNode({ id: 'inner', shape: 'security-boundary', x: 400, y: 400 });
    await given(() => {
      a.setPosition(420, 420);
      inner.addChild(a);
      comp.subscribeToAutoLayoutTriggers();
    });

    drop(inner, box);

    const [from, to] = [inner.getPosition(), a.getPosition()];
    expect(from).not.toEqual({ x: 400, y: 400 });
    expect({ x: to.x - from.x, y: to.y - from.y }).toEqual({ x: 20, y: 20 });
  });

  it('records a node dropped into an auto-fit container, with the rearranged children', async () => {
    await given(() => {
      box.addChild(b);
      comp.subscribeToAutoLayoutTriggers();
    });

    await expectOneEntry(() => drop(a, box), ['a', 'b', 'box'], 'batch', 'Auto-layout');
  });

  it('keeps the order the user set when a node leaves an auto-fit container', async () => {
    // By ports, b would come before a
    graph.addEdge({ id: 'e', shape: 'flow', source: 'box', target: { cell: 'b', port: 'left' } });
    await given(() => {
      const c = graph.addNode({ id: 'c', shape: 'process', y: 300, width: 140, height: 60 });
      for (const node of [a, b, c]) box.addChild(node);
      comp.dfdLayout.applyAutoLayout(box, graph);
      // The user's order: a left of b
      a.setPosition(box.getPosition().x, b.getPosition().y);
      comp.subscribeToAutoLayoutTriggers();
    });

    box.unembed(graph.getCellById('c'), { ui: true });

    expect(a.getPosition().x).toBeLessThan(b.getPosition().x);
  });

  const nest = async (inner: Node, ...children: Node[]): Promise<Node> => {
    const outer = graph.addNode({
      id: 'outer',
      shape: 'security-boundary',
      width: 200,
      height: 150,
    });
    await given(() => {
      for (const child of children) inner.addChild(child);
      outer.addChild(inner);
      comp.dfdLayout.applyAutoLayout(inner, graph);
      comp.dfdLayout.applyAutoLayout(outer, graph);
      comp.subscribeToAutoLayoutTriggers();
    });
    return outer;
  };

  it('refits the outer container when an emptied one gets its default size back', async () => {
    const outer = await nest(box, a);
    const fitted = outer.getSize();

    box.unembed(a, { ui: true });

    expect(box.getSize()).toEqual({ width: 200, height: 150 });
    expect(outer.getSize()).not.toEqual(fitted);
  });

  it('does not refit the outer container when a nested one is deleted', async () => {
    const outer = await nest(box, a, b);
    const fitted = outer.getSize();
    const nodes = new InfraNodeService(
      createTypedMockLoggerService(),
      partialMock({}),
      partialMock({}),
      partialMock<InfraX6ZOrderAdapter>({
        applyEmbeddingZIndexes: vi.fn(),
        updateConnectedEdgesZOrder: vi.fn(),
      }),
      partialMock<InfraX6EmbeddingAdapter>({ updateAllEmbeddingAppearances: vi.fn() }),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock({}),
      partialMock<AppOperationStateManager>({
        executeRemoteOperation: <T>(_graph: Graph, run: () => T): T => run(),
      }),
      new InfraX6CoreOperationsService(createTypedMockLoggerService()),
    );

    expect(nodes.removeNode(graph, 'box', { suppressHistory: true })).toBe(true);

    expect(a.getParent()).toBe(outer);
    expect(outer.getSize()).toEqual(fitted);
  });

  it('rearranges an auto-fit container when nodes are dragged out of it', async () => {
    await given(() => {
      box.addChild(a);
      box.addChild(b);
      comp.dfdLayout.applyAutoLayout(box, graph);
      comp.subscribeToAutoLayoutTriggers();
    });
    const fitted = box.getSize();

    await expectOneEntry(
      () => box.unembed(a, { ui: true }),
      ['a', 'b', 'box'],
      'batch',
      'Auto-layout',
    );
    expect(box.getSize().width).toBeLessThan(fitted.width);

    // A drop straight into another container
    graph
      .addNode({ id: 'box2', shape: 'security-boundary', width: 200, height: 150 })
      .insertChild(b, undefined, { ui: true });
    expect(box.getSize()).toEqual({ width: 200, height: 150 });
  });

  it.each(['locked', 'emptied of an edge only'])('keeps the size of a container %s', async how => {
    const inner = how === 'locked' ? a : graph.addEdge({ id: 'e', shape: 'flow' });
    await given(() => {
      box.addChild(a);
      comp.dfdLayout.applyAutoLayout(box, graph);
      box.unembed(a);
      box.addChild(inner);
      if (how === 'locked') box.setData({ _layoutLocked: true });
      comp.subscribeToAutoLayoutTriggers();
    });
    const fitted = box.getSize();

    box.unembed(inner, { ui: true });

    expect(box.getSize()).toEqual(fitted);
  });

  it('arranges a container that holds an edge between its nodes', async () => {
    await given(() => {
      box.addChild(a);
      box.addChild(b);
      box.addChild(graph.addEdge({ id: 'e', shape: 'flow', source: 'a', target: 'b' }));
    });

    expect(comp.dfdLayout.applyAutoLayout(box, graph)).toBe(true);
  });

  it('leaves the old container alone when the user did not drag the node out', async () => {
    await given(() => {
      comp.subscribeToAutoLayoutTriggers();
      box.addChild(a, { ui: true });
      box.addChild(b, { ui: true });
    });
    const fitted = box.getSize();

    box.unembed(a);
    expect(box.getSize()).toEqual(fitted);
  });

  it('records no layout change when a reader resizes a node in an auto-fit container', async () => {
    await given(() => {
      box.addChild(b);
      comp.subscribeToAutoLayoutTriggers();
      box.addChild(a, { ui: true });
    });
    comp.isReadOnlyMode = true;
    const before = snapshot();

    a.resize(300, 90);
    graph.trigger('node:resized', { node: a });
    await settle();

    expect(snapshot()['box']).not.toEqual(before['box']);
    expect(history.getUndoStack()).toHaveLength(0);
  });

  it('never records a preference change', async () => {
    await given(setIcons);
    comp.subscribeToAutoLayoutPreferences();
    const before = snapshot();

    preferences$.next({ ...preferences$.value, showShapeBordersWithIcons: false });
    await settle();
    expect(snapshot()['a']).not.toEqual(before['a']);
    expect(history.getUndoStack()).toHaveLength(0);

    comp._rightClickedCell = box;
    comp.toggleLayoutLock();
    await settle();
    expect(history.getUndoStack().map(e => e.cells.map(c => c.id))).toEqual([['box']]);
  });
});
