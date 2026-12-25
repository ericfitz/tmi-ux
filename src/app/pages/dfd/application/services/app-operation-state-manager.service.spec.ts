/**
 * Unit tests for AppOperationStateManager
 * Tests: Vitest Framework
 * Run: pnpm test -- src/app/pages/dfd/application/services/app-operation-state-manager.service.spec.ts
 * Policy: No tests are skipped or disabled
 */

import '@angular/compiler';
import { vi, expect, beforeEach, afterEach, describe, it } from 'vitest';
import { AppOperationStateManager } from './app-operation-state-manager.service';
import { createMockGraph } from './test-helpers/mock-services';

describe('AppOperationStateManager', () => {
  let service: AppOperationStateManager;
  let mockGraph: ReturnType<typeof createMockGraph>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGraph = createMockGraph();

    service = new AppOperationStateManager();
  });

  afterEach(() => {
    service.dispose();
  });

  describe('Service Initialization', () => {
    it('should create the service', () => {
      expect(service).toBeDefined();
    });

    it('should expose stateEvents$ observable', () => {
      const newService = new AppOperationStateManager();
      expect(newService.stateEvents$).toBeDefined();
      newService.dispose();
    });
  });

  describe('executeRemoteOperation()', () => {
    it('should emit start and end events', () => {
      const events: any[] = [];
      service.stateEvents$.subscribe(event => events.push(event));

      const operation = vi.fn(() => 'result');
      const result = service.executeRemoteOperation(mockGraph, operation);

      expect(result).toBe('result');
      expect(events).toHaveLength(2);
      expect(events[0]).toMatchObject({ type: 'remote-operation-start' });
      expect(events[1]).toMatchObject({ type: 'remote-operation-end' });
    });

    it('should emit end event even on error', () => {
      const events: any[] = [];
      service.stateEvents$.subscribe(event => events.push(event));

      expect(() => {
        service.executeRemoteOperation(mockGraph, () => {
          throw new Error('Operation failed');
        });
      }).toThrow('Operation failed');

      expect(events).toHaveLength(2);
      expect(events[0]).toMatchObject({ type: 'remote-operation-start' });
      expect(events[1]).toMatchObject({ type: 'remote-operation-end' });
    });

    it('should include timestamps in events', () => {
      const events: any[] = [];
      service.stateEvents$.subscribe(event => events.push(event));

      service.executeRemoteOperation(mockGraph, () => 'result');

      expect(events[0].timestamp).toBeDefined();
      expect(events[1].timestamp).toBeDefined();
    });
  });

  describe('Graph Operation Execution', () => {
    it('should execute atomic operation with batchUpdate', () => {
      const operation = vi.fn(() => 'result');

      const result = service.executeAtomicOperation(mockGraph, operation, 'node-create');

      expect(result).toBe('result');
      expect(mockGraph.batchUpdate).toHaveBeenCalled();
    });

    it('should execute compound operation with batchUpdate', () => {
      const operation = vi.fn(() => 'result');

      const result = service.executeCompoundOperation(mockGraph, operation, 'multi-delete');

      expect(result).toBe('result');
      expect(mockGraph.batchUpdate).toHaveBeenCalled();
    });

    it('should execute visual effect directly', () => {
      const operation = vi.fn();

      service.executeVisualEffect(mockGraph, operation);

      expect(operation).toHaveBeenCalled();
      expect(mockGraph.batchUpdate).not.toHaveBeenCalled();
    });
  });

  describe('Edge Cases', () => {
    it('should handle executeRemoteOperation without AppStateService', () => {
      const newService = new AppOperationStateManager();

      const result = newService.executeRemoteOperation(mockGraph, () => 'result');

      expect(result).toBe('result');
    });
  });
});
