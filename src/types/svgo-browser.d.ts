declare module 'svgo/dist/svgo.browser.js' {
  import type { Config } from 'svgo';

  export function optimize(svgString: string, config?: Config): { data: string };
}
