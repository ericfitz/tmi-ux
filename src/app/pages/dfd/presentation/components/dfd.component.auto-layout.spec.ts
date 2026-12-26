// This project uses vitest for all unit tests, with native vitest syntax.
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project.

import '@angular/compiler';

import { describe, expect, it, vi } from 'vitest';

import { DfdComponent } from './dfd.component';

describe('DfdComponent auto-layout when a node joins a container', () => {
  function fireJoin(isApplyingRemoteChange: boolean): ReturnType<typeof vi.fn> {
    const handlers: Record<string, (args: unknown) => void> = {};
    const runLayout = vi.fn();
    const comp = Object.assign(Object.create(DfdComponent.prototype), {
      _inLayoutCycle: false,
      _runLayoutCycle: runLayout,
      appDfdOrchestrator: {
        getGraph: {
          on: (event: string, handler: (args: unknown) => void) => (handlers[event] = handler),
          getCellById: () => ({ isNode: () => true }),
        },
      },
      appStateService: { getCurrentState: () => ({ isApplyingRemoteChange }) },
      _destroy$: { subscribe: vi.fn() },
    }) as { subscribeToAutoLayoutTriggers(): void };

    comp.subscribeToAutoLayoutTriggers();
    handlers['node:change:children']({
      node: {},
      current: ['child'],
      options: { ui: true },
    });
    return runLayout;
  }

  it('lays out the container after a local drop', () => {
    expect(fireJoin(false)).toHaveBeenCalledOnce();
  });

  it("does not lay out for a collaborator's change (#1028)", () => {
    expect(fireJoin(true)).not.toHaveBeenCalled();
  });
});
