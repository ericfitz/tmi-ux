import { Injectable } from '@angular/core';

import { LoggerService } from '../../../../core/services/logger.service';
import { UserPreferencesService } from '../../../../core/services/user-preferences.service';
import { ArchitectureIconService } from '../../infrastructure/services/architecture-icon.service';
import { DFD_STYLING } from '../../constants/styling-constants';
import {
  ArchIconData,
  DEFAULT_ARCH_ICON_PLACEMENT,
  ICON_ELIGIBLE_SHAPES,
  ICON_HIDEABLE_BORDER_SHAPES,
  ICON_HIDEABLE_BORDER_SELECTORS,
} from '../../types/arch-icon.types';
import {
  ICON_PLACEMENT_ATTRS,
  ICON_SIZE,
  DEFAULT_LABEL_ATTRS_BY_SHAPE,
  IconPlacement,
  getIconPlacementKey,
  getLabelAttrsForIconPlacement,
} from '../../types/icon-placement.types';
import { LayoutCell, LayoutGraph } from '../../types/layout-cell.types';
import { isCellLayoutLocked, LOCK_BADGE_ICON_HREF } from '../../utils/layout-lock.util';
import { DfdLayoutService, getLayoutChildren } from './dfd-layout.service';

/**
 * Architecture-icon application glue for the DFD page.
 *
 * This service owns the cell-mutation steps that apply (and revert)
 * architecture icons, lock badges, and border preferences to X6 cells. It
 * performs cell reads/writes (attr paths, resize, data) but never dispatches
 * operations or touches change detection.
 *
 * The component retains the `onIconSelected` / `onIconRemoved` /
 * `onIconPlacementChanged` handlers: they record the edit in history and call
 * `cdr.detectChanges()`, and they delegate the per-cell mutations here.
 */
@Injectable({ providedIn: 'root' })
export class DfdIconService {
  constructor(
    private userPreferences: UserPreferencesService,
    private architectureIcon: ArchitectureIconService,
    private dfdLayout: DfdLayoutService,
    private logger: LoggerService,
  ) {}

  /**
   * Apply an architecture icon and its locked label to a cell: writes the
   * icon href/size/ref attrs and the label ref/anchor attrs derived from the
   * icon's placement.
   *
   * @returns false when the reference names no icon, and nothing was written
   */
  applyIconToCell(cell: LayoutCell, arch: ArchIconData): boolean {
    const iconPath = this.architectureIcon.getIconPath(arch);
    if (!iconPath) return false;
    // Stored data may lack a placement, or name one that does not exist
    const stored = arch.placement as IconPlacement | undefined;
    const placement =
      stored && Object.hasOwn(ICON_PLACEMENT_ATTRS, getIconPlacementKey(stored))
        ? stored
        : DEFAULT_ARCH_ICON_PLACEMENT;
    const placementAttrs = ICON_PLACEMENT_ATTRS[getIconPlacementKey(placement)];

    cell.setAttrByPath('icon/href', iconPath);
    cell.setAttrByPath('icon/width', ICON_SIZE);
    cell.setAttrByPath('icon/height', ICON_SIZE);
    cell.setAttrByPath('icon/refX', placementAttrs.refX);
    cell.setAttrByPath('icon/refY', placementAttrs.refY);
    cell.setAttrByPath('icon/refX2', -ICON_SIZE / 2);
    cell.setAttrByPath('icon/refY2', -ICON_SIZE / 2);

    // Label is locked to the icon: horizontally centered on it, below with padding,
    // for every placement and every eligible shape (including security-boundary).
    const labelAttrs = getLabelAttrsForIconPlacement(placement);
    cell.setAttrByPath('text/refX', labelAttrs.refX);
    cell.setAttrByPath('text/refY', labelAttrs.refY);
    cell.setAttrByPath('text/refX2', labelAttrs.refX2);
    cell.setAttrByPath('text/refY2', labelAttrs.refY2);
    cell.setAttrByPath('text/textAnchor', labelAttrs.textAnchor);
    cell.setAttrByPath('text/textVerticalAnchor', labelAttrs.textVerticalAnchor);
    return true;
  }

  /**
   * Restore a cell's label attrs to the shape's default placement. Used when
   * an icon is removed and the label should return to centered.
   */
  restoreLabelDefaults(cell: LayoutCell): void {
    const defaults = DEFAULT_LABEL_ATTRS_BY_SHAPE[cell.shape];
    if (!defaults) return;
    cell.setAttrByPath('text/refX', defaults.refX);
    cell.setAttrByPath('text/refY', defaults.refY);
    cell.setAttrByPath('text/refX2', 0);
    cell.setAttrByPath('text/refY2', 0);
    cell.setAttrByPath('text/textAnchor', 'middle');
    cell.setAttrByPath('text/textVerticalAnchor', 'middle');
  }

  /**
   * Hide a cell's border when the user preference says icons should be shown
   * without borders and the shape supports border hiding.
   */
  applyBorderPreference(cell: LayoutCell): void {
    const prefs = this.userPreferences.getPreferences();
    if (
      !prefs.showShapeBordersWithIcons &&
      (ICON_HIDEABLE_BORDER_SHAPES as readonly string[]).includes(cell.shape)
    ) {
      const selectors = ICON_HIDEABLE_BORDER_SELECTORS[cell.shape] ?? ['body'];
      for (const sel of selectors) {
        cell.setAttrByPath(`${sel}/stroke`, 'transparent');
        cell.setAttrByPath(`${sel}/fill`, 'transparent');
      }
    }
  }

  /**
   * Restore a cell's border (stroke/fill) to its shape default. Used when an
   * icon is removed or the border preference flips back on.
   */
  restoreBorder(cell: LayoutCell): void {
    const shape = cell.shape;
    const nodeStyles = DFD_STYLING.NODES as Record<string, any>;
    const shapeKey = shape.toUpperCase().replace(/-/g, '_');
    const config = nodeStyles[shapeKey];
    if (!config) return;
    const stroke = config.STROKE ?? DFD_STYLING.DEFAULT_STROKE;
    const fill = config.FILL ?? DFD_STYLING.DEFAULT_FILL;
    const selectors = ICON_HIDEABLE_BORDER_SELECTORS[shape] ?? ['body'];
    for (const sel of selectors) {
      cell.setAttrByPath(`${sel}/stroke`, stroke);
      cell.setAttrByPath(`${sel}/fill`, fill);
    }
  }

  /**
   * Apply persisted icons, border preferences, auto-layout, and lock badges
   * to every node in a graph. Used on diagram load.
   */
  applyIconsOnLoad(graph: LayoutGraph): void {
    for (const node of graph.getNodes()) {
      // Stored data of one node must not stop the icons of the others
      try {
        const hasIcon = this.applyPersistedIcon(node);
        // Fit iconned cells. A container keeps the arrangement it was saved with:
        // fitting it again could reorder nodes that the user placed.
        if (getLayoutChildren(node).length > 0) {
          this.dfdLayout.placeContainerDecorations(node, graph);
          // Not a cell whose stored icon cannot be shown: it would shrink around nothing
        } else if (hasIcon || !node.getData<{ _arch?: ArchIconData }>()?._arch) {
          this.dfdLayout.applyAutoLayout(node, graph);
        }
        // Sync lock badge visibility from persisted _layoutLocked.
        this.applyLockBadge(node);
      } catch (error) {
        this.logger.error('Failed to apply the icon of a cell', { cellId: node.id, error });
      }
    }
  }

  /**
   * Apply the icon and border preference when the cell's data carries `_arch`.
   * Returns true when an icon was applied.
   */
  private applyPersistedIcon(cell: LayoutCell): boolean {
    const arch = cell.getData<{ _arch?: ArchIconData }>()?._arch;
    if (!arch || !this.applyIconToCell(cell, arch)) return false;
    this.applyBorderPreference(cell);
    return true;
  }

  /**
   * Whether the cell's recorded `_archAutoFit` allows re-running layout here.
   */
  private hasRecordedAutoFit(cell: LayoutCell): boolean {
    const fit = cell.getData<{ _archAutoFit?: { kind?: string } }>()?._archAutoFit;
    if (!fit) return false;
    if (fit.kind !== 'container') return true;
    return getLayoutChildren(cell).length > 0;
  }

  /**
   * Re-derive a single cell's data-driven decorations (icon, label placement,
   * border, auto-layout attrs, lock badge) after its data changed without a
   * local edit, e.g. a remote collaborator's add or update. Removing `_arch`
   * removes the icon. Unlike a fresh load, it never fits a cell the sender did
   * not fit, and never re-fits a container whose children have not arrived.
   *
   * Auto-layout runs only for cells whose data records an `_archAutoFit` (the
   * sender's fit), and for kind `container` only when the cell has layout
   * children locally, so a receiver never changes the recorded kind or fits a
   * cell the sender did not fit. It uses `position` ordering, which keeps the
   * children where the sender left them, and does not resize a cell whose size
   * already matches the recorded fit.
   */
  refreshCellDecorations(cell: LayoutCell, graph: LayoutGraph): void {
    if (!this.applyPersistedIcon(cell) && cell.getAttrByPath('icon/href')) {
      cell.setAttrByPath('icon/href', null);
      this.restoreLabelDefaults(cell);
      this.restoreBorder(cell);
    }
    if (this.hasRecordedAutoFit(cell)) {
      this.dfdLayout.applyAutoLayout(cell, graph, 'position');
    }
    this.applyLockBadge(cell);
  }

  /**
   * Re-apply the border preference to every iconned cell. Used when a global
   * preference flips: `showBorders` true restores borders, false hides them.
   */
  reapplyBorderPreferenceToAllIconnedCells(graph: LayoutGraph, showBorders: boolean): void {
    for (const node of graph.getNodes()) {
      const data = node.getData<{ _arch?: ArchIconData }>();
      if (!data?._arch || !this.architectureIcon.getIconPath(data._arch)) continue;
      if (showBorders) {
        this.restoreBorder(node);
      } else {
        this.applyBorderPreference(node);
      }
    }
  }

  /**
   * Reverse a prior auto-fit (icon-only or container). Only acts on cells
   * whose current size still matches the dimensions we recorded — if the
   * user has resized the cell since, leave size alone and just clear the
   * flag. Returns true if the cell carried an auto-fit flag to clear.
   */
  revertAutoFit(cell: LayoutCell): boolean {
    const data = cell.getData<Record<string, unknown>>() ?? {};
    const previousAutoFit = data['_archAutoFit'] as
      { kind: 'icon-only' | 'container'; width: number; height: number } | undefined;
    if (!previousAutoFit) return false;

    const { width, height } = cell.getSize();
    const stillAtAutoFitSize = width === previousAutoFit.width && height === previousAutoFit.height;

    if (stillAtAutoFitSize) {
      const shapeKey = cell.shape.toUpperCase().replace(/-/g, '_');
      const shapeConfig = (DFD_STYLING.NODES as Record<string, any>)[shapeKey];
      if (shapeConfig) {
        cell.resize(shapeConfig.DEFAULT_WIDTH as number, shapeConfig.DEFAULT_HEIGHT as number);
      }
      // Restore icon and label to user-chosen placement.
      const arch = data['_arch'] as ArchIconData | undefined;
      if (arch) {
        this.applyIconToCell(cell, arch);
      }
    }

    const next = { ...cell.getData<Record<string, unknown>>() };
    delete next['_archAutoFit'];
    cell.setData(next, { silent: true, overwrite: true });
    return true;
  }

  /**
   * Revert auto-fit on every cell that has an `_archAutoFit` tag.
   * Used when a global preference flips the auto-layout system off.
   */
  revertAutoFitOnAllAutoFitCells(graph: LayoutGraph): void {
    for (const node of graph.getNodes()) {
      if (isCellLayoutLocked(node)) continue;
      const data = node.getData<{ _archAutoFit?: unknown }>();
      if (data?._archAutoFit) this.revertAutoFit(node);
    }
  }

  /**
   * Sync the lock-badge markup on a cell to its `_layoutLocked` data flag.
   *
   * - When locked: sets the badge's `href` and shows it (display: 'block').
   * - When unlocked: hides the badge (display: 'none').
   *
   * Early-returns on non-lock-eligible shapes so we don't write `lockBadge`
   * attrs to cells whose markup doesn't have that selector — those writes
   * would still land in the cell's attrs data and bloat patch payloads.
   */
  applyLockBadge(cell: LayoutCell): void {
    if (!(ICON_ELIGIBLE_SHAPES as readonly string[]).includes(cell.shape)) return;
    const locked = isCellLayoutLocked(cell);
    if (locked) {
      cell.setAttrByPath('lockBadge/href', LOCK_BADGE_ICON_HREF);
      cell.setAttrByPath('lockBadge/display', 'block');
    } else {
      cell.setAttrByPath('lockBadge/display', 'none');
    }
  }
}
