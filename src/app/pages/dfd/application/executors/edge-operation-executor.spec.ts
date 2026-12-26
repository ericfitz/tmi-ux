/**
 * Test suite for EdgeOperationExecutor.
 *
 * The X6 graph and cells are mocked. createMockNode/createMockEdge build
 * objects with the methods the executor calls; the graph's getCellById
 * resolves from a registry the tests populate. Tests cover create / update /
 * delete edge happy paths plus the validation and edge-case branches.
 */

import '@angular/compiler';
import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';

import { EdgeOperationExecutor } from './edge-operation-executor';
import {
  CreateEdgeOperation,
  UpdateEdgeOperation,
  DeleteEdgeOperation,
  GraphOperation,
  OperationContext,
} from '../../types/graph-operation.types';

/** A mock X6 node — only isNode/isEdge are needed by the executor. */
function createMockNode(id: string): Record<string, unknown> {
  return { id, isNode: () => true, isEdge: () => false };
}

/**
 * Recursive merge mirroring X6's `setAttrs` default (deep) merge behavior, so
 * the mock edge's attrs handling matches what the executor relies on.
 */
function deepMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(source)) {
    const existing = result[key];
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      existing &&
      typeof existing === 'object' &&
      !Array.isArray(existing)
    ) {
      result[key] = deepMerge(
        existing as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Mirrors X6's default `setData` merge: objects merge recursively and arrays
 * merge index-by-index, so an array can grow but never shrink.
 */
function x6MergeData(target: unknown, source: unknown): unknown {
  if (Array.isArray(source) && Array.isArray(target)) {
    const out = [...target];
    source.forEach((v, i) => {
      out[i] = x6MergeData(target[i], v);
    });
    return out;
  }
  if (
    source &&
    typeof source === 'object' &&
    !Array.isArray(source) &&
    target &&
    typeof target === 'object' &&
    !Array.isArray(target)
  ) {
    const out: Record<string, unknown> = { ...(target as Record<string, unknown>) };
    for (const [k, v] of Object.entries(source)) {
      // lodash merge (which X6 uses) skips undefined source values.
      if (v === undefined && k in out) continue;
      out[k] = x6MergeData(out[k], v);
    }
    return out;
  }
  return source;
}

/** The data accessors of {@link createMockEdge}, typed for tests that read data back. */
type MockEdgeData = {
  getData: () => Record<string, unknown>;
  setData: Mock<(d: Record<string, unknown>, options?: { overwrite?: boolean }) => void>;
};

/** A mock X6 edge exposing the getters/setters the executor touches. */
function createMockEdge(id: string): Record<string, unknown> {
  let source: unknown = { cell: 'n1' };
  let target: unknown = { cell: 'n2' };
  let data: Record<string, unknown> = {};
  let labels: unknown[] = [];
  let attrs: Record<string, unknown> = {};
  let vertices: unknown[] = [];
  return {
    id,
    shape: 'flow',
    isNode: () => false,
    isEdge: () => true,
    getSource: vi.fn(() => source),
    getTarget: vi.fn(() => target),
    setSource: vi.fn((s: unknown) => {
      source = s;
    }),
    setTarget: vi.fn((t: unknown) => {
      target = t;
    }),
    getData: vi.fn(() => data),
    setData: vi.fn((d: Record<string, unknown>, options?: { overwrite?: boolean }) => {
      data = options?.overwrite ? d : (x6MergeData(data, d) as Record<string, unknown>);
    }),
    getAttrs: vi.fn(() => attrs),
    // Mirrors X6's default deep-merge `setAttrs` semantics.
    setAttrs: vi.fn((a: Record<string, unknown>) => {
      attrs = deepMerge(attrs, a);
    }),
    setAttrByPath: vi.fn(),
    getLabels: vi.fn(() => labels),
    setLabels: vi.fn((l: unknown[]) => {
      labels = l;
    }),
    getVertices: vi.fn(() => vertices),
    setVertices: vi.fn((v: unknown[]) => {
      vertices = v;
    }),
    getZIndex: vi.fn(() => 1),
  };
}

describe('EdgeOperationExecutor', () => {
  let executor: EdgeOperationExecutor;
  let mockLogger: Record<string, ReturnType<typeof vi.fn>>;
  let cells: Map<string, Record<string, unknown>>;
  let mockGraph: {
    getCellById: ReturnType<typeof vi.fn>;
    addEdge: ReturnType<typeof vi.fn>;
    removeEdge: ReturnType<typeof vi.fn>;
  };
  let context: OperationContext;

  beforeEach(() => {
    mockLogger = {
      debug: vi.fn(),
      debugComponent: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    cells = new Map();
    cells.set('n1', createMockNode('n1'));
    cells.set('n2', createMockNode('n2'));

    mockGraph = {
      getCellById: vi.fn((id: string) => cells.get(id) ?? null),
      addEdge: vi.fn((config: { id: string }) => {
        const edge = createMockEdge(config.id);
        cells.set(config.id, edge);
        return edge;
      }),
      removeEdge: vi.fn(),
    };

    executor = new EdgeOperationExecutor(mockLogger as never);

    context = {
      graph: mockGraph as never,
      diagramId: 'd1',
      threatModelId: 'tm1',
      providerId: 'user-1',
      isCollaborating: false,
      permissions: ['read', 'write'],
    };
  });

  describe('capabilities', () => {
    it('handles edge create/update/delete operations only', () => {
      expect(executor.canExecute({ type: 'create-edge' } as GraphOperation)).toBe(true);
      expect(executor.canExecute({ type: 'update-edge' } as GraphOperation)).toBe(true);
      expect(executor.canExecute({ type: 'delete-edge' } as GraphOperation)).toBe(true);
      expect(executor.canExecute({ type: 'create-node' } as GraphOperation)).toBe(false);
    });

    it('has the standard executor priority', () => {
      expect(executor.priority).toBe(100);
    });
  });

  // -------------------------------------------------------------------------
  // create-edge
  // -------------------------------------------------------------------------
  describe('create-edge', () => {
    function makeCreateOp(overrides: Partial<CreateEdgeOperation> = {}): CreateEdgeOperation {
      return {
        id: 'op-create',
        type: 'create-edge',
        source: 'user-interaction',
        priority: 'normal',
        timestamp: Date.now(),
        edgeInfo: { id: 'e1' } as CreateEdgeOperation['edgeInfo'],
        sourceNodeId: 'n1',
        targetNodeId: 'n2',
        ...overrides,
      };
    }

    it('fails when there is no edge to record', () =>
      new Promise<void>(resolve => {
        const op = makeCreateOp({ metadata: { retroactive: true } });

        executor.execute(op, context).subscribe(result => {
          expect(result.success).toBe(false);
          expect(mockGraph.addEdge).not.toHaveBeenCalled();
          resolve();
        });
      }));

    it('records an edge X6 has added, without adding it again', () =>
      new Promise<void>((resolve, reject) => {
        cells.set('e1', createMockEdge('e1'));
        const op = makeCreateOp({ metadata: { retroactive: true } });

        executor.execute(op, context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(mockGraph.addEdge).not.toHaveBeenCalled();
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));
  });

  // -------------------------------------------------------------------------
  // update-edge
  // -------------------------------------------------------------------------
  describe('update-edge', () => {
    function makeUpdateOp(
      updates: UpdateEdgeOperation['updates'],
      overrides: Partial<UpdateEdgeOperation> = {},
    ): UpdateEdgeOperation {
      return {
        id: 'op-update',
        type: 'update-edge',
        source: 'user-interaction',
        priority: 'normal',
        timestamp: Date.now(),
        edgeId: 'e1',
        updates,
        ...overrides,
      };
    }

    beforeEach(() => {
      cells.set('e1', createMockEdge('e1'));
    });

    it('fails when the edge does not exist', () =>
      new Promise<void>((resolve, reject) => {
        executor.execute(makeUpdateOp({}, { edgeId: 'missing' }), context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(false);
              expect(result.error).toContain('Edge not found');
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));

    it('updates the edge label and reports it as a changed property', () =>
      new Promise<void>((resolve, reject) => {
        executor.execute(makeUpdateOp({ label: 'new label' }), context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              const edge = cells.get('e1') as Record<string, ReturnType<typeof vi.fn>>;
              expect(edge['setLabels']).toHaveBeenCalled();
              expect(result.metadata?.['changedProperties']).toContain('label');
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));

    it('applies style updates via setAttrByPath', () =>
      new Promise<void>((resolve, reject) => {
        const op = makeUpdateOp({ style: { stroke: '#ff0000' } });

        executor.execute(op, context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              const edge = cells.get('e1') as Record<string, ReturnType<typeof vi.fn>>;
              expect(edge['setAttrByPath']).toHaveBeenCalledWith('line/stroke', '#ff0000');
              expect(result.metadata?.['changedProperties']).toEqual(
                expect.arrayContaining(['stroke']),
              );
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));

    it('merges data property updates onto the edge', () =>
      new Promise<void>((resolve, reject) => {
        const op = makeUpdateOp({ properties: { edgeType: 'control-flow' } });

        executor.execute(op, context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              const edge = cells.get('e1') as Record<string, ReturnType<typeof vi.fn>>;
              expect(edge['setData']).toHaveBeenCalledWith(
                expect.objectContaining({ edgeType: 'control-flow' }),
                { overwrite: true },
              );
              expect(result.metadata?.['changedProperties']).toContain('properties');
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));

    it('removes a metadata entry instead of deep-merging arrays (#964)', () =>
      new Promise<void>((resolve, reject) => {
        const edge = cells.get('e1') as MockEdgeData;
        edge.setData({
          _metadata: [
            { key: 'a', value: '1' },
            { key: 'b', value: '2' },
          ],
        });
        edge.setData.mockClear();
        const op = makeUpdateOp({ properties: { _metadata: [{ key: 'a', value: '1' }] } });

        executor.execute(op, context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(edge.getData()['_metadata']).toEqual([{ key: 'a', value: '1' }]);
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));

    it('preserves data fields not included in the update and deletes null-valued keys', () =>
      new Promise<void>((resolve, reject) => {
        const edge = cells.get('e1') as MockEdgeData;
        edge.setData({ edgeType: 'flow', keep: { x: 1 }, drop: 'gone' });
        const op = makeUpdateOp({ properties: { edgeType: 'control-flow', drop: null } });

        executor.execute(op, context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(edge.getData()).toEqual({ edgeType: 'control-flow', keep: { x: 1 } });
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));

    it('reassigns the source endpoint via the EdgeInfo-shaped source terminal', () =>
      new Promise<void>((resolve, reject) => {
        cells.set('n3', createMockNode('n3'));
        const op = makeUpdateOp({ source: { cell: 'n3', port: 'right' } });

        executor.execute(op, context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              const edge = cells.get('e1') as Record<string, ReturnType<typeof vi.fn>>;
              expect(edge['setSource']).toHaveBeenCalledWith({ cell: 'n3', port: 'right' });
              expect(result.metadata?.['changedProperties']).toContain('source');
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));

    it('fails when the source terminal points at a missing node', () =>
      new Promise<void>((resolve, reject) => {
        const op = makeUpdateOp({ source: { cell: 'missing' } });

        executor.execute(op, context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(false);
              expect(result.error).toContain('New source node not found');
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));

    it('reassigns the target endpoint via the EdgeInfo-shaped target terminal', () =>
      new Promise<void>((resolve, reject) => {
        cells.set('n4', createMockNode('n4'));
        const op = makeUpdateOp({ target: { cell: 'n4' } });

        executor.execute(op, context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              const edge = cells.get('e1') as Record<string, ReturnType<typeof vi.fn>>;
              expect(edge['setTarget']).toHaveBeenCalledWith(
                expect.objectContaining({ cell: 'n4' }),
              );
              expect(result.metadata?.['changedProperties']).toContain('target');
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));
  });

  // -------------------------------------------------------------------------
  // delete-edge
  // -------------------------------------------------------------------------
  describe('delete-edge', () => {
    function makeDeleteOp(edgeId = 'e1'): DeleteEdgeOperation {
      return {
        id: 'op-delete',
        type: 'delete-edge',
        source: 'user-interaction',
        priority: 'normal',
        timestamp: Date.now(),
        edgeId,
      };
    }

    it('removes an existing edge', () =>
      new Promise<void>((resolve, reject) => {
        const edge = createMockEdge('e1');
        cells.set('e1', edge);

        executor.execute(makeDeleteOp(), context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.affectedCellIds).toEqual(['e1']);
              expect(mockGraph.removeEdge).toHaveBeenCalledWith(edge);
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));

    it('treats deleting a non-existent edge as success (idempotent)', () =>
      new Promise<void>((resolve, reject) => {
        executor.execute(makeDeleteOp('missing'), context).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.affectedCellIds).toEqual([]);
              expect(mockGraph.removeEdge).not.toHaveBeenCalled();
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
          error: err => reject(err instanceof Error ? err : new Error(String(err))),
        });
      }));
  });

  describe('unsupported operations', () => {
    it('fails the graph validation when the graph is null', () =>
      new Promise<void>((resolve, reject) => {
        const op: DeleteEdgeOperation = {
          id: 'op-delete',
          type: 'delete-edge',
          source: 'user-interaction',
          priority: 'normal',
          timestamp: Date.now(),
          edgeId: 'e1',
        };

        executor.execute(op, { ...context, graph: null as never }).subscribe({
          next: () => reject(new Error('expected an error')),
          error: err => {
            try {
              expect((err as Error).message).toContain('Graph not available');
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          },
        });
      }));
  });
});
