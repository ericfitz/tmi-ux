// This project uses vitest for all unit tests, with native vitest syntax.
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project.

import '@angular/compiler';

import { describe, expect, it, vi } from 'vitest';

import { DfdComponent } from './dfd.component';

describe('DfdComponent auto-layout on parent change', () => {
  function fireParentChange(isApplyingRemoteChange: boolean): ReturnType<typeof vi.fn> {
    const handlers: Record<string, (args: unknown) => void> = {};
    const runLayout = vi.fn();
    const comp = Object.assign(Object.create(DfdComponent.prototype), {
      _inLayoutCycle: false,
      _runLayoutCycle: runLayout,
      appDfdOrchestrator: {
        getGraph: {
          on: (event: string, handler: (args: unknown) => void) => (handlers[event] = handler),
        },
      },
      appStateService: { getCurrentState: () => ({ isApplyingRemoteChange }) },
      _destroy$: { subscribe: vi.fn() },
    }) as { subscribeToAutoLayoutTriggers(): void };

    comp.subscribeToAutoLayoutTriggers();
    handlers['node:change:parent']({ node: { getParent: () => ({ id: 'parent' }) } });
    return runLayout;
  }

  it('lays out the new parent after a local change', () => {
    expect(fireParentChange(false)).toHaveBeenCalledOnce();
  });

  it("does not lay out for a collaborator's change (#1028)", () => {
    expect(fireParentChange(true)).not.toHaveBeenCalled();
  });
});
