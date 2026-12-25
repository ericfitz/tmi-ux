/**
 * Cell extraction utility for DFD diagram persistence
 *
 * Extracts cells from an X6 graph instance using direct cell API methods
 * (cell.getAttrs(), cell.position(), etc.) instead of graph.toJSON().
 *
 * graph.toJSON() strips attrs that match registered shape defaults, which
 * causes user-set colors identical to defaults to be lost. This utility
 * reads from the cell instance store directly, preserving all attrs.
 *
 * Output format: X6 v2 nested format with position {x, y} and size {width, height}.
 * Compatible with normalizeCells() and sanitizeCellForApi().
 */

import { Graph } from '@antv/x6';
import { Cell } from '../../../core/types/websocket-message.types';
import { CANONICAL_EDGE_SHAPE, isEdgeShape } from './cell-property-filter.util';

/**
 * Extract all cells from an X6 graph with complete attrs.
 *
 * Uses cell.getAttrs() which returns the instance store as-is,
 * unlike graph.toJSON() which omits attrs matching shape defaults.
 *
 * @param graph The X6 graph instance
 * @returns Array of cells in X6 v2 nested format
 */
export function extractCellsFromGraph(graph: Graph): Cell[] {
  const graphCells = graph.getCells();
  const cells: Cell[] = [];

  for (const cell of graphCells) {
    try {
      if (cell.isNode()) {
        cells.push(extractNode(cell, graphCells));
      } else if (cell.isEdge()) {
        cells.push(extractEdge(cell));
      }
    } catch {
      // Skip cells that fail to extract — logged at call site
    }
  }

  return cells;
}

/**
 * Capture one cell for a history entry, with every attrs selector (so undo can
 * restore icons and badges) and the same fields the operation executors
 * snapshot. Like the REST extraction it reads the cell store directly: X6's
 * toJSON() drops attrs that equal the shape defaults.
 *
 * A handler that edits a cell before it dispatches the operation must call this
 * before the edit and pass the result as `metadata.previousCellState`; the
 * executor's own capture would record the edited cell as the previous one (#1124).
 *
 * @param cell An X6 node or edge
 * @returns The cell in X6 v2 nested format, not yet normalized
 */
export function captureCellForHistory(cell: any): Cell {
  if (cell.isEdge?.()) {
    return detach({
      id: cell.id,
      shape: cell.shape,
      source: cell.getSource(),
      target: cell.getTarget(),
      vertices: cell.getVertices?.() || [],
      attrs: cell.getAttrs(),
      labels: cell.getLabels?.() || [],
      data: cell.getData(),
      zIndex: cell.getZIndex(),
    });
  }
  const parent = cell.getParent?.();
  return detach({
    id: cell.id,
    shape: cell.shape,
    position: cell.getPosition(),
    size: cell.getSize(),
    attrs: cell.getAttrs(),
    ports: extractPortsForSave(cell),
    data: cell.getData(),
    visible: cell.isVisible?.(),
    zIndex: cell.getZIndex(),
    parent: parent?.isNode?.() ? parent.id : undefined,
  });
}

/** Copy a snapshot: X6 getters return live objects that later edits change. */
function detach(cell: Cell): Cell {
  return JSON.parse(JSON.stringify(cell)) as Cell;
}

/**
 * Extract a node cell with complete attrs and nested position/size format.
 */
function extractNode(cell: any, allCells: any[]): Cell {
  const attrs = cell.getAttrs() || {};
  const pos = cell.position();
  const sz = cell.size();

  const nodeCell: Cell = {
    id: cell.id,
    shape: cell.shape,
    position: { x: pos.x, y: pos.y },
    size: { width: sz.width, height: sz.height },
    zIndex: cell.getZIndex(),
    visible: true,
    attrs: {
      body: { ...(attrs.body || {}) },
      text: { ...(attrs.text || {}) },
    },
    ports: extractPortsForSave(cell),
    data: convertCellData(cell.getData()),
  };

  // Parent reference for embedded nodes
  const parent = cell.getParent();
  if (parent && parent.isNode()) {
    nodeCell['parent'] = parent.id;
  }

  // Children references
  const children = allCells.filter(c => c.isNode() && c.getParent()?.id === cell.id);
  if (children.length > 0) {
    nodeCell['children'] = children.map((c: any) => c.id);
  }

  return nodeCell;
}

/**
 * Extract an edge cell with source/target/vertices.
 */
function extractEdge(cell: any): Cell {
  const source = cell.getSource();
  const target = cell.getTarget();
  const attrs = cell.getAttrs() || {};

  const edgeCell: Cell = {
    id: cell.id,
    shape: CANONICAL_EDGE_SHAPE,
    source: {
      cell: source?.cell,
      port: source?.port,
    },
    target: {
      cell: target?.cell,
      port: target?.port,
    },
    vertices: cell.getVertices(),
    zIndex: cell.getZIndex(),
    attrs: {
      line: { ...(attrs.line || {}) },
    },
    data: convertCellData(cell.getData()),
  };

  // Labels
  const labels = cell.getLabels ? cell.getLabels() : [];
  if (labels && labels.length > 0) {
    edgeCell['labels'] = labels;
  }

  return edgeCell;
}

/**
 * Convert cell data to hybrid format for API persistence.
 * Mirrors the logic from AppDiagramService.convertCellDataToArray().
 */
function convertCellData(cellData: any): any {
  if (!cellData) {
    return { _metadata: [] };
  }
  const { metadata, _metadata, ...rest } = cellData;
  let meta = _metadata;
  if (!meta && metadata) {
    if (Array.isArray(metadata)) {
      meta = metadata;
    } else if (typeof metadata === 'object') {
      meta = Object.entries(metadata).map(([key, value]) => ({ key, value: String(value) }));
    }
  }
  return { ...rest, _metadata: meta ?? [] };
}

/** The port selectors whose style.visibility InfraPortStateService toggles on hover. */
const PORT_VISIBILITY_SELECTORS = ['circle', 'text'];

/**
 * Strip runtime-only port state before saving: the hover visibility on each
 * port's circle and text, and any style, selector or attrs object that leaves
 * empty. Every other port attr is kept.
 */
function cleanPortsForSave(ports: any): any {
  if (!ports || !ports.items) {
    return undefined;
  }

  return {
    ...ports,
    items: ports.items.map((port: any) => {
      if (!port?.attrs || typeof port.attrs !== 'object') {
        return port;
      }
      const attrs: Record<string, unknown> = { ...port.attrs };
      for (const selector of PORT_VISIBILITY_SELECTORS) {
        const selectorAttrs = attrs[selector] as Record<string, any> | undefined;
        if (!selectorAttrs || typeof selectorAttrs !== 'object') {
          continue;
        }
        const { style, ...rest } = selectorAttrs;
        const keptStyle: Record<string, unknown> =
          style && typeof style === 'object' ? { ...style } : {};
        delete keptStyle['visibility'];
        const cleaned = Object.keys(keptStyle).length > 0 ? { ...rest, style: keptStyle } : rest;
        if (Object.keys(cleaned).length > 0) {
          attrs[selector] = cleaned;
        } else {
          delete attrs[selector];
        }
      }
      const cleanedPort = { ...port, attrs };
      if (Object.keys(attrs).length === 0) {
        delete cleanedPort.attrs;
      }
      return cleanedPort;
    }),
  };
}

/**
 * Read a node's port configuration in the persisted `{groups, items}` shape.
 * History snapshots and the REST save both use this so the two never diverge
 * (X6's `getPorts()` returns a bare items array, which the API rejects).
 */
export function extractPortsForSave(cell: { getProp: (key: string) => unknown }): any {
  return cleanPortsForSave(cell.getProp('ports'));
}

/**
 * Reduce a full-fidelity history snapshot to the shape the REST save persists:
 * attrs limited to body/text (node) or line (edge), each present as the REST
 * extraction does, data normalized with `_metadata`, and empty labels omitted. History keeps every
 * selector so undo can restore icons and badges; the wire format carries only
 * the persisted ones. A partial cell (none of attrs, data or ports) is returned
 * unchanged: adding keys to it would make receivers overwrite state the sender
 * never described.
 */
export function projectCellToSaveShape(cell: Cell): Cell {
  if (!('attrs' in cell) && !('data' in cell) && !('ports' in cell)) {
    return cell;
  }
  const attrs = cell.attrs && typeof cell.attrs === 'object' ? cell.attrs : {};
  const keep = isEdgeShape(cell.shape) ? ['line'] : ['body', 'text'];
  const projected: Record<string, unknown> = {};
  for (const key of keep) {
    const value = attrs[key];
    projected[key] = value && typeof value === 'object' ? { ...value } : {};
  }
  const projectedCell: Cell = { ...cell, attrs: projected, data: convertCellData(cell['data']) };
  if (Array.isArray(projectedCell['labels']) && projectedCell['labels'].length === 0) {
    delete projectedCell['labels'];
  }
  return projectedCell;
}
