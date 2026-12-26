import '@angular/compiler';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DfdIconService } from './dfd-icon.service';
import { DfdLayoutService as RealDfdLayoutService } from './dfd-layout.service';
import { DfdLayoutService } from './dfd-layout.service';
import { UserPreferencesService } from '../../../../core/services/user-preferences.service';
import { ArchitectureIconService } from '../../infrastructure/services/architecture-icon.service';
import { LoggerService } from '../../../../core/services/logger.service';
import { LayoutCell, LayoutGraph } from '../../types/layout-cell.types';
import { partialMock } from '@testing/partial-mock';

/**
 * Mutable in-memory fake satisfying the `LayoutCell` structural surface.
 *
 * `getData`/`setData` back a `__data` field, `getSize`/`resize` back a
 * `__size` field, `getPosition`/`setPosition` back a `__pos` field, and
 * `getAttrs`/`setAttrByPath` back a nested `__attrs` map.
 */
interface FakeCellOptions {
  id?: string;
  shape?: string;
  data?: Record<string, unknown>;
  size?: { width: number; height: number };
  position?: { x: number; y: number };
  children?: LayoutCell[] | null;
  parent?: LayoutCell | null;
  attrs?: Record<string, unknown>;
  ports?: unknown[];
  isNode?: boolean;
  isEdge?: boolean;
  visible?: boolean;
  zIndex?: number;
}

interface FakeCell extends LayoutCell {
  getProp(key: string): unknown;
  __data: Record<string, unknown>;
  __size: { width: number; height: number };
  __pos: { x: number; y: number };
  __attrs: Record<string, unknown>;
}

function setByPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('/');
  let node = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (typeof node[key] !== 'object' || node[key] === null) {
      node[key] = {};
    }
    node = node[key] as Record<string, unknown>;
  }
  node[parts[parts.length - 1]] = value;
}

function getByPath(target: Record<string, unknown>, path: string): unknown {
  const parts = path.split('/');
  let node: unknown = target;
  for (const key of parts) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

function fakeCell(overrides: FakeCellOptions = {}): FakeCell {
  const cell: FakeCell = {
    id: overrides.id ?? 'cell-1',
    shape: overrides.shape ?? 'process',
    __data: overrides.data ?? {},
    __size: overrides.size ?? { width: 120, height: 80 },
    __pos: overrides.position ?? { x: 0, y: 0 },
    __attrs: overrides.attrs ?? {},
    getData: function <T = Record<string, unknown>>(): T {
      return cell.__data as T;
    },
    setData: function (
      data: Record<string, unknown>,
      _options?: { silent?: boolean; overwrite?: boolean },
    ): void {
      cell.__data = data;
    },
    getSize: function () {
      return cell.__size;
    },
    resize: function (width: number, height: number): void {
      cell.__size = { width, height };
    },
    getPosition: function () {
      return cell.__pos;
    },
    setPosition: function (x: number, y: number): void {
      cell.__pos = { x, y };
    },
    getChildren: function () {
      return overrides.children ?? null;
    },
    getParent: function () {
      return overrides.parent ?? null;
    },
    getAttrs: function () {
      return cell.__attrs;
    },
    getAttrByPath: function (path: string) {
      return getByPath(cell.__attrs, path);
    },
    setAttrByPath: function (path: string, value: unknown): void {
      setByPath(cell.__attrs, path, value);
    },
    getZIndex: function () {
      return overrides.zIndex ?? 0;
    },
    isVisible: function () {
      return overrides.visible ?? true;
    },
    isNode: function () {
      return overrides.isNode ?? true;
    },
    isEdge: function () {
      return overrides.isEdge ?? false;
    },
    getPorts: function () {
      return overrides.ports ?? [];
    },
    getProp: function (key: string) {
      return key === 'ports' ? overrides.ports : undefined;
    },
  };
  return cell;
}

function fakeGraph(nodes: LayoutCell[] = []): LayoutGraph {
  const byId = new Map<string, LayoutCell>();
  for (const n of nodes) byId.set(n.id, n);
  return {
    getNodes: () => nodes,
    getEdges: () => [],
    getCellById: (id: string) => byId.get(id) ?? null,
  };
}

describe('DfdIconService', () => {
  let service: DfdIconService;
  let userPrefs: { getPreferences: ReturnType<typeof vi.fn> };
  let architectureIcon: { getIconPath: ReturnType<typeof vi.fn> };
  let dfdLayout: { applyAutoLayout: ReturnType<typeof vi.fn> };

  function setPrefs(overrides: Record<string, unknown> = {}): void {
    userPrefs.getPreferences.mockReturnValue({
      autoLayoutEnabled: true,
      showShapeBordersWithIcons: false,
      autoLayoutOrientation: 'automatic',
      ...overrides,
    });
  }

  beforeEach(() => {
    userPrefs = { getPreferences: vi.fn() };
    setPrefs();
    architectureIcon = { getIconPath: vi.fn().mockReturnValue('/icons/x.svg') };
    dfdLayout = { applyAutoLayout: vi.fn().mockReturnValue(false) };
    // Partial collaborators: only the methods the service calls are stubbed
    service = new DfdIconService(
      partialMock<UserPreferencesService>(userPrefs),
      partialMock<ArchitectureIconService>(architectureIcon),
      partialMock<DfdLayoutService>(dfdLayout),
      partialMock<LoggerService>({ error: vi.fn() }),
    );
  });

  it('loads the icons of the nodes after one with bad icon data', () => {
    const arch = { provider: 'aws', type: 'services', subcategory: 'compute', icon: 'ec2' };
    const broken = fakeCell({ id: 'broken', data: { _arch: arch } });
    broken.setAttrByPath = () => {
      throw new Error('bad cell');
    };
    const unplaced = fakeCell({ id: 'unplaced', data: { _arch: arch } });

    service.applyIconsOnLoad(fakeGraph([broken, unplaced]));

    expect(getByPath(unplaced.__attrs, 'icon/refX')).toBe('50%');
  });

  describe('applyIconToCell', () => {
    it('writes the full icon and label attr block from the resolved path', () => {
      architectureIcon.getIconPath.mockReturnValue('/icons/server.svg');
      const cell = fakeCell({ shape: 'process' });
      service.applyIconToCell(cell, {
        provider: 'aws',
        type: 'services',
        subcategory: 'compute',
        icon: 'server',
        placement: { horizontal: 'left', vertical: 'top' },
      });
      expect(architectureIcon.getIconPath).toHaveBeenCalled();
      // Icon block: top-left placement maps to refX/refY '15%', size 32,
      // refX2/refY2 = -ICON_SIZE / 2 = -16.
      expect(getByPath(cell.__attrs, 'icon/href')).toBe('/icons/server.svg');
      expect(getByPath(cell.__attrs, 'icon/width')).toBe(32);
      expect(getByPath(cell.__attrs, 'icon/height')).toBe(32);
      expect(getByPath(cell.__attrs, 'icon/refX')).toBe('15%');
      expect(getByPath(cell.__attrs, 'icon/refY')).toBe('15%');
      expect(getByPath(cell.__attrs, 'icon/refX2')).toBe(-16);
      expect(getByPath(cell.__attrs, 'icon/refY2')).toBe(-16);
      // Label block: locked to the icon — refX/refY '15%', refX2 = 0,
      // refY2 = ICON_SIZE / 2 + LABEL_ICON_PADDING = 16 + 6 = 22.
      expect(getByPath(cell.__attrs, 'text/refX')).toBe('15%');
      expect(getByPath(cell.__attrs, 'text/refY')).toBe('15%');
      expect(getByPath(cell.__attrs, 'text/refX2')).toBe(0);
      expect(getByPath(cell.__attrs, 'text/refY2')).toBe(22);
      expect(getByPath(cell.__attrs, 'text/textAnchor')).toBe('middle');
      expect(getByPath(cell.__attrs, 'text/textVerticalAnchor')).toBe('top');
    });
  });

  describe('restoreBorder', () => {
    it('writes stroke and fill back onto the body selector for a known shape', () => {
      const cell = fakeCell({ shape: 'process' });
      service.restoreBorder(cell);
      expect(getByPath(cell.__attrs, 'body/stroke')).toBeDefined();
      expect(getByPath(cell.__attrs, 'body/fill')).toBeDefined();
    });

    it('no-ops for an unknown shape', () => {
      const cell = fakeCell({ shape: 'not-a-real-shape' });
      service.restoreBorder(cell);
      expect(cell.__attrs).toEqual({});
    });
  });

  describe('applyBorderPreference', () => {
    it('hides the border when borders are off and the shape is icon-hideable', () => {
      setPrefs({ showShapeBordersWithIcons: false });
      const cell = fakeCell({ shape: 'process' });
      service.applyBorderPreference(cell);
      expect(getByPath(cell.__attrs, 'body/stroke')).toBe('transparent');
      expect(getByPath(cell.__attrs, 'body/fill')).toBe('transparent');
    });

    it('leaves the border untouched when borders are on', () => {
      setPrefs({ showShapeBordersWithIcons: true });
      const cell = fakeCell({ shape: 'process' });
      service.applyBorderPreference(cell);
      expect(cell.__attrs).toEqual({});
    });
  });

  describe('applyLockBadge', () => {
    it('shows the lock badge for a locked, lock-eligible cell', () => {
      const cell = fakeCell({ shape: 'process', data: { _layoutLocked: true } });
      service.applyLockBadge(cell);
      expect(getByPath(cell.__attrs, 'lockBadge/display')).toBe('block');
      expect(getByPath(cell.__attrs, 'lockBadge/href')).toBeDefined();
    });

    it('hides the lock badge for an unlocked cell', () => {
      const cell = fakeCell({ shape: 'process', data: {} });
      service.applyLockBadge(cell);
      expect(getByPath(cell.__attrs, 'lockBadge/display')).toBe('none');
    });

    it('no-ops for a non-lock-eligible shape', () => {
      const cell = fakeCell({ shape: 'text-box', data: { _layoutLocked: true } });
      service.applyLockBadge(cell);
      expect(cell.__attrs).toEqual({});
    });
  });

  describe('revertAutoFit', () => {
    it('returns false when the cell has no recorded auto-fit', () => {
      const cell = fakeCell({ shape: 'process', data: {} });
      expect(service.revertAutoFit(cell)).toBe(false);
    });

    it('resizes back to the shape default and re-applies the icon when still at auto-fit size', () => {
      const cell = fakeCell({
        shape: 'process',
        size: { width: 32, height: 50 },
        data: {
          _archAutoFit: { kind: 'icon-only', width: 32, height: 50 },
          _arch: { placement: { horizontal: 'left', vertical: 'top' } },
        },
      });
      const result = service.revertAutoFit(cell);
      expect(result).toBe(true);
      // icon re-applied via applyIconToCell
      expect(architectureIcon.getIconPath).toHaveBeenCalled();
      // _archAutoFit flag cleared
      expect(cell.__data['_archAutoFit']).toBeUndefined();
    });

    it('clears the flag without resizing when the user has manually resized the cell', () => {
      const cell = fakeCell({
        shape: 'process',
        size: { width: 200, height: 200 },
        data: { _archAutoFit: { kind: 'icon-only', width: 32, height: 50 } },
      });
      const result = service.revertAutoFit(cell);
      expect(result).toBe(true);
      expect(cell.__size).toEqual({ width: 200, height: 200 });
      expect(architectureIcon.getIconPath).not.toHaveBeenCalled();
      expect(cell.__data['_archAutoFit']).toBeUndefined();
    });
  });

  describe('revertAutoFitOnAllAutoFitCells', () => {
    it('reverts only the nodes carrying an _archAutoFit flag', () => {
      const tagged = fakeCell({
        id: 'a',
        shape: 'process',
        size: { width: 200, height: 200 },
        data: { _archAutoFit: { kind: 'icon-only', width: 32, height: 50 } },
      });
      const plain = fakeCell({ id: 'b', shape: 'process', data: {} });
      service.revertAutoFitOnAllAutoFitCells(fakeGraph([tagged, plain]));
      expect(tagged.__data['_archAutoFit']).toBeUndefined();
      expect(plain.__data).toEqual({});
    });

    it('skips a layout-locked node even when it carries an _archAutoFit flag', () => {
      const locked = fakeCell({
        id: 'a',
        shape: 'process',
        size: { width: 200, height: 200 },
        data: {
          _archAutoFit: { kind: 'icon-only', width: 32, height: 50 },
          _layoutLocked: true,
        },
      });
      service.revertAutoFitOnAllAutoFitCells(fakeGraph([locked]));
      // The lock guard short-circuits before revertAutoFit, so the flag stays.
      expect(locked.__data['_archAutoFit']).toEqual({
        kind: 'icon-only',
        width: 32,
        height: 50,
      });
    });
  });

  describe('refreshCellDecorations', () => {
    const arch = {
      provider: 'aws',
      type: 'services',
      subcategory: 'compute',
      icon: 'server',
      placement: { horizontal: 'left', vertical: 'top' },
    };

    it('applies the icon, border preference and lock badge from cell data', () => {
      architectureIcon.getIconPath.mockReturnValue('/icons/server.svg');
      const cell = fakeCell({
        shape: 'process',
        data: { _arch: arch, _layoutLocked: true },
      });
      service.refreshCellDecorations(cell, fakeGraph([cell]));
      expect(getByPath(cell.__attrs, 'icon/href')).toBe('/icons/server.svg');
      expect(getByPath(cell.__attrs, 'body/stroke')).toBe('transparent');
      expect(getByPath(cell.__attrs, 'lockBadge/display')).toBe('block');
    });

    it('removes the icon and restores label and border when _arch is gone', () => {
      architectureIcon.getIconPath.mockReturnValue('/icons/server.svg');
      const cell = fakeCell({ shape: 'process', data: { _arch: arch } });
      service.refreshCellDecorations(cell, fakeGraph([cell]));
      cell.setData({}, { overwrite: true });
      service.refreshCellDecorations(cell, fakeGraph([cell]));
      expect(getByPath(cell.__attrs, 'icon/href')).toBeNull();
      expect(getByPath(cell.__attrs, 'body/stroke')).not.toBe('transparent');
      expect(getByPath(cell.__attrs, 'text/textAnchor')).toBe('middle');
      expect(getByPath(cell.__attrs, 'lockBadge/display')).toBe('none');
    });

    it('does not write icon attrs to a cell that never had an icon', () => {
      const cell = fakeCell({ shape: 'process', data: {} });
      service.refreshCellDecorations(cell, fakeGraph([cell]));
      expect(getByPath(cell.__attrs, 'icon')).toBeUndefined();
      expect(getByPath(cell.__attrs, 'body')).toBeUndefined();
    });

    it('hides the lock badge when the lock flag is removed', () => {
      const cell = fakeCell({ shape: 'process', data: { _layoutLocked: true } });
      service.refreshCellDecorations(cell, fakeGraph([cell]));
      cell.setData({}, { overwrite: true });
      service.refreshCellDecorations(cell, fakeGraph([cell]));
      expect(getByPath(cell.__attrs, 'lockBadge/display')).toBe('none');
    });
  });

  describe('refreshCellDecorations matches the load path', () => {
    const arch = {
      provider: 'aws',
      type: 'services',
      subcategory: 'compute',
      icon: 'server',
      placement: { horizontal: 'left', vertical: 'top' },
    };

    function realService(): DfdIconService {
      return new DfdIconService(
        partialMock<UserPreferencesService>(userPrefs),
        partialMock<ArchitectureIconService>(architectureIcon),
        new RealDfdLayoutService(partialMock<UserPreferencesService>(userPrefs)),
        partialMock<LoggerService>({ error: vi.fn() }),
      );
    }

    it.each([
      ['icon-only fit (borders hidden)', false],
      ['borders shown', true],
    ])('ends in the load-path state for an _archAutoFit cell: %s', (_name, showBorders) => {
      setPrefs({ showShapeBordersWithIcons: showBorders });
      const real = realService();
      const loaded = fakeCell({
        id: 'a',
        shape: 'process',
        data: { _arch: arch },
        size: { width: 140, height: 60 },
      });
      real.applyIconsOnLoad(fakeGraph([loaded]));
      expect(Boolean(loaded.__data['_archAutoFit'])).toBe(!showBorders);

      // A receiver cell holding the sender's post-fit data and size, plus the
      // sanitized wire attrs (body/text only), then a pure-move style refresh.
      const received = fakeCell({
        id: 'b',
        shape: 'process',
        data: JSON.parse(JSON.stringify(loaded.__data)),
        size: { ...loaded.__size },
      });
      received.setAttrByPath('text/text', 'label');
      loaded.setAttrByPath('text/text', 'label');
      real.refreshCellDecorations(received, fakeGraph([received]));
      real.refreshCellDecorations(received, fakeGraph([received]));

      expect(received.__attrs).toEqual(loaded.__attrs);
      expect(received.__size).toEqual(loaded.__size);
    });

    it('runs auto-layout for a cell that carries _archAutoFit', () => {
      const cell = fakeCell({
        shape: 'process',
        data: { _arch: arch, _archAutoFit: { kind: 'icon-only', width: 32, height: 50 } },
      });
      const graph = fakeGraph([cell]);
      service.refreshCellDecorations(cell, graph);
      expect(dfdLayout.applyAutoLayout).toHaveBeenCalledWith(cell, graph, 'position');
    });

    it('does not run auto-layout for a cell without _archAutoFit', () => {
      const cell = fakeCell({ shape: 'process', data: { _arch: arch } });
      service.refreshCellDecorations(cell, fakeGraph([cell]));
      expect(dfdLayout.applyAutoLayout).not.toHaveBeenCalled();
    });

    it('keeps size and kind of a childless container at its recorded fit size', () => {
      setPrefs({ showShapeBordersWithIcons: false });
      const fit = { kind: 'container', width: 300, height: 200 };
      const cell = fakeCell({
        shape: 'process',
        data: { _arch: arch, _archAutoFit: fit },
        size: { width: 300, height: 200 },
      });
      realService().refreshCellDecorations(cell, fakeGraph([cell]));
      expect(cell.__size).toEqual({ width: 300, height: 200 });
      expect((cell.__data['_archAutoFit'] as { kind: string }).kind).toBe('container');
    });

    it('leaves a default-size cell with no _archAutoFit unchanged', () => {
      setPrefs({ showShapeBordersWithIcons: false });
      const cell = fakeCell({
        shape: 'process',
        data: { _arch: arch },
        size: { width: 140, height: 60 },
      });
      realService().refreshCellDecorations(cell, fakeGraph([cell]));
      expect(cell.__size).toEqual({ width: 140, height: 60 });
      expect(cell.__data['_archAutoFit']).toBeUndefined();
    });

    it('ends a real container with children in the state of the sender', () => {
      const layout = new RealDfdLayoutService(partialMock<UserPreferencesService>(userPrefs));
      const real = realService();
      const build = (id: string): { container: FakeCell; graph: LayoutGraph; kids: FakeCell[] } => {
        const kids = [
          fakeCell({ id: `${id}-k1`, shape: 'process', position: { x: 5, y: 5 } }),
          fakeCell({ id: `${id}-k2`, shape: 'process', position: { x: 9, y: 9 } }),
        ];
        const container = fakeCell({
          id,
          shape: 'security-boundary',
          data: { _arch: arch },
          size: { width: 200, height: 150 },
          children: kids,
        });
        return { container, kids, graph: fakeGraph([container, ...kids]) };
      };
      const loaded = build('a');
      real.applyIconsOnLoad(loaded.graph);
      layout.applyAutoLayout(loaded.container, loaded.graph);
      const fit = loaded.container.__data['_archAutoFit'] as { kind: string };
      expect(fit.kind).toBe('container');

      const received = build('b');
      received.container.setData(JSON.parse(JSON.stringify(loaded.container.__data)));
      received.container.resize(loaded.container.__size.width, loaded.container.__size.height);
      real.refreshCellDecorations(received.container, received.graph);

      expect(received.container.__attrs).toEqual(loaded.container.__attrs);
      expect(received.container.__size).toEqual(loaded.container.__size);
      expect((received.container.__data['_archAutoFit'] as { kind: string }).kind).toBe(
        'container',
      );
    });
  });

  describe('applyIconsOnLoad', () => {
    it.each([
      ['hand-placed', {}],
      ['fitted', { _archAutoFit: { kind: 'container', width: 200, height: 150 } }],
    ])('keeps the saved arrangement of a %s container', (_name, data) => {
      setPrefs({ autoLayoutEnabled: true });
      const first = fakeCell({ id: 'first', position: { x: 90, y: 5 } });
      const second = fakeCell({ id: 'second', position: { x: 5, y: 5 } });
      const size = { width: 200, height: 150 };
      const children = [first, second];
      const box = fakeCell({ id: 'box', shape: 'security-boundary', data, size, children });

      new DfdIconService(
        partialMock<UserPreferencesService>(userPrefs),
        partialMock<ArchitectureIconService>(architectureIcon),
        new RealDfdLayoutService(partialMock<UserPreferencesService>(userPrefs)),
        partialMock<LoggerService>({ error: vi.fn() }),
      ).applyIconsOnLoad(fakeGraph([box, first, second]));

      expect(first.__pos).toEqual({ x: 90, y: 5 });
      expect(second.__pos).toEqual({ x: 5, y: 5 });
      expect(box.__size).toEqual(size);
    });

    it.each([
      ['at its fitted size', 0, 'horizontal', true],
      ['no longer at its fitted size', 1, 'horizontal', false],
      ['fitted in another orientation', 0, 'vertical', false],
    ] as const)('places the icon of a container %s', (_name, grown, orientation, placed) => {
      setPrefs({ autoLayoutEnabled: true, autoLayoutOrientation: 'horizontal' });
      const preferences = partialMock<UserPreferencesService>(userPrefs);
      const layout = new RealDfdLayoutService(preferences);
      const arch = { placement: { horizontal: 'left', vertical: 'top' } };
      const build = (): { box: FakeCell; child: FakeCell; graph: ReturnType<typeof fakeGraph> } => {
        const child = fakeCell({ id: 'child', size: { width: 80, height: 40 } });
        const box = fakeCell({
          id: 'box',
          shape: 'security-boundary',
          data: { _arch: arch },
          size: { width: 200, height: 150 },
          children: [child],
        });
        return { box, child, graph: fakeGraph([box, child]) };
      };
      const fitted = build();
      layout.applyAutoLayout(fitted.box, fitted.graph);

      setPrefs({ autoLayoutEnabled: true, autoLayoutOrientation: orientation });
      const loaded = build();
      loaded.box.setData(JSON.parse(JSON.stringify(fitted.box.__data)));
      loaded.box.resize(fitted.box.__size.width + grown, fitted.box.__size.height);
      loaded.child.setPosition(fitted.child.__pos.x, fitted.child.__pos.y);

      new DfdIconService(
        preferences,
        partialMock<ArchitectureIconService>(architectureIcon),
        layout,
        partialMock<LoggerService>({ error: vi.fn() }),
      ).applyIconsOnLoad(loaded.graph);

      const iconTop = (cell: FakeCell): unknown =>
        (cell.__attrs['icon'] as Record<string, unknown>)['refY'];
      expect(iconTop(loaded.box) === iconTop(fitted.box)).toBe(placed);
      if (placed) expect(loaded.box.__attrs).toMatchObject(fitted.box.__attrs);
      expect(loaded.box.__size.width).toBe(fitted.box.__size.width + grown);
      expect(loaded.child.__pos).toEqual(fitted.child.__pos);
    });

    it('applies icons, runs auto-layout, and syncs lock badges across every node', () => {
      const iconned = fakeCell({
        id: 'a',
        shape: 'process',
        data: { _arch: { placement: { horizontal: 'left', vertical: 'top' } } },
      });
      const plain = fakeCell({ id: 'b', shape: 'process', data: {} });
      const locked = fakeCell({
        id: 'c',
        shape: 'process',
        data: { _layoutLocked: true },
      });
      const graph = fakeGraph([iconned, plain, locked]);
      service.applyIconsOnLoad(graph);
      expect(architectureIcon.getIconPath).toHaveBeenCalledTimes(1);
      expect(dfdLayout.applyAutoLayout).toHaveBeenCalledTimes(3);
      expect(dfdLayout.applyAutoLayout).toHaveBeenCalledWith(iconned, graph);
      // applyLockBadge runs for every node: shown on the locked node, hidden
      // on the unlocked ones.
      expect(getByPath(locked.__attrs, 'lockBadge/display')).toBe('block');
      expect(getByPath(plain.__attrs, 'lockBadge/display')).toBe('none');
    });
  });

  describe('reapplyBorderPreferenceToAllIconnedCells', () => {
    it('restores borders on iconned cells when showBorders is true', () => {
      const iconned = fakeCell({
        id: 'a',
        shape: 'process',
        data: { _arch: { placement: { horizontal: 'left', vertical: 'top' } } },
      });
      service.reapplyBorderPreferenceToAllIconnedCells(fakeGraph([iconned]), true);
      expect(getByPath(iconned.__attrs, 'body/stroke')).toBeDefined();
    });

    it('hides borders on iconned cells when showBorders is false', () => {
      setPrefs({ showShapeBordersWithIcons: false });
      const iconned = fakeCell({
        id: 'a',
        shape: 'process',
        data: { _arch: { placement: { horizontal: 'left', vertical: 'top' } } },
      });
      service.reapplyBorderPreferenceToAllIconnedCells(fakeGraph([iconned]), false);
      expect(getByPath(iconned.__attrs, 'body/stroke')).toBe('transparent');
    });

    it('skips non-iconned cells', () => {
      const plain = fakeCell({ id: 'b', shape: 'process', data: {} });
      service.reapplyBorderPreferenceToAllIconnedCells(fakeGraph([plain]), true);
      expect(plain.__attrs).toEqual({});
    });
  });

  describe('restoreLabelDefaults', () => {
    it('restores label attrs for a shape with known defaults', () => {
      const cell = fakeCell({ shape: 'process' });
      service.restoreLabelDefaults(cell);
      // process defaults: refX/refY '50%'. refX2/refY2 are reset to 0 — those
      // zeros clear any icon-driven placement offset.
      expect(getByPath(cell.__attrs, 'text/refX')).toBe('50%');
      expect(getByPath(cell.__attrs, 'text/refY')).toBe('50%');
      expect(getByPath(cell.__attrs, 'text/refX2')).toBe(0);
      expect(getByPath(cell.__attrs, 'text/refY2')).toBe(0);
      expect(getByPath(cell.__attrs, 'text/textAnchor')).toBe('middle');
      expect(getByPath(cell.__attrs, 'text/textVerticalAnchor')).toBe('middle');
    });

    it('no-ops for a shape without label defaults', () => {
      const cell = fakeCell({ shape: 'not-a-real-shape' });
      service.restoreLabelDefaults(cell);
      expect(cell.__attrs).toEqual({});
    });
  });
});
