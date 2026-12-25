/**
 * Test suite for NodeOperationExecutor
 */

import '@angular/compiler';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { NodeOperationExecutor } from './node-operation-executor';
import {
  CreateNodeOperation,
  UpdateNodeOperation,
  DeleteNodeOperation,
  OperationContext,
  GraphOperation,
} from '../../types/graph-operation.types';

describe('NodeOperationExecutor', () => {
  let executor: NodeOperationExecutor;
  let mockLogger: any;
  let mockGraph: any;
  let mockNodeService: any;
  let operationContext: OperationContext;

  beforeEach(() => {
    mockLogger = {
      debug: vi.fn(),
      debugComponent: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    mockGraph = {
      addNode: vi.fn(),
      getCellById: vi.fn(),
      removeNode: vi.fn(),
      getConnectedEdges: vi.fn(),
    };

    mockNodeService = {
      removeNode: vi.fn().mockReturnValue(true),
    };

    // Create executor directly without TestBed
    executor = new NodeOperationExecutor(mockLogger, mockNodeService);

    operationContext = {
      graph: mockGraph,
      diagramId: 'test-diagram',
      threatModelId: 'test-tm',
      providerId: 'test-user',
      isCollaborating: false,
      permissions: ['read', 'write'],
    };
  });

  describe('Executor Capabilities', () => {
    it('should handle node operations', () => {
      expect(executor.canExecute({ type: 'create-node' } as GraphOperation)).toBe(true);
      expect(executor.canExecute({ type: 'update-node' } as GraphOperation)).toBe(true);
      expect(executor.canExecute({ type: 'delete-node' } as GraphOperation)).toBe(true);
      expect(executor.canExecute({ type: 'create-edge' } as GraphOperation)).toBe(false);
    });

    it('should have correct priority', () => {
      expect(executor.priority).toBe(100);
    });
  });

  describe('Create Node Operations', () => {
    let createNodeOperation: CreateNodeOperation;

    beforeEach(() => {
      createNodeOperation = {
        id: 'create-node-123',
        type: 'create-node',
        source: 'user-interaction',
        priority: 'normal',
        timestamp: Date.now(),
        nodeData: {
          nodeType: 'process',
          position: { x: 100, y: 100 },
          size: { width: 120, height: 60 },
          label: 'Test Node',
          style: {
            fill: '#ffffff',
            stroke: '#000000',
            strokeWidth: 1,
          },
          properties: {
            description: 'Test node description',
          },
        },
      };
    });

    it('should create node successfully', () => {
      const mockNode = {
        id: 'generated-node-id',
        addCssClass: vi.fn(),
      };
      mockGraph.addNode.mockReturnValue(mockNode);

      return new Promise<void>((resolve, reject) => {
        executor.execute(createNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.operationType).toBe('create-node');
              expect(result.affectedCellIds).toContain('generated-node-id');
              expect(mockGraph.addNode).toHaveBeenCalled();

              const nodeConfig = mockGraph.addNode.mock.calls[0][0];
              expect(nodeConfig.x).toBe(100);
              expect(nodeConfig.y).toBe(100);
              expect(nodeConfig.width).toBe(120);
              expect(nodeConfig.height).toBe(60);
              expect(nodeConfig.attrs.text.text).toBe('Test Node');

              resolve();
            } catch (error) {
              reject(new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should generate ID when not provided', () => {
      createNodeOperation = {
        ...createNodeOperation,
        nodeData: { ...createNodeOperation.nodeData, id: undefined },
      };

      const mockNode = { id: 'auto-generated-id' };
      mockGraph.addNode.mockReturnValue(mockNode);

      return new Promise<void>((resolve, reject) => {
        executor.execute(createNodeOperation, operationContext).subscribe({
          next: result => {
            expect(result.success).toBe(true);
            expect(result.affectedCellIds).toContain('auto-generated-id');
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should apply custom styling', () => {
      createNodeOperation = {
        ...createNodeOperation,
        nodeData: {
          ...createNodeOperation.nodeData,
          style: {
            fill: '#ff0000',
            stroke: '#00ff00',
            strokeWidth: 3,
            fontSize: 16,
            textColor: '#0000ff',
            cssClass: 'custom-node-class',
          },
        },
      };

      const mockNode = {
        id: 'styled-node',
        addCssClass: vi.fn(),
      };
      mockGraph.addNode.mockReturnValue(mockNode);

      return new Promise<void>((resolve, reject) => {
        executor.execute(createNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);

              const nodeConfig = mockGraph.addNode.mock.calls[0][0];
              expect(nodeConfig.attrs.body.fill).toBe('#ff0000');
              expect(nodeConfig.attrs.body.stroke).toBe('#00ff00');
              expect(nodeConfig.attrs.body.strokeWidth).toBe(3);
              expect(nodeConfig.attrs.text.fontSize).toBe(16);
              expect(nodeConfig.attrs.text.fill).toBe('#0000ff');

              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should handle creation errors', () => {
      mockGraph.addNode.mockImplementation(() => {
        throw new Error('Node creation failed');
      });

      return new Promise<void>((resolve, reject) => {
        executor.execute(createNodeOperation, operationContext).subscribe({
          next: result => {
            expect(result.success).toBe(false);
            expect(result.error).toContain('Failed to create node');
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should use default values for missing properties', () => {
      createNodeOperation = {
        ...createNodeOperation,
        nodeData: {
          nodeType: 'process',
          // Missing position, size, label, style, properties
        },
      };

      const mockNode = { id: 'default-node' };
      mockGraph.addNode.mockReturnValue(mockNode);

      return new Promise<void>((resolve, reject) => {
        executor.execute(createNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);

              const nodeConfig = mockGraph.addNode.mock.calls[0][0];
              expect(nodeConfig.x).toBe(100); // Default position
              expect(nodeConfig.y).toBe(100);
              expect(nodeConfig.width).toBe(140); // Default size for process nodes
              expect(nodeConfig.height).toBe(60); // Default height for process nodes
              expect(nodeConfig.attrs.text.text).toBe('Process'); // Default label for process nodes

              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });
  });

  describe('Update Node Operations', () => {
    let updateNodeOperation: UpdateNodeOperation;
    let mockNode: any;

    beforeEach(() => {
      updateNodeOperation = {
        id: 'update-node-123',
        type: 'update-node',
        source: 'user-interaction',
        priority: 'normal',
        timestamp: Date.now(),
        nodeId: 'existing-node-id',
        updates: {
          label: 'Updated Label',
          position: { x: 200, y: 200 },
          size: { width: 150, height: 80 },
          style: {
            fill: '#ffff00',
          },
          properties: {
            updated: true,
          },
        },
      };

      mockNode = {
        id: 'existing-node-id',
        shape: 'process',
        isNode: vi.fn().mockReturnValue(true),
        setPosition: vi.fn(),
        setSize: vi.fn(),
        setAttrByPath: vi.fn(),
        getData: vi.fn().mockReturnValue({ existing: 'data' }),
        setData: vi.fn(),
        getAttrs: vi.fn().mockReturnValue({}),
        getProp: vi.fn().mockReturnValue(undefined),
        getPosition: vi.fn().mockReturnValue({ x: 100, y: 100 }),
        getSize: vi.fn().mockReturnValue({ width: 100, height: 60 }),
        getAttrByPath: vi.fn().mockReturnValue('Old Label'),
        getZIndex: vi.fn().mockReturnValue(1),
      };
    });

    it('should update node successfully', () => {
      mockGraph.getCellById.mockReturnValue(mockNode);

      return new Promise<void>((resolve, reject) => {
        executor.execute(updateNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.operationType).toBe('update-node');
              expect(result.affectedCellIds).toContain('existing-node-id');

              expect(mockNode.setPosition).toHaveBeenCalledWith(200, 200);
              expect(mockNode.setSize).toHaveBeenCalledWith(150, 80);
              expect(mockNode.setAttrByPath).toHaveBeenCalledWith('text/text', 'Updated Label');
              expect(mockNode.setAttrByPath).toHaveBeenCalledWith('body/fill', '#ffff00');
              expect(mockNode.setData).toHaveBeenCalledWith(
                { existing: 'data', updated: true },
                { overwrite: true },
              );

              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should handle node not found', () => {
      mockGraph.getCellById.mockReturnValue(null);

      return new Promise<void>((resolve, reject) => {
        executor.execute(updateNodeOperation, operationContext).subscribe({
          next: result => {
            expect(result.success).toBe(false);
            expect(result.error).toContain('Node not found');
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should handle partial updates', () => {
      updateNodeOperation = {
        ...updateNodeOperation,
        updates: {
          label: 'Only Label Update',
        },
      };

      mockGraph.getCellById.mockReturnValue(mockNode);

      return new Promise<void>((resolve, reject) => {
        executor.execute(updateNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);

              expect(mockNode.setAttrByPath).toHaveBeenCalledWith('text/text', 'Only Label Update');
              expect(mockNode.setPosition).not.toHaveBeenCalled();
              expect(mockNode.setSize).not.toHaveBeenCalled();

              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should handle update errors', () => {
      mockGraph.getCellById.mockReturnValue(mockNode);
      mockNode.setPosition.mockImplementation(() => {
        throw new Error('Update failed');
      });

      return new Promise<void>((resolve, reject) => {
        executor.execute(updateNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(false);
              expect(result.error).toContain('Failed to update node');
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should track which properties were changed', () => {
      mockGraph.getCellById.mockReturnValue(mockNode);

      return new Promise<void>((resolve, reject) => {
        executor.execute(updateNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.metadata?.['changedProperties']).toContain('position');
              expect(result.metadata?.['changedProperties']).toContain('size');
              expect(result.metadata?.['changedProperties']).toContain('label');
              expect(result.metadata?.['changedProperties']).toContain('fill');
              expect(result.metadata?.['changedProperties']).toContain('properties');
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should delete a key from node data when its value in properties is null', () => {
      mockNode.getData.mockReturnValue({ nodeType: 'process', _arch: { provider: 'aws' } });
      updateNodeOperation = {
        ...updateNodeOperation,
        updates: {
          properties: { _arch: null },
        },
      };
      mockGraph.getCellById.mockReturnValue(mockNode);

      return new Promise<void>((resolve, reject) => {
        executor.execute(updateNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              const setDataArg = mockNode.setData.mock.calls[0][0];
              expect(setDataArg).not.toHaveProperty('_arch');
              expect(setDataArg.nodeType).toBe('process');
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('keeps the other port labels when one port label changes (#1056)', () => {
      mockNode.getData.mockReturnValue({ portLabels: { left: { text: 'in' } } });
      updateNodeOperation = {
        ...updateNodeOperation,
        updates: { properties: { portLabels: { top: { text: 'out' } } } },
      };
      mockGraph.getCellById.mockReturnValue(mockNode);

      executor.execute(updateNodeOperation, operationContext).subscribe();

      expect(mockNode.setData.mock.calls[0][0]['portLabels']).toEqual({
        left: { text: 'in' },
        top: { text: 'out' },
      });
    });

    it('should replace node data entirely when properties contains a data key', () => {
      mockNode.getData.mockReturnValue({
        nodeType: 'process',
        _arch: { provider: 'aws' },
        extra: 'value',
      });
      updateNodeOperation = {
        ...updateNodeOperation,
        updates: {
          properties: { data: { nodeType: 'process' } },
        },
      };
      mockGraph.getCellById.mockReturnValue(mockNode);

      return new Promise<void>((resolve, reject) => {
        executor.execute(updateNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              const setDataArg = mockNode.setData.mock.calls[0][0];
              expect(setDataArg).toEqual({ nodeType: 'process' });
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });
  });

  describe('Delete Node Operations', () => {
    let deleteNodeOperation: DeleteNodeOperation;
    let mockNode: any;
    let mockConnectedEdges: any[];

    beforeEach(() => {
      deleteNodeOperation = {
        id: 'delete-node-123',
        type: 'delete-node',
        source: 'user-interaction',
        priority: 'normal',
        timestamp: Date.now(),
        nodeId: 'node-to-delete',
      };

      mockNode = {
        isNode: vi.fn().mockReturnValue(true),
        getPosition: vi.fn().mockReturnValue({ x: 100, y: 100 }),
        getSize: vi.fn().mockReturnValue({ width: 120, height: 60 }),
        getAttrs: vi.fn().mockReturnValue({ text: { text: 'Test Node' } }),
        getAttrByPath: vi.fn().mockReturnValue('Test Node'),
        getZIndex: vi.fn().mockReturnValue(1),
        getData: vi.fn().mockReturnValue({ nodeType: 'process' }),
        getProp: vi.fn().mockReturnValue(undefined),
        isVisible: vi.fn().mockReturnValue(true),
        getParent: vi.fn().mockReturnValue(null),
        getChildren: vi.fn().mockReturnValue([]),
        id: 'node-to-delete',
        shape: 'rect',
      };

      mockConnectedEdges = [
        {
          id: 'edge-1',
          shape: 'flow',
          getAttrs: vi.fn().mockReturnValue({}),
          getSource: vi.fn().mockReturnValue({ cell: 'source-1' }),
          getTarget: vi.fn().mockReturnValue({ cell: 'target-1' }),
          getVertices: vi.fn().mockReturnValue([]),
          getAttrByPath: vi.fn().mockReturnValue('Edge 1'),
          getZIndex: vi.fn().mockReturnValue(1),
        },
        {
          id: 'edge-2',
          shape: 'flow',
          getAttrs: vi.fn().mockReturnValue({}),
          getProp: vi.fn().mockReturnValue(undefined),
          getSource: vi.fn().mockReturnValue({ cell: 'source-2' }),
          getTarget: vi.fn().mockReturnValue({ cell: 'target-2' }),
          getVertices: vi.fn().mockReturnValue([]),
          getAttrByPath: vi.fn().mockReturnValue('Edge 2'),
          getZIndex: vi.fn().mockReturnValue(1),
        },
      ];
    });

    it('should delete node successfully via InfraNodeService', () => {
      mockGraph.getCellById.mockReturnValue(mockNode);
      mockGraph.getConnectedEdges.mockReturnValue(mockConnectedEdges);

      return new Promise<void>((resolve, reject) => {
        executor.execute(deleteNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.operationType).toBe('delete-node');
              expect(result.affectedCellIds).toContain('node-to-delete');
              expect(result.affectedCellIds).toContain('edge-1');
              expect(result.affectedCellIds).toContain('edge-2');

              expect(mockNodeService.removeNode).toHaveBeenCalledWith(mockGraph, 'node-to-delete', {
                suppressHistory: true,
              });
              expect(result.metadata?.['connectedEdgesCount']).toBe(2);

              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should handle node not found gracefully', () => {
      mockGraph.getCellById.mockReturnValue(null);

      return new Promise<void>((resolve, reject) => {
        executor.execute(deleteNodeOperation, operationContext).subscribe({
          next: result => {
            expect(result.success).toBe(true);
            expect(result.affectedCellIds).toHaveLength(0);
            expect(mockGraph.removeNode).not.toHaveBeenCalled();
            resolve();
          },
          error: reject,
        });
      });
    });

    it('should handle deletion failure from InfraNodeService', () => {
      mockGraph.getCellById.mockReturnValue(mockNode);
      mockGraph.getConnectedEdges.mockReturnValue([]);
      mockNodeService.removeNode.mockReturnValue(false);

      return new Promise<void>((resolve, reject) => {
        executor.execute(deleteNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(false);
              expect(result.error).toContain('InfraNodeService.removeNode failed');
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should handle deletion exception', () => {
      mockGraph.getCellById.mockReturnValue(mockNode);
      mockGraph.getConnectedEdges.mockReturnValue([]);
      mockNodeService.removeNode.mockImplementation(() => {
        throw new Error('Deletion failed');
      });

      return new Promise<void>((resolve, reject) => {
        executor.execute(deleteNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(false);
              expect(result.error).toContain('Failed to delete node');
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should store node data for undo functionality', () => {
      mockGraph.getCellById.mockReturnValue(mockNode);
      mockGraph.getConnectedEdges.mockReturnValue(mockConnectedEdges);

      return new Promise<void>((resolve, reject) => {
        executor.execute(deleteNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.metadata?.['deletedNodeData']).toBeDefined();
              expect(result.metadata?.['deletedNodeData'].id).toBe('node-to-delete');
              expect(result.metadata?.['deletedNodeData'].shape).toBe('rect');
              expect(result.metadata?.['deletedEdgeIds']).toEqual(['edge-1', 'edge-2']);
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should handle nodes with no connected edges', () => {
      mockGraph.getCellById.mockReturnValue(mockNode);
      mockGraph.getConnectedEdges.mockReturnValue([]);

      return new Promise<void>((resolve, reject) => {
        executor.execute(deleteNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.affectedCellIds).toEqual(['node-to-delete']);
              expect(result.metadata?.['connectedEdgesCount']).toBe(0);
              expect(mockNodeService.removeNode).toHaveBeenCalledWith(mockGraph, 'node-to-delete', {
                suppressHistory: true,
              });
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should include unembedded child IDs in affectedCellIds', () => {
      const mockChild1 = {
        id: 'child-1',
        isNode: vi.fn().mockReturnValue(true),
      };
      const mockChild2 = {
        id: 'child-2',
        isNode: vi.fn().mockReturnValue(true),
      };
      mockNode.getChildren.mockReturnValue([mockChild1, mockChild2]);
      mockGraph.getCellById.mockReturnValue(mockNode);
      mockGraph.getConnectedEdges.mockReturnValue([]);

      return new Promise<void>((resolve, reject) => {
        executor.execute(deleteNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.affectedCellIds).toContain('node-to-delete');
              expect(result.affectedCellIds).toContain('child-1');
              expect(result.affectedCellIds).toContain('child-2');
              expect(result.metadata?.['unembeddedChildIds']).toEqual(['child-1', 'child-2']);
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should capture parent reference in previousState', () => {
      const mockParent = {
        id: 'parent-node',
        isNode: vi.fn().mockReturnValue(true),
      };
      mockNode.getParent.mockReturnValue(mockParent);
      mockGraph.getCellById.mockReturnValue(mockNode);
      mockGraph.getConnectedEdges.mockReturnValue([]);

      return new Promise<void>((resolve, reject) => {
        executor.execute(deleteNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.previousState).toBeDefined();
              const nodeState = result.previousState?.find((s: any) => s.id === 'node-to-delete');
              expect(nodeState?.['parent']).toBe('parent-node');
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should capture children state in previousState for undo', () => {
      const mockChild = {
        id: 'child-node',
        shape: 'rect',
        isNode: vi.fn().mockReturnValue(true),
        getPosition: vi.fn().mockReturnValue({ x: 150, y: 150 }),
        getSize: vi.fn().mockReturnValue({ width: 80, height: 40 }),
        getAttrs: vi.fn().mockReturnValue({}),
        getProp: vi.fn().mockReturnValue(undefined),
        getData: vi.fn().mockReturnValue({}),
        isVisible: vi.fn().mockReturnValue(true),
        getZIndex: vi.fn().mockReturnValue(2),
        getParent: vi.fn().mockReturnValue(mockNode),
      };
      mockNode.getChildren.mockReturnValue([mockChild]);

      mockGraph.getCellById.mockImplementation((id: string) => {
        if (id === 'node-to-delete') return mockNode;
        if (id === 'child-node') return mockChild;
        return null;
      });
      mockGraph.getConnectedEdges.mockReturnValue([]);

      return new Promise<void>((resolve, reject) => {
        executor.execute(deleteNodeOperation, operationContext).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(true);
              expect(result.previousState).toBeDefined();
              const childState = result.previousState?.find((s: any) => s.id === 'child-node');
              expect(childState).toBeDefined();
              expect(childState?.['parent']).toBe('node-to-delete');
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });
  });

  describe('Operation Validation', () => {
    it('should handle missing graph gracefully', () => {
      const operation: CreateNodeOperation = {
        id: 'test-op',
        type: 'create-node',
        source: 'test',
        priority: 'normal',
        timestamp: Date.now(),
        nodeData: {
          nodeType: 'process',
          position: { x: 100, y: 100 },
          size: { width: 120, height: 60 },
          label: 'Test',
          style: {},
          properties: {},
        },
      };

      // Intentionally malformed: graph is required, but this test exercises the
      // executor's handling of a missing graph.
      const contextWithoutGraph = {
        ...operationContext,
        graph: null,
      } as unknown as OperationContext;

      return new Promise<void>((resolve, reject) => {
        executor.execute(operation, contextWithoutGraph).subscribe({
          next: result => {
            try {
              expect(result.success).toBe(false);
              expect(result.error).toBeDefined();
              resolve();
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
          error: reject,
        });
      });
    });

    it('should handle unsupported operation types', () => {
      const unsupportedOperation = {
        id: 'unsupported',
        type: 'unsupported-type',
        source: 'test',
        priority: 'normal',
        timestamp: Date.now(),
      } as unknown as GraphOperation; // deliberately unsupported operation type

      return new Promise<void>((resolve, reject) => {
        executor.execute(unsupportedOperation, operationContext).subscribe({
          next: result => {
            expect(result.success).toBe(false);
            expect(result.error).toContain('Unsupported operation type');
            resolve();
          },
          error: reject,
        });
      });
    });
  });
});
