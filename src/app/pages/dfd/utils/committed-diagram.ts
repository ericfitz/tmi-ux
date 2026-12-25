/**
 * A copy of the diagram as last committed. History finds what an edit changed by
 * comparing the graph with it, so no edit site supplies the state before the edit.
 *
 * shortcut: compares the whole diagram on every edit, upgrade when an edit on a real diagram lags
 */

import { Graph, ObjectExt } from '@antv/x6';

import { Cell } from '../../../core/types/websocket-message.types';
import { captureCellForHistory } from './cell-extraction.util';
import { normalizeCell } from './cell-normalization.util';
import { changedCellProperties } from './cell-restore.util';

export interface DiagramDifference {
  /** Changed and added cells, as they are now. */
  cells: Cell[];
  /** Changed and removed cells, as they were. */
  previousCells: Cell[];
}

export class CommittedDiagram {
  private _cells: Map<string, Cell>;

  /** Starts as the graph's state. */
  constructor(private readonly _graph: Graph) {
    this._cells = this._snapshot();
  }

  /** The copy becomes the graph's state. */
  sync(): void {
    this._cells = this._snapshot();
  }

  /** The difference from the copy, which then becomes the graph's state; null if none. */
  commit(): DiagramDifference | null {
    const before = this._cells;
    const after = this._snapshot();
    this._cells = after;

    const cells = [...after.values()]
      .filter(cell => !ObjectExt.isEqual(cell, before.get(cell.id)))
      // The copy keeps `after`, so the caller gets its own objects.
      .map(cell => ObjectExt.cloneDeep(cell));
    const previousCells = [...before.values()].filter(
      cell => !ObjectExt.isEqual(cell, after.get(cell.id)),
    );
    return cells.length || previousCells.length ? { cells, previousCells } : null;
  }

  /**
   * Run `change` and make the same changes to the copy, so a later `commit` does
   * not report them. Uncommitted differences stay uncommitted.
   */
  applyUnrecorded(change: () => void): void {
    const before = this._snapshot();
    try {
      change();
    } finally {
      const after = this._snapshot();
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        this._follow(id, before.get(id), after.get(id));
      }
    }
  }

  private _follow(id: string, before: Cell | undefined, after: Cell | undefined): void {
    if (ObjectExt.isEqual(before, after)) return;
    if (!after) {
      this._cells.delete(id);
    } else if (!before) {
      this._cells.set(id, after);
    } else {
      const copy = this._cells.get(id);
      // Not in the copy: a local addition not yet committed.
      if (!copy) return;
      const next: Cell = { ...copy };
      for (const [key, value] of Object.entries(changedCellProperties(after, before))) {
        if (value === null) delete next[key];
        else next[key] = value;
      }
      this._cells.set(id, next);
    }
  }

  private _snapshot(): Map<string, Cell> {
    return new Map(
      this._graph
        .getCells()
        .map(cell => [cell.id, normalizeCell(captureCellForHistory(cell))] as const),
    );
  }
}
