import '@angular/compiler';
import '../../../../testing/x6-jsdom';

import { Graph } from '@antv/x6';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { captureCellForHistory } from './cell-extraction.util';
import { restoreCell } from './cell-restore.util';
import { CommittedDiagram } from './committed-diagram';

describe('restoreCell', () => {
  let graph: Graph;
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    graph = new Graph({ container, width: 800, height: 600 });
  });

  afterEach(() => {
    graph.dispose();
    container.remove();
  });

  it('moves a reconnected edge to the container of its ends, which is not an edit', () => {
    const node = (id: string): ReturnType<Graph['addNode']> =>
      graph.addNode({ id, width: 100, height: 60 });
    const [first, second] = [node('first'), node('second')];
    for (const id of ['a', 'b']) first.addChild(node(id));
    for (const id of ['c', 'd']) second.addChild(node(id));
    const edge = graph.addEdge({ id: 'e', source: 'a', target: 'b' });
    expect(edge.getParent()).toBe(first);
    const committed = new CommittedDiagram(graph);

    committed.applyUnrecorded(() =>
      restoreCell(graph, {
        ...captureCellForHistory(edge),
        source: { cell: 'c' },
        target: { cell: 'd' },
      }),
    );

    expect(edge.getParent()).toBe(second);
    expect(first.getChildren()).not.toContain(edge);
    expect(committed.commit()).toBeNull();
  });
});
