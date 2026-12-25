import '@angular/compiler';

import { Graph, Node } from '@antv/x6';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { registerCustomShapes } from '../infrastructure/adapters/infra-x6-shape-definitions';
import { InfraNodeConfigurationService } from '../infrastructure/services/infra-node-configuration.service';
import { CommittedDiagram, DiagramDifference } from './committed-diagram';

// jsdom has no SVG matrices, which X6 needs to re-render a moved node.
const matrix: Record<string, unknown> = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
for (const method of ['rotate', 'translate', 'scale', 'multiply', 'inverse']) {
  matrix[method] = (): unknown => matrix;
}
Object.defineProperty(SVGSVGElement.prototype, 'createSVGMatrix', {
  configurable: true,
  value: () => matrix,
});

describe('CommittedDiagram', () => {
  let graph: Graph;
  let box: Node;
  let node: Node;
  let committed: CommittedDiagram;

  const ids = (difference: DiagramDifference | null): string[][] | null =>
    difference && [
      difference.cells.map(c => c.id).sort(),
      difference.previousCells.map(c => c.id).sort(),
    ];

  beforeEach(() => {
    registerCustomShapes();
    graph = new Graph({ container: document.createElement('div'), width: 800, height: 600 });
    const ports = new InfraNodeConfigurationService().getNodePorts('process');
    const size = { width: 80, height: 60 };
    box = graph.addNode({ id: 'box', shape: 'security-boundary', x: 0, y: 0, ...size });
    node = graph.addNode({ id: 'a', shape: 'process', x: 10, y: 20, ...size, ports });
    graph.addNode({ id: 'b', shape: 'store', x: 300, y: 20, ...size, ports });
    box.embed(node);
    graph.addEdge({
      id: 'e',
      shape: 'flow',
      source: { cell: 'a', port: 'right' },
      target: { cell: 'b', port: 'left' },
      vertices: [{ x: 200, y: 200 }],
    });
    committed = new CommittedDiagram(graph);
  });

  afterEach(() => {
    graph.dispose();
  });

  it('finds no difference without a change, or with only visual state changed', () => {
    expect(committed.commit()).toBeNull();

    node.setZIndex(99);
    node.addTools({ name: 'button-remove' });
    node.setAttrByPath('body/filter', 'drop-shadow(0 0 4px red)');
    node.setPortProp(node.getPorts()[0].id!, 'attrs/circle/style/visibility', 'visible');
    node.replaceAttrs(Object.fromEntries(Object.entries(node.getAttrs()).reverse()));

    expect(committed.commit()).toBeNull();
  });

  it('reports changed, added and removed cells once', () => {
    node.setPosition(50, 60);
    const moved = committed.commit();
    expect(moved?.previousCells[0].position).toEqual({ x: 10, y: 20 });
    expect(moved?.cells[0].position).toEqual({ x: 50, y: 60 });
    expect(ids(moved)).toEqual([['a'], ['a']]);

    graph.addNode({ id: 'c', shape: 'actor', x: 0, y: 300, width: 80, height: 60 });
    expect(ids(committed.commit())).toEqual([['c'], []]);

    graph.removeCell('b');
    expect(ids(committed.commit())).toEqual([[], ['b', 'e']]);
    expect(committed.commit()).toBeNull();
  });

  it('hands out snapshots that do not share objects with the copy', () => {
    node.setPosition(50, 60);
    committed.commit()!.cells[0].position!.x = 999;

    expect(committed.commit()).toBeNull();
  });

  it('takes the graph as the copy on sync', () => {
    node.setPosition(50, 60);
    committed.sync();

    expect(committed.commit()).toBeNull();
  });

  it.each([
    ['recolors', (): unknown => node.setAttrByPath('body/fill', '#ff0000')],
    ['adds', (): unknown => graph.addNode({ id: 'c', shape: 'actor', width: 80, height: 60 })],
    ['removes', (): unknown => graph.removeCell('b')],
    ['unembeds', (): unknown => box.unembed(node)],
  ])('does not report an unrecorded change that %s a cell', (_name, change) => {
    committed.applyUnrecorded(() => void change());

    expect(committed.commit()).toBeNull();
  });

  it.each([
    ['', false],
    [', even when the unrecorded change moved the cell back', true],
  ])('leaves a half-finished drag uncommitted%s', (_name, movesBack) => {
    node.setPosition(50, 60);
    committed.applyUnrecorded(() => {
      node.setAttrByPath('body/fill', '#ff0000');
      if (movesBack) node.setPosition(10, 20);
    });
    if (movesBack) node.setPosition(70, 80);

    const difference = committed.commit();

    const red = { body: { fill: '#ff0000' } };
    expect(difference?.previousCells[0]).toMatchObject({ position: { x: 10, y: 20 }, attrs: red });
    expect(difference?.cells[0]).toMatchObject({
      position: movesBack ? { x: 70, y: 80 } : { x: 50, y: 60 },
      attrs: red,
    });
  });

  it('keeps an unrecorded local addition uncommitted when it is changed', () => {
    graph.addNode({ id: 'c', shape: 'actor', width: 80, height: 60 });
    committed.applyUnrecorded(() => void graph.getCellById('c').setData({ name: 'remote' }));

    expect(ids(committed.commit())).toEqual([['c'], []]);
  });

  it('keeps the part of an unrecorded change made before it threw', () => {
    expect(() =>
      committed.applyUnrecorded(() => {
        node.setAttrByPath('body/fill', '#ff0000');
        throw new Error('boom');
      }),
    ).toThrow('boom');

    expect(committed.commit()).toBeNull();
  });
});
