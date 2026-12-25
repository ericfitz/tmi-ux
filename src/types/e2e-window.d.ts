import type { Graph } from '@antv/x6';
import type { AppDfdOrchestrator } from '../app/pages/dfd/application/services/app-dfd-orchestrator.service';

declare global {
  /** Internal services the app exposes to e2e tests when `enableE2eTools` is on. */
  interface E2eBridge {
    dfd?: {
      /** Null until the graph has initialized. */
      readonly graph: Graph | null;
      readonly orchestrator: AppDfdOrchestrator;
    };
  }

  interface Window {
    __e2e?: E2eBridge;
  }
}
