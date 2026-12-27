import type { Cell } from '@antv/x6';
import { getNodeTypeInfo } from './x6-cell-extensions';

/**
 * The attribute that carries a cell's glow. A transparent body (icon-only
 * mode, #638) has nothing to draw a shadow around, so the icon takes it.
 */
export function glowAttr(cell: Cell): string {
  if (!cell.isNode()) return 'line/filter';
  if (getNodeTypeInfo(cell)?.type === 'text-box') return 'text/filter';
  // Writing to a selector that the shape lacks would add it to the saved cell
  return cell.attr('body/stroke') === 'transparent' && cell.attr('icon')
    ? 'icon/filter'
    : 'body/filter';
}
