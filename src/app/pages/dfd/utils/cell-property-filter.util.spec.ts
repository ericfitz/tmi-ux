/**
 * Tests for Cell Property Filter Utility
 */

import { describe, it, expect, vi } from 'vitest';
import {
  JSONPathMatcher,
  extractPropertyPaths,
  shouldTriggerHistoryOrPersistence,
  sanitizeCell,
  sanitizeCells,
  isPropertyExcludedFromTriggers,
  isPropertySanitized,
  sanitizeCellForApi,
  sanitizeCellsForApi,
  isEdgeShape,
  CANONICAL_EDGE_SHAPE,
  normalizeEdgeShape,
  normalizeCellShapes,
  EXCLUDE_FROM_HISTORY_TRIGGERS,
  SANITIZE_FROM_CELLS,
} from './cell-property-filter.util';
import { Cell } from '../../../core/types/websocket-message.types';

/**
 * `Cell.attrs`/`ports`/`data` are intentionally typed loosely in the real `Cell`
 * interface (`attrs?: Record<string, unknown>`, everything else falls under its
 * `[key: string]: unknown` index signature — see that interface's doc comment,
 * "No convenience properties"). These tests assert on nested attrs/ports/data
 * shapes structurally, including sanitize-only probe keys the production type
 * doesn't model (e.g. `filter`, `customProp`), so this local type narrows just
 * enough for those assertions to read as typed values without loosening the
 * real `Cell` type.
 */
interface AttrsGroup {
  filter?: unknown;
  fill?: unknown;
  stroke?: unknown;
  text?: unknown;
  strokeWidth?: unknown;
  strokeDasharray?: unknown;
  fontSize?: unknown;
  refX?: unknown;
  refY?: unknown;
  refDx?: unknown;
  refDy?: unknown;
  textAnchor?: unknown;
  textVerticalAnchor?: unknown;
  targetMarker?: unknown;
  sourceMarker?: unknown;
  // Ref-sizing and shape attrs the API sanitizer preserves verbatim.
  refX2?: unknown;
  refY2?: unknown;
  rx?: unknown;
  ry?: unknown;
  lateral?: unknown;
  refWidth?: unknown;
  refHeight?: unknown;
  fillOpacity?: unknown;
  // Asserted to be dropped, so it has to be nameable.
  customProp?: unknown;
}
interface TestCell extends Cell {
  attrs?: Record<string, AttrsGroup>;
  ports?: {
    groups?: Record<string, { attrs?: { text?: { style?: { visibility?: string } } } }>;
    items?: Array<{
      attrs?: {
        circle?: { r?: number; style?: { visibility?: string } };
        text?: { text?: string; style?: { visibility?: string } };
      };
    }>;
  };
  data?: { customProp?: unknown };
}

describe('Cell Property Filter Utility', () => {
  describe('JSONPathMatcher', () => {
    describe('matches()', () => {
      it('should match simple property paths', () => {
        expect(JSONPathMatcher.matches('attrs.body.filter', '$.attrs.body.filter')).toBe(true);
        expect(JSONPathMatcher.matches('attrs.text.filter', '$.attrs.text.filter')).toBe(true);
        expect(JSONPathMatcher.matches('zIndex', '$.zIndex')).toBe(true);
      });

      it('should not match different property paths', () => {
        expect(JSONPathMatcher.matches('attrs.body.fill', '$.attrs.body.filter')).toBe(false);
        expect(JSONPathMatcher.matches('attrs.line.stroke', '$.attrs.body.filter')).toBe(false);
      });

      it('should match array wildcard patterns', () => {
        expect(
          JSONPathMatcher.matches(
            'ports.items[0].attrs.circle.style.visibility',
            '$.ports.items[*].attrs.circle.style.visibility',
          ),
        ).toBe(true);
        expect(
          JSONPathMatcher.matches(
            'ports.items[5].attrs.circle.style.visibility',
            '$.ports.items[*].attrs.circle.style.visibility',
          ),
        ).toBe(true);
        expect(JSONPathMatcher.matches('tools[0].name', '$.tools[*]')).toBe(true);
      });

      it('should match object wildcard patterns', () => {
        expect(
          JSONPathMatcher.matches(
            'ports.groups.top.attrs.circle.style.visibility',
            '$.ports.groups.*.attrs.circle.style.visibility',
          ),
        ).toBe(true);
        expect(
          JSONPathMatcher.matches(
            'ports.groups.bottom.attrs.circle.style.visibility',
            '$.ports.groups.*.attrs.circle.style.visibility',
          ),
        ).toBe(true);
      });

      it('should handle paths without leading $. prefix', () => {
        expect(JSONPathMatcher.matches('zIndex', 'zIndex')).toBe(true);
        expect(JSONPathMatcher.matches('attrs.body.filter', 'attrs.body.filter')).toBe(true);
      });
    });

    describe('matchesAny()', () => {
      it('should return true if any pattern matches', () => {
        const patterns = ['$.attrs.body.filter', '$.attrs.text.filter', '$.zIndex'];
        expect(JSONPathMatcher.matchesAny('attrs.body.filter', patterns)).toBe(true);
        expect(JSONPathMatcher.matchesAny('zIndex', patterns)).toBe(true);
      });

      it('should return false if no patterns match', () => {
        const patterns = ['$.attrs.body.filter', '$.attrs.text.filter'];
        expect(JSONPathMatcher.matchesAny('attrs.body.stroke', patterns)).toBe(false);
        expect(JSONPathMatcher.matchesAny('position.x', patterns)).toBe(false);
      });
    });
  });

  describe('extractPropertyPaths()', () => {
    it('should extract simple property paths', () => {
      const obj = {
        id: 'node1',
        zIndex: 10,
      };
      const paths = extractPropertyPaths(obj);
      expect(paths.has('id')).toBe(true);
      expect(paths.has('zIndex')).toBe(true);
    });

    it('should extract nested property paths (all paths)', () => {
      const obj = {
        attrs: {
          body: {
            filter: 'blur(5px)',
            fill: '#fff',
          },
        },
      };
      const paths = extractPropertyPaths(obj, '', false); // All paths including intermediates
      expect(paths.has('attrs')).toBe(true);
      expect(paths.has('attrs.body')).toBe(true);
      expect(paths.has('attrs.body.filter')).toBe(true);
      expect(paths.has('attrs.body.fill')).toBe(true);
    });

    it('should extract only leaf paths when requested', () => {
      const obj = {
        attrs: {
          body: {
            filter: 'blur(5px)',
            fill: '#fff',
          },
        },
      };
      const paths = extractPropertyPaths(obj, '', true); // Only leaf paths
      expect(paths.has('attrs')).toBe(false);
      expect(paths.has('attrs.body')).toBe(false);
      expect(paths.has('attrs.body.filter')).toBe(true); // Leaf
      expect(paths.has('attrs.body.fill')).toBe(true); // Leaf
    });

    it('should extract array paths with indices (all paths)', () => {
      const obj = {
        tools: [{ name: 'button-remove' }, { name: 'boundary' }],
      };
      const paths = extractPropertyPaths(obj, '', false);
      expect(paths.has('tools')).toBe(true);
      expect(paths.has('tools[0]')).toBe(false); // Not added for objects in arrays
      expect(paths.has('tools[0].name')).toBe(true);
      expect(paths.has('tools[1]')).toBe(false); // Not added for objects in arrays
      expect(paths.has('tools[1].name')).toBe(true);
    });

    it('should extract complex nested paths', () => {
      const obj = {
        ports: {
          items: [
            {
              attrs: {
                circle: {
                  style: {
                    visibility: 'visible',
                  },
                },
              },
            },
          ],
        },
      };
      const paths = extractPropertyPaths(obj);
      expect(paths.has('ports.items[0].attrs.circle.style.visibility')).toBe(true);
    });
  });

  describe('shouldTriggerHistoryOrPersistence()', () => {
    it('should return false if only excluded properties changed', () => {
      const previousCell: Cell = {
        id: 'node1',
        shape: 'rect',
        attrs: {
          body: {
            filter: 'none',
            fill: '#fff',
          },
        },
      };

      const currentCell: Cell = {
        id: 'node1',
        shape: 'rect',
        attrs: {
          body: {
            filter: 'blur(5px)', // Only filter changed (excluded)
            fill: '#fff',
          },
        },
      };

      expect(shouldTriggerHistoryOrPersistence(previousCell, currentCell)).toBe(false);
    });

    it('should return false if only zIndex changed', () => {
      const previousCell: Cell = {
        id: 'node1',
        shape: 'rect',
        zIndex: 1,
      };

      const currentCell: Cell = {
        id: 'node1',
        shape: 'rect',
        zIndex: 5, // Only zIndex changed (excluded)
      };

      expect(shouldTriggerHistoryOrPersistence(previousCell, currentCell)).toBe(false);
    });

    it('should return false if only tools property changed', () => {
      const previousCell: Cell = {
        id: 'node1',
        shape: 'rect',
      };

      const currentCell: Cell = {
        id: 'node1',
        shape: 'rect',
        tools: [{ name: 'button-remove' }], // Tools added (excluded)
      };

      expect(shouldTriggerHistoryOrPersistence(previousCell, currentCell)).toBe(false);
    });

    it('should return true if any non-excluded property changed', () => {
      const previousCell: Cell = {
        id: 'node1',
        shape: 'rect',
        attrs: {
          body: {
            filter: 'none',
            fill: '#fff',
          },
        },
      };

      const currentCell: Cell = {
        id: 'node1',
        shape: 'rect',
        attrs: {
          body: {
            filter: 'blur(5px)', // Excluded change
            fill: '#000', // Non-excluded change (fill color)
          },
        },
      };

      expect(shouldTriggerHistoryOrPersistence(previousCell, currentCell)).toBe(true);
    });

    it('should return true if position changed', () => {
      const previousCell: Cell = {
        id: 'node1',
        shape: 'rect',
        position: { x: 100, y: 100 },
      };

      const currentCell: Cell = {
        id: 'node1',
        shape: 'rect',
        position: { x: 200, y: 100 }, // Position changed (not excluded)
      };

      expect(shouldTriggerHistoryOrPersistence(previousCell, currentCell)).toBe(true);
    });

    it('should return false if no changes detected', () => {
      const cell: Cell = {
        id: 'node1',
        shape: 'rect',
        position: { x: 100, y: 100 },
      };

      expect(shouldTriggerHistoryOrPersistence(cell, cell)).toBe(false);
    });

    it('should return false if only port visibility changed', () => {
      const previousCell: Cell = {
        id: 'node1',
        shape: 'rect',
        ports: {
          items: [
            {
              id: 'port1',
              attrs: {
                circle: {
                  style: {
                    visibility: 'hidden',
                  },
                },
              },
            },
          ],
        },
      };

      const currentCell: Cell = {
        id: 'node1',
        shape: 'rect',
        ports: {
          items: [
            {
              id: 'port1',
              attrs: {
                circle: {
                  style: {
                    visibility: 'visible', // Port visibility changed (excluded)
                  },
                },
              },
            },
          ],
        },
      };

      expect(shouldTriggerHistoryOrPersistence(previousCell, currentCell)).toBe(false);
    });
  });

  describe('sanitizeCell()', () => {
    it('should remove visual effect filter properties', () => {
      const cell: Cell = {
        id: 'node1',
        shape: 'rect',
        attrs: {
          body: {
            filter: 'blur(5px)',
            fill: '#fff',
            stroke: '#000',
          },
          text: {
            filter: 'drop-shadow(2px 2px 4px rgba(0,0,0,0.5))',
            text: 'Label',
          },
        },
      };

      const sanitized = sanitizeCell(cell) as TestCell;

      expect(sanitized.attrs?.['body']?.filter).toBeUndefined();
      expect(sanitized.attrs?.['text']?.filter).toBeUndefined();
      expect(sanitized.attrs?.['body']?.fill).toBe('#fff');
      expect(sanitized.attrs?.['body']?.stroke).toBe('#000');
      expect(sanitized.attrs?.['text']?.text).toBe('Label');
    });

    it('should remove zIndex property', () => {
      const cell: Cell = {
        id: 'node1',
        shape: 'rect',
        zIndex: 10,
        position: { x: 100, y: 100 },
      };

      const sanitized = sanitizeCell(cell);

      expect(sanitized['zIndex']).toBeUndefined();
      expect(sanitized.position).toEqual({ x: 100, y: 100 });
    });

    it('should remove tools property', () => {
      const cell: Cell = {
        id: 'node1',
        shape: 'rect',
        tools: [{ name: 'button-remove' }, { name: 'boundary' }],
      };

      const sanitized = sanitizeCell(cell);

      expect(sanitized['tools']).toBeUndefined();
      expect(sanitized.id).toBe('node1');
    });

    it('should remove port visibility properties', () => {
      const cell: Cell = {
        id: 'node1',
        shape: 'rect',
        ports: {
          items: [
            {
              id: 'port1',
              group: 'top',
              attrs: {
                circle: {
                  r: 5,
                  style: {
                    visibility: 'visible',
                  },
                },
              },
            },
          ],
        },
      };

      const sanitized = sanitizeCell(cell) as TestCell;

      expect(sanitized['ports']?.items?.[0]?.attrs?.circle?.r).toBe(5);
      expect(sanitized['ports']?.items?.[0]?.attrs?.circle?.style?.visibility).toBeUndefined();
    });

    it('should remove port label visibility, which the port hover toggles with the circle', () => {
      const cell: Cell = {
        id: 'node1',
        shape: 'rect',
        ports: {
          groups: { top: { attrs: { text: { style: { visibility: 'hidden' } } } } },
          items: [
            {
              id: 'port1',
              group: 'top',
              attrs: { text: { text: 'in', style: { visibility: 'visible' } } },
            },
          ],
        },
      };

      const sanitized = sanitizeCell(cell) as TestCell;

      expect(sanitized['ports']?.items?.[0]?.attrs?.text?.text).toBe('in');
      expect(sanitized['ports']?.items?.[0]?.attrs?.text?.style?.visibility).toBeUndefined();
      expect(sanitized['ports']?.groups?.['top']?.attrs?.text?.style?.visibility).toBeUndefined();
    });

    it('should preserve all non-excluded properties', () => {
      const cell: Cell = {
        id: 'node1',
        shape: 'rect',
        position: { x: 100, y: 100 },
        size: { width: 120, height: 60 },
        attrs: {
          body: {
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
          },
          label: {
            text: 'My Node',
          },
        },
        data: {
          customProp: 'value',
        },
      };

      const sanitized = sanitizeCell(cell) as TestCell;

      expect(sanitized.id).toBe('node1');
      expect(sanitized.shape).toBe('rect');
      expect(sanitized.position).toEqual({ x: 100, y: 100 });
      expect(sanitized.size).toEqual({ width: 120, height: 60 });
      expect(sanitized.attrs?.['body']?.fill).toBe('#fff');
      expect(sanitized.attrs?.['body']?.stroke).toBe('#000');
      expect(sanitized.attrs?.['body']?.strokeWidth).toBe(2);
      expect(sanitized.attrs?.['label']?.text).toBe('My Node');
      expect(sanitized['data']?.customProp).toBe('value');
    });

    it('should not mutate the original cell', () => {
      const cell: TestCell = {
        id: 'node1',
        shape: 'rect',
        zIndex: 10,
        attrs: {
          body: {
            filter: 'blur(5px)',
          },
        },
      };

      const sanitized = sanitizeCell(cell) as TestCell;

      // Original should still have excluded properties
      expect(cell['zIndex']).toBe(10);
      expect(cell.attrs?.['body']?.filter).toBe('blur(5px)');

      // Sanitized should not
      expect(sanitized['zIndex']).toBeUndefined();
      expect(sanitized.attrs?.['body']?.filter).toBeUndefined();
    });
  });

  describe('sanitizeCells()', () => {
    it('should sanitize all cells in an array', () => {
      const cells: Cell[] = [
        {
          id: 'node1',
          shape: 'rect',
          zIndex: 1,
          tools: [{ name: 'button-remove' }],
        },
        {
          id: 'node2',
          shape: 'rect',
          zIndex: 2,
          attrs: {
            body: {
              filter: 'blur(5px)',
            },
          },
        },
      ];

      const sanitized = sanitizeCells(cells) as TestCell[];

      expect(sanitized).toHaveLength(2);
      expect(sanitized[0]['zIndex']).toBeUndefined();
      expect(sanitized[0]['tools']).toBeUndefined();
      expect(sanitized[1]['zIndex']).toBeUndefined();
      expect(sanitized[1].attrs?.['body']?.filter).toBeUndefined();
    });
  });

  describe('isPropertyExcludedFromTriggers()', () => {
    it('should return true for excluded property paths', () => {
      expect(isPropertyExcludedFromTriggers('attrs.body.filter')).toBe(true);
      expect(isPropertyExcludedFromTriggers('attrs.text.filter')).toBe(true);
      expect(isPropertyExcludedFromTriggers('attrs.line.filter')).toBe(true);
      expect(isPropertyExcludedFromTriggers('zIndex')).toBe(true);
      expect(isPropertyExcludedFromTriggers('tools')).toBe(true);
      expect(isPropertyExcludedFromTriggers('ports.items[0].attrs.text.style.visibility')).toBe(
        true,
      );
      expect(isPropertyExcludedFromTriggers('ports.groups.top.attrs.text.style.visibility')).toBe(
        true,
      );
    });

    it('should return false for non-excluded property paths', () => {
      expect(isPropertyExcludedFromTriggers('attrs.body.fill')).toBe(false);
      expect(isPropertyExcludedFromTriggers('position.x')).toBe(false);
      expect(isPropertyExcludedFromTriggers('size.width')).toBe(false);
    });
  });

  describe('isPropertySanitized()', () => {
    it('should return true for sanitized property paths', () => {
      expect(isPropertySanitized('attrs.body.filter')).toBe(true);
      expect(isPropertySanitized('attrs.text.filter')).toBe(true);
      expect(isPropertySanitized('zIndex')).toBe(true);
      expect(isPropertySanitized('tools')).toBe(true);
      expect(isPropertySanitized('ports.items[0].attrs.text.style.visibility')).toBe(true);
      expect(isPropertySanitized('ports.groups.top.attrs.text.style.visibility')).toBe(true);
    });

    it('should return false for non-sanitized property paths', () => {
      expect(isPropertySanitized('attrs.body.fill')).toBe(false);
      expect(isPropertySanitized('position.x')).toBe(false);
    });
  });

  describe('Configuration constants', () => {
    it('EXCLUDE_FROM_HISTORY_TRIGGERS should contain expected patterns', () => {
      const patterns = Array.from(EXCLUDE_FROM_HISTORY_TRIGGERS);
      // Uses wildcard pattern for all filter properties in attrs
      expect(patterns).toContain('$.attrs.*.filter');
      expect(patterns).toContain('$.zIndex');
      expect(patterns).toContain('$.tools');
      expect(patterns).toContain('$.tools[*]');
      // Port visibility patterns
      expect(patterns).toContain('$.ports.items[*].attrs.circle.style.visibility');
      expect(patterns).toContain('$.ports.groups.*.attrs.circle.style.visibility');
    });

    it('SANITIZE_FROM_CELLS should contain expected patterns', () => {
      const patterns = Array.from(SANITIZE_FROM_CELLS);
      // Uses wildcard pattern for all filter properties in attrs
      expect(patterns).toContain('$.attrs.*.filter');
      expect(patterns).toContain('$.zIndex');
      expect(patterns).toContain('$.tools');
      // Port visibility patterns
      expect(patterns).toContain('$.ports.items[*].attrs.circle.style.visibility');
      expect(patterns).toContain('$.ports.groups.*.attrs.circle.style.visibility');
    });
  });

  // ===========================================================================
  // API Schema Compliance Filtering Tests
  // ===========================================================================

  describe('sanitizeCellForApi()', () => {
    describe('edge label filtering', () => {
      const labelText = {
        text: 'Flow',
        fontSize: 12,
        fill: '#333',
        fontFamily: 'Arial',
        textAnchor: 'middle',
        dominantBaseline: 'middle',
        textVerticalAnchor: 'middle',
      };

      it('should keep only EdgeLabel schema keys in labels', () => {
        const edge: Cell = {
          id: 'e1',
          shape: 'flow',
          source: { cell: 'a' },
          target: { cell: 'b' },
          labels: [{ position: 0.5, attrs: { text: labelText, rect: { fill: '#fff' } }, extra: 1 }],
        };

        const sanitized = JSON.parse(JSON.stringify(sanitizeCellForApi(edge)));

        expect(sanitized.labels).toEqual([
          {
            position: 0.5,
            attrs: { text: { text: 'Flow', fontSize: 12, fill: '#333', fontFamily: 'Arial' } },
          },
        ]);
      });

      it('should filter defaultLabel the same way and preserve object positions', () => {
        const edge: Cell = {
          id: 'e1',
          shape: 'flow',
          source: { cell: 'a' },
          target: { cell: 'b' },
          defaultLabel: {
            position: { distance: 0.4, offset: 5, bogus: true },
            attrs: { text: labelText },
          },
        };

        const sanitized = JSON.parse(JSON.stringify(sanitizeCellForApi(edge)));

        expect(sanitized.defaultLabel).toEqual({
          position: { distance: 0.4, offset: 5 },
          attrs: { text: { text: 'Flow', fontSize: 12, fill: '#333', fontFamily: 'Arial' } },
        });
      });

      it('should filter position offset objects, numeric offsets and options', () => {
        const edge: Cell = {
          id: 'e1',
          shape: 'flow',
          source: { cell: 'a' },
          target: { cell: 'b' },
          labels: [
            { position: { distance: 0.5, offset: { x: 1, y: 2, extra: 3 }, angle: 10 } },
            { position: { distance: 0.5, offset: 7 } },
            {
              position: {
                distance: 0.5,
                options: { keepGradient: true, ensureLegibility: false, bogus: 1 },
              },
            },
          ],
        };

        const sanitized = JSON.parse(JSON.stringify(sanitizeCellForApi(edge)));

        expect(sanitized.labels).toEqual([
          { position: { distance: 0.5, offset: { x: 1, y: 2 }, angle: 10 } },
          { position: { distance: 0.5, offset: 7 } },
          { position: { distance: 0.5, options: { keepGradient: true, ensureLegibility: false } } },
        ]);
      });

      it('should drop a non-array labels and a non-object defaultLabel', () => {
        const edge: Cell = {
          id: 'e1',
          shape: 'flow',
          source: { cell: 'a' },
          target: { cell: 'b' },
          labels: 'oops',
          defaultLabel: 'oops',
        };

        const sanitized = JSON.parse(JSON.stringify(sanitizeCellForApi(edge)));

        expect(Object.keys(sanitized).sort()).toEqual(['id', 'shape', 'source', 'target']);
      });

      it('should drop labels that are not objects', () => {
        const edge: Cell = {
          id: 'e1',
          shape: 'flow',
          source: { cell: 'a' },
          target: { cell: 'b' },
          labels: ['bad', null, { position: 0.5 }],
        };

        const sanitized = JSON.parse(JSON.stringify(sanitizeCellForApi(edge)));

        expect(sanitized.labels).toEqual([{ position: 0.5 }]);
      });
    });

    describe('node filtering', () => {
      it('should keep allowed node properties', () => {
        const node: Cell = {
          id: 'node-1',
          shape: 'process',
          position: { x: 100, y: 200 },
          size: { width: 120, height: 80 },
          angle: 45,
          parent: 'boundary-1',
          data: { _metadata: [] },
          attrs: {
            body: { fill: '#ffffff', stroke: '#333333' },
            text: { text: 'Process', fontSize: 14 },
          },
          ports: { items: [{ id: 'port-1', group: 'in' }] },
        };

        const sanitized = sanitizeCellForApi(node);

        expect(sanitized.id).toBe('node-1');
        expect(sanitized.shape).toBe('process');
        expect(sanitized.position).toEqual({ x: 100, y: 200 });
        expect(sanitized.size).toEqual({ width: 120, height: 80 });
        expect(sanitized['angle']).toBe(45);
        expect(sanitized['parent']).toBe('boundary-1');
        expect(sanitized['data']).toEqual({ _metadata: [] });
        expect(sanitized.attrs).toEqual({
          body: { fill: '#ffffff', stroke: '#333333' },
          text: { text: 'Process', fontSize: 14 },
        });
        expect(sanitized['ports']).toEqual({ items: [{ id: 'port-1', group: 'in' }] });
      });

      it('should silently remove known transient properties', () => {
        const node: Cell = {
          id: 'node-1',
          shape: 'process',
          tools: [{ name: 'button-remove' }],
          type: 'node',
          selected: true,
          highlighted: true,
          visible: true,
          zIndex: 10,
          markup: [{ tagName: 'rect' }],
        };

        const sanitized = sanitizeCellForApi(node);

        expect(sanitized['tools']).toBeUndefined();
        expect(sanitized['type']).toBeUndefined();
        expect(sanitized['selected']).toBeUndefined();
        expect(sanitized['highlighted']).toBeUndefined();
        expect(sanitized['visible']).toBeUndefined();
        expect(sanitized['zIndex']).toBeUndefined();
        expect(sanitized['markup']).toBeUndefined();
      });

      it('should preserve children property on nodes', () => {
        const node: Cell = {
          id: 'boundary-1',
          shape: 'security-boundary',
          children: ['node-1', 'node-2'],
        };

        const sanitized = sanitizeCellForApi(node);

        expect(sanitized['children']).toEqual(['node-1', 'node-2']);
      });

      it('should warn about unknown properties', () => {
        const warnings: Array<{ message: string; context?: Record<string, unknown> }> = [];
        const logger = {
          warn: (msg: string, ctx?: Record<string, unknown>) =>
            warnings.push({ message: msg, context: ctx }),
        };

        const node: Cell = {
          id: 'node-1',
          shape: 'process',
          unknownProp: 'value',
          anotherUnknown: 123,
        };

        sanitizeCellForApi(node, logger);

        expect(warnings).toHaveLength(2);
        expect(warnings[0].message).toContain('unknownProp');
        expect(warnings[1].message).toContain('anotherUnknown');
      });

      it('should filter node attrs to match NodeAttrs schema', () => {
        const node: Cell = {
          id: 'node-1',
          shape: 'process',
          attrs: {
            body: {
              fill: '#ffffff',
              stroke: '#333333',
              filter: 'blur(5px)', // Known transient - silently removed
              customProp: 'value', // Unknown - should warn
            },
            text: {
              text: 'Label',
              fontSize: 14,
              fill: '#000000',
              fontFamily: 'Arial',
            },
            unknownSelector: {
              // Unknown selector - should warn
              prop: 'value',
            },
          },
        };

        const warnings: Array<{ message: string; context?: Record<string, unknown> }> = [];
        const logger = {
          warn: (msg: string, ctx?: Record<string, unknown>) =>
            warnings.push({ message: msg, context: ctx }),
        };

        const sanitized = sanitizeCellForApi(node, logger) as TestCell;

        // Allowed properties should be preserved
        expect(sanitized.attrs?.['body']?.fill).toBe('#ffffff');
        expect(sanitized.attrs?.['body']?.stroke).toBe('#333333');
        expect(sanitized.attrs?.['text']?.text).toBe('Label');
        expect(sanitized.attrs?.['text']?.fontSize).toBe(14);

        // Filter should be silently removed (no warning)
        expect(sanitized.attrs?.['body']?.filter).toBeUndefined();

        // Unknown properties should be removed with warning
        expect(sanitized.attrs?.['body']?.customProp).toBeUndefined();
        expect(sanitized.attrs?.['unknownSelector']).toBeUndefined();

        // Should have warnings for customProp and unknownSelector
        expect(warnings.some(w => w.message.includes('customProp'))).toBe(true);
        expect(warnings.some(w => w.message.includes('unknownSelector'))).toBe(true);
        // Should NOT have warning for filter
        expect(warnings.some(w => w.message.includes('filter'))).toBe(false);
      });

      it('should preserve text positioning properties in node attrs', () => {
        const node: Cell = {
          id: 'node-1',
          shape: 'process',
          attrs: {
            text: {
              text: 'Label',
              fontSize: 14,
              fill: '#000000',
              fontFamily: 'Arial',
              refX: 0.5,
              refY: 1,
              refDx: 0,
              refDy: 10,
              refX2: 5,
              refY2: '50%',
              textAnchor: 'middle',
              textVerticalAnchor: 'top',
            },
          },
        };

        const sanitized = sanitizeCellForApi(node) as TestCell;

        expect(sanitized.attrs?.['text']?.text).toBe('Label');
        expect(sanitized.attrs?.['text']?.refX).toBe(0.5);
        expect(sanitized.attrs?.['text']?.refY).toBe(1);
        expect(sanitized.attrs?.['text']?.refDx).toBe(0);
        expect(sanitized.attrs?.['text']?.refDy).toBe(10);
        expect(sanitized.attrs?.['text']?.refX2).toBe(5);
        expect(sanitized.attrs?.['text']?.refY2).toBe('50%');
        expect(sanitized.attrs?.['text']?.textAnchor).toBe('middle');
        expect(sanitized.attrs?.['text']?.textVerticalAnchor).toBe('top');
      });

      it('should preserve body shape and ref-sizing properties in node attrs', () => {
        const node: Cell = {
          id: 'node-1',
          shape: 'process',
          attrs: {
            body: {
              fill: '#ffffff',
              stroke: '#333333',
              strokeWidth: 2,
              rx: 10,
              ry: 10,
              lateral: 0.2,
              refWidth: '100%',
              refHeight: '100%',
              fillOpacity: 0.5,
            },
          },
        };

        const warnings: Array<{ message: string; context?: Record<string, unknown> }> = [];
        const logger = {
          warn: (msg: string, ctx?: Record<string, unknown>) =>
            warnings.push({ message: msg, context: ctx }),
        };

        const sanitized = sanitizeCellForApi(node, logger) as TestCell;

        expect(sanitized.attrs?.['body']?.rx).toBe(10);
        expect(sanitized.attrs?.['body']?.ry).toBe(10);
        expect(sanitized.attrs?.['body']?.lateral).toBe(0.2);
        expect(sanitized.attrs?.['body']?.refWidth).toBe('100%');
        expect(sanitized.attrs?.['body']?.refHeight).toBe('100%');
        expect(sanitized.attrs?.['body']?.fillOpacity).toBe(0.5);
        expect(warnings).toHaveLength(0);
      });
    });

    describe('edge filtering', () => {
      it('should keep allowed edge properties', () => {
        const edge: Cell = {
          id: 'edge-1',
          shape: 'edge',
          source: { cell: 'node-1', port: 'port-out' },
          target: { cell: 'node-2', port: 'port-in' },
          labels: [{ attrs: { text: { text: 'Flow' } }, position: 0.5 }],
          vertices: [{ x: 150, y: 150 }],
          router: { name: 'manhattan' },
          connector: { name: 'rounded' },
          attrs: {
            line: { stroke: '#666', strokeWidth: 2 },
          },
        };

        const sanitized = sanitizeCellForApi(edge);

        expect(sanitized.id).toBe('edge-1');
        expect(sanitized.shape).toBe('flow'); // Normalized to canonical 'flow'
        expect(sanitized.source).toEqual({ cell: 'node-1', port: 'port-out' });
        expect(sanitized.target).toEqual({ cell: 'node-2', port: 'port-in' });
        expect(sanitized['labels']).toEqual([{ attrs: { text: { text: 'Flow' } }, position: 0.5 }]);
        expect(sanitized['vertices']).toEqual([{ x: 150, y: 150 }]);
        expect(sanitized['router']).toEqual({ name: 'manhattan' });
        expect(sanitized['connector']).toEqual({ name: 'rounded' });
      });

      it('should normalize edge shape to canonical "flow"', () => {
        const edge: Cell = {
          id: 'edge-1',
          shape: 'edge', // Legacy shape
          source: { cell: 'node-1' },
          target: { cell: 'node-2' },
        };

        const sanitized = sanitizeCellForApi(edge);

        expect(sanitized.shape).toBe('flow'); // Normalized to canonical shape
      });

      it('should preserve "flow" shape for edges', () => {
        const edge: Cell = {
          id: 'edge-1',
          shape: 'flow', // Canonical shape
          source: { cell: 'node-1' },
          target: { cell: 'node-2' },
        };

        const sanitized = sanitizeCellForApi(edge);

        expect(sanitized.shape).toBe('flow');
      });

      it('should filter edge attrs to match EdgeAttrs schema', () => {
        const edge: Cell = {
          id: 'edge-1',
          shape: 'edge',
          source: { cell: 'node-1' },
          target: { cell: 'node-2' },
          attrs: {
            line: {
              stroke: '#666666',
              strokeWidth: 2,
              strokeDasharray: '5,5',
              targetMarker: { name: 'classic', size: 8 },
              sourceMarker: { name: 'circle', size: 4 },
              filter: 'blur(2px)', // Known transient - silently removed
              customProp: 'value', // Unknown - should warn
            },
            unknownSelector: {
              // Unknown selector - should warn
              prop: 'value',
            },
          },
        };

        const warnings: Array<{ message: string; context?: Record<string, unknown> }> = [];
        const logger = {
          warn: (msg: string, ctx?: Record<string, unknown>) =>
            warnings.push({ message: msg, context: ctx }),
        };

        const sanitized = sanitizeCellForApi(edge, logger) as TestCell;

        // Allowed properties should be preserved
        expect(sanitized.attrs?.['line']?.stroke).toBe('#666666');
        expect(sanitized.attrs?.['line']?.strokeWidth).toBe(2);
        expect(sanitized.attrs?.['line']?.strokeDasharray).toBe('5,5');
        expect(sanitized.attrs?.['line']?.targetMarker).toEqual({ name: 'classic', size: 8 });
        expect(sanitized.attrs?.['line']?.sourceMarker).toEqual({ name: 'circle', size: 4 });

        // Filter should be silently removed
        expect(sanitized.attrs?.['line']?.filter).toBeUndefined();

        // Unknown properties should be removed with warning
        expect(sanitized.attrs?.['line']?.customProp).toBeUndefined();
        expect(sanitized.attrs?.['unknownSelector']).toBeUndefined();

        // Should have warnings for customProp and unknownSelector
        expect(warnings.some(w => w.message.includes('customProp'))).toBe(true);
        expect(warnings.some(w => w.message.includes('unknownSelector'))).toBe(true);
      });

      it('should filter marker properties in edge attrs', () => {
        const edge: Cell = {
          id: 'edge-1',
          shape: 'edge',
          source: { cell: 'node-1' },
          target: { cell: 'node-2' },
          attrs: {
            line: {
              targetMarker: {
                name: 'classic',
                size: 8,
                unknownMarkerProp: 'value', // Should warn
              },
            },
          },
        };

        const warnings: Array<{ message: string; context?: Record<string, unknown> }> = [];
        const logger = {
          warn: (msg: string, ctx?: Record<string, unknown>) =>
            warnings.push({ message: msg, context: ctx }),
        };

        const sanitized = sanitizeCellForApi(edge, logger) as TestCell;

        expect(sanitized.attrs?.['line']?.targetMarker).toEqual({ name: 'classic', size: 8 });
        expect(warnings.some(w => w.message.includes('unknownMarkerProp'))).toBe(true);
      });
    });
  });

  describe('sanitizeCellsForApi()', () => {
    it('should sanitize all cells in an array', () => {
      const cells: Cell[] = [
        {
          id: 'node-1',
          shape: 'process',
          zIndex: 10,
          tools: [{ name: 'remove' }],
        },
        {
          id: 'edge-1',
          shape: 'edge',
          source: { cell: 'node-1' },
          target: { cell: 'node-2' },
        },
      ];

      const sanitized = sanitizeCellsForApi(cells);

      expect(sanitized).toHaveLength(2);
      expect(sanitized[0]['zIndex']).toBeUndefined();
      expect(sanitized[0]['tools']).toBeUndefined();
      expect(sanitized[1].shape).toBe('flow'); // Normalized from 'edge' to 'flow'
    });

    it('should convert children arrays to parent references while preserving children', () => {
      const cells: Cell[] = [
        {
          id: 'boundary-1',
          shape: 'security-boundary',
          children: ['node-1', 'node-2'],
        },
        {
          id: 'node-1',
          shape: 'process',
          // No parent set
        },
        {
          id: 'node-2',
          shape: 'store',
          // No parent set
        },
        {
          id: 'node-3',
          shape: 'actor',
          parent: 'existing-parent', // Already has parent - should not be overwritten
        },
      ];

      const sanitized = sanitizeCellsForApi(cells);

      // Boundary should retain children property (now preserved for API schema)
      expect(sanitized[0]['children']).toEqual(['node-1', 'node-2']);

      // Child nodes should have parent set (derived from children array)
      expect(sanitized[1]['parent']).toBe('boundary-1');
      expect(sanitized[2]['parent']).toBe('boundary-1');

      // Node with existing parent should keep it
      expect(sanitized[3]['parent']).toBe('existing-parent');
    });

    it('should handle cells without children arrays', () => {
      const cells: Cell[] = [
        {
          id: 'node-1',
          shape: 'process',
        },
        {
          id: 'node-2',
          shape: 'store',
          parent: 'boundary-1',
        },
      ];

      const sanitized = sanitizeCellsForApi(cells);

      expect(sanitized[0]['parent']).toBeUndefined();
      expect(sanitized[1]['parent']).toBe('boundary-1');
    });

    it('should pass logger to individual cell sanitization', () => {
      const warnings: Array<{ message: string; context?: Record<string, unknown> }> = [];
      const logger = {
        warn: (msg: string, ctx?: Record<string, unknown>) =>
          warnings.push({ message: msg, context: ctx }),
      };

      const cells: Cell[] = [
        {
          id: 'node-1',
          shape: 'process',
          unknownProp: 'value',
        },
      ];

      sanitizeCellsForApi(cells, logger);

      expect(warnings.length).toBeGreaterThan(0);
      expect(warnings.some(w => w.message.includes('unknownProp'))).toBe(true);
    });
  });

  describe('Edge Shape Utilities', () => {
    describe('CANONICAL_EDGE_SHAPE', () => {
      it('should be "flow"', () => {
        expect(CANONICAL_EDGE_SHAPE).toBe('flow');
      });
    });

    describe('isEdgeShape()', () => {
      it('should return true for "edge" (legacy)', () => {
        expect(isEdgeShape('edge')).toBe(true);
      });

      it('should return true for "flow" (canonical)', () => {
        expect(isEdgeShape('flow')).toBe(true);
      });

      it('should return false for node shapes', () => {
        expect(isEdgeShape('process')).toBe(false);
        expect(isEdgeShape('actor')).toBe(false);
        expect(isEdgeShape('store')).toBe(false);
        expect(isEdgeShape('security-boundary')).toBe(false);
        expect(isEdgeShape('text-box')).toBe(false);
      });

      it('should return false for undefined', () => {
        expect(isEdgeShape(undefined)).toBe(false);
      });

      it('should return false for empty string', () => {
        expect(isEdgeShape('')).toBe(false);
      });
    });

    describe('normalizeEdgeShape()', () => {
      it('should convert "edge" to "flow"', () => {
        const cell = { id: '1', shape: 'edge' };
        const normalized = normalizeEdgeShape(cell);
        expect(normalized.shape).toBe('flow');
      });

      it('should preserve "flow" shape', () => {
        const cell = { id: '1', shape: 'flow' };
        const normalized = normalizeEdgeShape(cell);
        expect(normalized.shape).toBe('flow');
      });

      it('should not modify node shapes', () => {
        const cell = { id: '1', shape: 'process' };
        const normalized = normalizeEdgeShape(cell);
        expect(normalized.shape).toBe('process');
        expect(normalized).toBe(cell); // Same reference - not copied
      });

      it('should preserve other cell properties', () => {
        const cell = { id: '1', shape: 'edge', source: { cell: 'a' }, target: { cell: 'b' } };
        const normalized = normalizeEdgeShape(cell);
        expect(normalized.id).toBe('1');
        expect(normalized.source).toEqual({ cell: 'a' });
        expect(normalized.target).toEqual({ cell: 'b' });
      });
    });

    describe('normalizeCellShapes()', () => {
      it('should normalize all edge shapes in an array', () => {
        const cells = [
          { id: '1', shape: 'edge' },
          { id: '2', shape: 'process' },
          { id: '3', shape: 'flow' },
          { id: '4', shape: 'edge' },
        ];

        const normalized = normalizeCellShapes(cells);

        expect(normalized[0].shape).toBe('flow');
        expect(normalized[1].shape).toBe('process');
        expect(normalized[2].shape).toBe('flow');
        expect(normalized[3].shape).toBe('flow');
      });

      it('should handle empty array', () => {
        const normalized = normalizeCellShapes([]);
        expect(normalized).toEqual([]);
      });

      it('should not mutate original array', () => {
        const cells = [{ id: '1', shape: 'edge' }];
        const original = cells[0];

        normalizeCellShapes(cells);

        expect(cells[0]).toBe(original);
        expect(cells[0].shape).toBe('edge');
      });
    });
  });
  describe('sanitizeCellForApi() nested objects and attrs', () => {
    const nodeId = '11111111-1111-4111-8111-111111111111';
    const edgeId = '22222222-2222-4222-8222-222222222222';
    const wire = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

    it('filters node position, size and ports to the spec shape', () => {
      const sanitized = sanitizeCellForApi({
        id: nodeId,
        shape: 'process',
        position: { x: 1, y: 2, z: 3 },
        size: { width: 50, height: 40, depth: 9 },
        ports: {
          groups: { in: { position: 'left' } },
          items: [{ id: 'p1', group: 'in' }, 'bad', null],
          extra: true,
        },
      } as Cell);
      expect(wire(sanitized)).toEqual({
        id: nodeId,
        shape: 'process',
        position: { x: 1, y: 2 },
        size: { width: 50, height: 40 },
        ports: { groups: { in: { position: 'left' } }, items: [{ id: 'p1', group: 'in' }] },
      });
    });

    it('filters edge source, target, vertices, router and connector', () => {
      const sanitized = sanitizeCellForApi({
        id: edgeId,
        shape: 'flow',
        source: { cell: nodeId, port: 'p1', x: 0 },
        target: { cell: nodeId, extra: 1 },
        vertices: [{ x: 1, y: 2, z: 3 }, 'bad', null],
        router: { name: 'manhattan', args: { padding: 4, anything: 1 }, extra: 1 },
        connector: { name: 'rounded', extra: 1 },
      });
      expect(wire(sanitized)).toEqual({
        id: edgeId,
        shape: 'flow',
        source: { cell: nodeId, port: 'p1' },
        target: { cell: nodeId },
        vertices: [{ x: 1, y: 2 }],
        router: { name: 'manhattan', args: { padding: 4, anything: 1 } },
        connector: { name: 'rounded' },
      });
    });

    it('keeps string routers and connectors', () => {
      const sanitized = sanitizeCellForApi({
        id: edgeId,
        shape: 'flow',
        router: 'orth',
        connector: 'smooth',
      });
      expect(wire(sanitized)).toEqual({
        id: edgeId,
        shape: 'flow',
        router: 'orth',
        connector: 'smooth',
      });
    });

    it('drops values of the wrong container type and warns', () => {
      const warn = vi.fn();
      const node = sanitizeCellForApi(
        {
          id: nodeId,
          shape: 'process',
          position: [1, 2],
          size: 'big',
          ports: ['p'],
        } as unknown as Cell,
        { warn },
      );
      const edge = sanitizeCellForApi(
        {
          id: edgeId,
          shape: 'flow',
          source: 'a',
          target: ['b'],
          vertices: { x: 1, y: 2 },
          router: ['orth'],
          connector: 7,
        },
        { warn },
      );
      expect(wire(node)).toEqual({ id: nodeId, shape: 'process' });
      expect(wire(edge)).toEqual({ id: edgeId, shape: 'flow' });
      expect(warn).toHaveBeenCalledTimes(8);
    });

    it('leaves cell data open', () => {
      const sanitized = sanitizeCellForApi({
        id: nodeId,
        shape: 'process',
        data: { anything: { nested: [1] } },
      });
      expect(wire(sanitized)).toEqual({
        id: nodeId,
        shape: 'process',
        data: { anything: { nested: [1] } },
      });
    });

    it.each([['text'], [['a']], [7], [null]])(
      'drops a non-object attrs %j with a warning',
      value => {
        const warn = vi.fn();
        const node = sanitizeCellForApi(
          { id: nodeId, shape: 'process', attrs: value } as unknown as Cell,
          {
            warn,
          },
        );
        const edge = sanitizeCellForApi(
          { id: edgeId, shape: 'flow', attrs: value } as unknown as Cell,
          {
            warn,
          },
        );
        expect(wire(node)).toEqual({ id: nodeId, shape: 'process' });
        expect(wire(edge)).toEqual({ id: edgeId, shape: 'flow' });
        expect(warn).toHaveBeenCalledTimes(2);
      },
    );

    it('passes editor-extracted nodes, embedded nodes, ports and edges through intact', () => {
      const ports = {
        groups: {
          top: { position: 'top', attrs: { circle: { r: 5, magnet: true } } },
        },
        items: [{ id: 'top-1', group: 'top', attrs: { circle: { style: {} } } }],
      };
      const cells = [
        {
          id: nodeId,
          shape: 'security-boundary',
          position: { x: 10, y: 20 },
          size: { width: 300, height: 200 },
          angle: 0,
          attrs: { body: { fill: '#fff' } },
          ports,
          data: { _metadata: [] },
        },
        {
          id: '33333333-3333-4333-8333-333333333333',
          shape: 'process',
          position: { x: 30, y: 40 },
          size: { width: 80, height: 60 },
          parent: nodeId,
          ports,
        },
        {
          id: edgeId,
          shape: 'flow',
          source: { cell: nodeId, port: 'top-1' },
          target: { cell: '33333333-3333-4333-8333-333333333333', port: undefined },
          vertices: [{ x: 5, y: 6 }],
        },
      ] as unknown as Cell[];
      const sanitized = cells.map(c => sanitizeCellForApi(c));
      expect(wire(sanitized)).toEqual(wire(cells));
    });

    it('keeps parent on a child sent in a batch without its parent cell', () => {
      const sanitized = sanitizeCellsForApi([
        { id: nodeId, shape: 'process', parent: 'absent-parent' },
      ] as Cell[]);
      expect(sanitized[0]['parent']).toBe('absent-parent');
    });

    describe('data._metadata', () => {
      it('filters _metadata items to {key, value} and keeps other data keys', () => {
        const sanitized = sanitizeCellForApi({
          id: nodeId,
          shape: 'process',
          data: {
            custom: { anything: 1 },
            _metadata: [{ key: 'a', value: '1', extra: 'x' }, 'bad', null, ['x']],
          },
        });
        expect(wire(sanitized)).toEqual({
          id: nodeId,
          shape: 'process',
          data: { custom: { anything: 1 }, _metadata: [{ key: 'a', value: '1' }] },
        });
      });

      // #1039: an empty value fails minLength 1 and rejects the whole diagram
      it('drops _metadata items with an empty value', () => {
        const sanitized = sanitizeCellForApi({
          id: nodeId,
          shape: 'process',
          data: {
            _metadata: [
              { key: 'a', value: '' },
              { key: 'b', value: '1' },
            ],
          },
        });

        expect(sanitized['data']).toEqual({ _metadata: [{ key: 'b', value: '1' }] });
      });

      it('drops a non-array _metadata with a warning', () => {
        const warn = vi.fn();
        const sanitized = sanitizeCellForApi(
          { id: nodeId, shape: 'process', data: { keep: 1, _metadata: { key: 'a' } } },
          { warn },
        );
        expect(wire(sanitized)).toEqual({ id: nodeId, shape: 'process', data: { keep: 1 } });
        expect(warn).toHaveBeenCalledTimes(1);
      });

      it('drops a non-object data with a warning', () => {
        const warn = vi.fn();
        const sanitized = sanitizeCellForApi(
          { id: nodeId, shape: 'process', data: ['x'] },
          { warn },
        );
        expect(wire(sanitized)).toEqual({ id: nodeId, shape: 'process' });
        expect(warn).toHaveBeenCalledTimes(1);
      });

      it('passes editor-extracted data (_metadata, data_assets, security_boundary) intact', () => {
        const data = {
          _metadata: [{ key: 'k', value: 'v' }],
          data_assets: ['44444444-4444-4444-8444-444444444444'],
          security_boundary: true,
        };
        const sanitized = sanitizeCellForApi({ id: nodeId, shape: 'process', data });
        expect(wire(sanitized)).toEqual({ id: nodeId, shape: 'process', data });
      });
    });

    it('drops non-object ports.groups and non-object router args', () => {
      const node = sanitizeCellForApi({
        id: nodeId,
        shape: 'process',
        ports: { groups: ['x'], items: [{ id: 'p', group: 'g' }] },
      });
      const edge = sanitizeCellForApi({
        id: edgeId,
        shape: 'flow',
        router: { name: 'orth', args: 'junk' },
      });
      expect(wire(node)).toEqual({
        id: nodeId,
        shape: 'process',
        ports: { items: [{ id: 'p', group: 'g' }] },
      });
      expect(wire(edge)).toEqual({ id: edgeId, shape: 'flow', router: { name: 'orth' } });
    });
  });
});
