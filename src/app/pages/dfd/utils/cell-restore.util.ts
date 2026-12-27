/**
 * Write a cell snapshot back to the graph: the inverse of `captureCellForHistory`.
 *
 * Undo, redo and remote collaboration all go through here, so a property that is
 * captured is also restored. Do not translate a snapshot into per-property
 * updates elsewhere: that is how colors, ports and bends were lost (#1124, #1125).
 */

import {
  Cell as X6Cell,
  Edge,
  EdgeMetadata,
  Graph,
  Node,
  NodeMetadata,
  ObjectExt,
  PointLike,
  TerminalCellData,
} from '@antv/x6';

import { Cell } from '../../../core/types/websocket-message.types';
import { captureCellForHistory } from './cell-extraction.util';
import { normalizeCellFormat } from './cell-format-normalization.util';
import { normalizeCell } from './cell-normalization.util';
import { isEdgeShape } from './cell-property-filter.util';

/** The id of the node an edge terminal is attached to, if any. */
function terminalNodeId(terminal: unknown): string | undefined {
  return (terminal as { cell?: string } | undefined)?.cell;
}

/**
 * Reduce a snapshot to the properties that differ from `other`, so undoing one
 * edit leaves alone what a collaborator or a later unrecorded change did to the
 * rest of the cell. A property only `other` has becomes null, meaning "clear it".
 *
 * shortcut: compares whole top-level properties, so undoing a color change also
 * restores the label text (both are `attrs`); upgrade when that loses real edits.
 */
export function changedCellProperties(snapshot: Cell, other: Cell): Cell {
  const changed: Cell = { id: snapshot.id, shape: snapshot.shape };
  for (const key of new Set([...Object.keys(snapshot), ...Object.keys(other)])) {
    if (!ObjectExt.isEqual(snapshot[key], other[key])) {
      changed[key] = snapshot[key] ?? null;
    }
  }
  return changed;
}

/** Whether the snapshot is of an edge that ends at a node that is not in the graph. */
export function isEndMissing(graph: Graph, cell: Cell): boolean {
  return (
    isEdgeShape(cell.shape) &&
    [cell.source, cell.target].some(
      end => end && !graph.getCellById(terminalNodeId(end) ?? '')?.isNode(),
    )
  );
}

/**
 * Add the cell, or overwrite the properties of the existing cell that the
 * snapshot carries. Null clears a property; a missing one is left alone. The
 * parent is not applied, because it may not exist yet: see `setCellParent`.
 *
 * Port visibility is runtime state that snapshots do not carry; the caller
 * refreshes it afterwards.
 *
 * @throws If an edge's source or target node is not in the graph
 */
export function restoreCell(graph: Graph, snapshot: Cell): void {
  // Clone: the X6 store keeps the objects it is given and edits them in place.
  const cell = normalizeCellFormat(ObjectExt.cloneDeep(snapshot));
  if (isEndMissing(graph, cell)) {
    throw new Error(`Edge ${cell.id}: its source or target node is not in the graph`);
  }

  const existing = graph.getCellById(cell.id);
  if (!existing) {
    addCell(graph, cell);
    return;
  }
  if (cell.attrs) restoreAttrs(existing, cell.attrs);
  if (cell['data'] !== undefined) existing.setData(cell['data'], { overwrite: true });
  if (cell['visible'] !== undefined) existing.setVisible(cell['visible'] !== false);
  if (existing.isNode()) restoreNodeProperties(existing, cell);
  if (existing.isEdge()) restoreEdgeProperties(existing, cell);
}

/**
 * Make a node's parent match `parentId` (null for a top-level node). Do not use
 * X6's `removeFromParent()` to unembed: it also deletes the node from the graph.
 *
 * @returns False when the parent is missing or would create a cycle
 */
export function setCellParent(graph: Graph, nodeId: string, parentId: string | null): boolean {
  const node = graph.getCellById(nodeId);
  if (!node?.isNode()) return true;
  const current = node.getParent();
  if ((current?.id ?? null) === parentId) return true;

  const parent = parentId ? graph.getCellById(parentId) : null;
  if (parentId && (!parent?.isNode() || parent === node || parent.isDescendantOf(node))) {
    return false;
  }
  current?.unembed(node);
  // unembed() does nothing for a parent that does not list the node as a child
  node.setParent(null);
  parent?.embed(node);
  // As X6 does after a drag, so that the edges move with the container
  graph.getConnectedEdges(node, { deep: true }).forEach(updateEdgeParent);
  return true;
}

/**
 * Put an edge in the container that holds both of its ends, or in none. X6's
 * `updateParent` leaves the edge in its old container when the ends share none.
 */
export function updateEdgeParent(edge: Edge): void {
  if (!edge.updateParent()) edge.getParent()?.unembed(edge);
}

function addCell(graph: Graph, cell: Cell): void {
  const metadata: Record<string, unknown> = { ...cell };
  // X6 would store these ids without linking the cells.
  delete metadata['parent'];
  delete metadata['children'];
  if (isEdgeShape(cell.shape)) {
    graph.addEdge(metadata as EdgeMetadata);
  } else {
    graph.addNode(metadata as NodeMetadata);
  }
}

/**
 * Replace the attrs with the snapshot's over the shape defaults, which is what
 * loading the diagram produces. The selection glow (`filter`) is kept: it is
 * runtime state that snapshots do not carry.
 */
function restoreAttrs(existing: X6Cell, attrs: Record<string, unknown>): void {
  const defaults = (existing.constructor as typeof X6Cell).getDefaults().attrs;
  const next = ObjectExt.merge({}, defaults, attrs) as Record<string, Record<string, unknown>>;
  for (const [selector, value] of Object.entries(existing.getAttrs())) {
    if (value?.['filter'] !== undefined && next[selector]) {
      next[selector]['filter'] = value['filter'];
    }
  }
  // `dirty` re-renders the view, so attributes that are gone leave the SVG too.
  existing.replaceAttrs(next as Parameters<X6Cell['replaceAttrs']>[0], { dirty: true });
}

function restoreNodeProperties(node: Node, cell: Cell): void {
  if (cell.size) node.setSize(cell.size.width, cell.size.height);
  if (cell.position) node.setPosition(cell.position.x, cell.position.y);

  // Edits change port items only. Keep the node's own groups, and the
  // visibility in the live attrs, which snapshots do not carry.
  const ports = cell['ports'] as
    { items?: Array<{ id?: string; attrs?: object }> } | null | undefined;
  const current = normalizeCell(captureCellForHistory(node))['ports'] as typeof ports;
  if (Array.isArray(ports?.items) && !ObjectExt.isEqual(ports.items, current?.items)) {
    const items = ports.items.map(item => {
      const attrs = node.getPort(item.id ?? '')?.attrs;
      return attrs ? { ...item, attrs: ObjectExt.merge({}, item.attrs, attrs) } : item;
    });
    node.setProp('ports', { ...ports, ...node.getProp('ports'), items });
  }
}

function restoreEdgeProperties(edge: Edge, cell: Cell): void {
  const sameTerminal = (a: unknown, b: unknown): boolean => {
    const [x, y] = [a, b] as Array<{ cell?: string; port?: string }>;
    return x.cell === y.cell && x.port === y.port;
  };
  if (cell.source && !sameTerminal(cell.source, edge.getSource())) {
    edge.setSource(cell.source as TerminalCellData);
  }
  if (cell.target && !sameTerminal(cell.target, edge.getTarget())) {
    edge.setTarget(cell.target as TerminalCellData);
  }
  // As X6 does after a reconnect by hand: the ends decide which container holds the edge
  updateEdgeParent(edge);
  if (cell['vertices'] !== undefined) {
    edge.setVertices((cell['vertices'] ?? []) as PointLike[]);
  }
  if (cell['labels'] !== undefined) {
    edge.setLabels(cell['labels'] ?? []);
  }
}
