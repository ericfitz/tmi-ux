/**
 * Cell Property Filter Utility
 *
 * Provides centralized filtering of cell properties for history and persistence:
 * removes excluded properties from cells before storage.
 *
 * Uses JSON path notation for property matching.
 */

import { Cell } from '../../../core/types/websocket-message.types';
import type { components } from '@app/generated/api-types';
import { filterMetadataList } from '@app/shared/utils/api-shape-filters.util';

/**
 * Properties that should be REMOVED from cells before adding to history or persistence.
 * These are stripped from the cell data entirely.
 *
 * Uses JSON path notation with wildcards.
 */
export const SANITIZE_FROM_CELLS = [
  // Visual effect filters (any filter in attrs)
  '$.attrs.*.filter',

  // Port visibility state (runtime-only): InfraPortStateService toggles both
  '$.ports.items[*].attrs.circle.style.visibility',
  '$.ports.groups.*.attrs.circle.style.visibility',
  '$.ports.items[*].attrs.text.style.visibility',
  '$.ports.groups.*.attrs.text.style.visibility',

  // Z-order (will be recalculated on load)
  '$.zIndex',

  // Tools property (AntV X6 runtime UI state)
  '$.tools',
] as const;

/**
 * Remove excluded properties from a cell (deep clone and sanitize)
 *
 * Creates a new cell object with excluded properties removed based on
 * SANITIZE_FROM_CELLS configuration.
 */
export function sanitizeCell(cell: Cell): Cell {
  // Deep clone the cell
  const sanitized = JSON.parse(JSON.stringify(cell)) as Cell;

  // Remove properties matching sanitization patterns
  SANITIZE_FROM_CELLS.forEach(pattern => {
    removePropertyByPath(sanitized, pattern);
  });

  return sanitized;
}

/**
 * Remove a property from an object by JSON path pattern
 */
function removePropertyByPath(obj: any, jsonPathPattern: string): void {
  // Remove leading $. if present
  const path = jsonPathPattern.replace(/^\$\./, '');

  // Split path into segments
  const segments = path.split(/\.|\[|\]/).filter(s => s.length > 0);

  removePropertyRecursive(obj, segments, 0, jsonPathPattern);
}

/**
 * Recursively remove properties matching a path pattern
 */
function removePropertyRecursive(
  obj: any,
  segments: string[],
  index: number,
  originalPattern: string,
): void {
  if (!obj || typeof obj !== 'object') return;
  if (index >= segments.length) return;

  const segment = segments[index];
  const isLastSegment = index === segments.length - 1;

  // Handle wildcard
  if (segment === '*') {
    // Object wildcard - iterate all keys
    Object.keys(obj).forEach(key => {
      if (isLastSegment) {
        delete obj[key];
      } else {
        removePropertyRecursive(obj[key], segments, index + 1, originalPattern);
      }
    });
  }
  // Handle array index or wildcard
  else if (Array.isArray(obj)) {
    obj.forEach(item => {
      if (isLastSegment) {
        // Don't delete array items, just recurse into them
        removePropertyRecursive(item, segments, index + 1, originalPattern);
      } else {
        removePropertyRecursive(item, segments, index + 1, originalPattern);
      }
    });
  }
  // Handle specific property
  else if (segment in obj) {
    if (isLastSegment) {
      delete obj[segment];
    } else {
      removePropertyRecursive(obj[segment], segments, index + 1, originalPattern);
    }
  }
}

// =============================================================================
// API Schema Compliance Filtering
// =============================================================================
// These functions filter cells to match the OpenAPI schema requirements.
// Unlike the persistence sanitization above, this is about strict schema compliance.

/**
 * Properties allowed on base Cell (per OpenAPI schema).
 * Note: visible, markup, and zIndex are excluded because:
 * - visible: auto-calculated by DFD editor
 * - zIndex: auto-calculated by DFD editor
 * - markup: potential security concern (allows arbitrary SVG/HTML)
 */
const CELL_ALLOWED_FIELDS = ['id', 'shape', 'data'] as const;

/**
 * Properties allowed on Node cells (extends Cell).
 * Per OpenAPI schema: position, size, x, y, width, height, angle, attrs, ports, parent
 * Note: 'children' is included for X6 parent-child relationships (pending API schema update)
 */
const NODE_ALLOWED_FIELDS = [
  ...CELL_ALLOWED_FIELDS,
  'position',
  'size',
  'x',
  'y',
  'width',
  'height',
  'angle',
  'attrs',
  'ports',
  'parent',
  'children',
] as const;

/**
 * Properties allowed on Edge cells (extends Cell).
 * Per OpenAPI schema: source, target, attrs, labels, vertices, router, connector, defaultLabel
 */
const EDGE_ALLOWED_FIELDS = [
  ...CELL_ALLOWED_FIELDS,
  'source',
  'target',
  'attrs',
  'labels',
  'vertices',
  'router',
  'connector',
  'defaultLabel',
] as const;

/**
 * Properties that are known-transient and should be silently filtered without warning.
 * These are expected in X6 exports but not part of the API schema.
 */
const KNOWN_TRANSIENT_FIELDS = [
  'tools', // X6 runtime UI state
  'type', // X6 internal, redundant with 'shape'
  'selected', // UI state
  'highlighted', // UI state
  'visible', // auto-calculated by DFD editor
  'zIndex', // auto-calculated by DFD editor
  'markup', // potential security concern (allows arbitrary SVG/HTML)
] as const;

/**
 * Shape values that indicate an X6 Edge.
 * - 'flow' is the canonical TMI shape for data flows (preferred)
 * - 'edge' is the legacy X6 shape (supported for backwards compatibility)
 */
const EDGE_SHAPES = ['edge', 'flow'] as const;

/**
 * The canonical shape value for edges in TMI.
 * All edges should use this shape; 'edge' is only for backwards compatibility.
 */
export const CANONICAL_EDGE_SHAPE = 'flow' as const;

/**
 * Check if a shape value represents an edge (X6 Edge).
 * Returns true for both 'flow' (canonical) and 'edge' (legacy).
 */
export function isEdgeShape(shape: string | undefined): boolean {
  return shape !== undefined && (EDGE_SHAPES as readonly string[]).includes(shape);
}

/**
 * Allowed attribute names, with the JSON types the schema allows for each. X6 gives
 * an object in place of a plain value a meaning of its own, so types are checked too.
 */
type AttrTypes = Record<string, readonly ('string' | 'number' | 'null')[]>;

type ApiNodeAttrs = components['schemas']['NodeAttrs'];
type ApiEdgeLineAttrs = NonNullable<components['schemas']['EdgeAttrs']['line']>;

/**
 * Allowed properties within NodeAttrs per OpenAPI schema.
 * NodeAttrs has additionalProperties: false. Mirrors the server-side
 * NodeAttrs schema in tmi-openapi.json.
 *
 * body: rx/ry are corner-radius defaults set by X6 shape registrations;
 * lateral drives the cylinder path computation for the 'store' shape;
 * refWidth/refHeight let the body fill the cell bounding box; fillOpacity
 * is used as transient drag-to-embed visual feedback.
 *
 * text: refX2/refY2 are origin-based offsets used for icon and label
 * positioning. refDx/refDy are corner-based offsets, retained for
 * backward compatibility with diagrams saved before the schema was
 * corrected.
 */
const NODE_ATTRS_SCHEMA = {
  body: {
    fill: ['string'],
    stroke: ['string'],
    strokeWidth: ['number'],
    strokeDasharray: ['string', 'null'],
    rx: ['number'],
    ry: ['number'],
    lateral: ['number'],
    refWidth: ['number', 'string'],
    refHeight: ['number', 'string'],
    fillOpacity: ['number'],
  },
  text: {
    text: ['string'],
    fontSize: ['number'],
    fill: ['string'],
    fontFamily: ['string'],
    refX: ['number', 'string'],
    refY: ['number', 'string'],
    refDx: ['number'],
    refDy: ['number'],
    refX2: ['number', 'string'],
    refY2: ['number', 'string'],
    textAnchor: ['string'],
    textVerticalAnchor: ['string'],
  },
} as const satisfies {
  [S in keyof Required<ApiNodeAttrs>]: Record<
    keyof NonNullable<ApiNodeAttrs[S]>,
    AttrTypes[string]
  >;
};

/** Allowed properties of EdgeAttrs.line per OpenAPI schema, except the markers. */
const EDGE_LINE_ATTRS_SCHEMA = {
  stroke: ['string'],
  strokeWidth: ['number'],
  strokeDasharray: ['string', 'null'],
} as const satisfies Record<
  Exclude<keyof ApiEdgeLineAttrs, 'sourceMarker' | 'targetMarker'>,
  AttrTypes[string]
>;

/** Allowed properties of EdgeAttrs.line.sourceMarker and targetMarker per OpenAPI schema. */
const EDGE_MARKER_SCHEMA: AttrTypes = { name: ['string'], size: ['number'] };

/** Marker names of the OpenAPI schema. X6 does not draw an edge whose marker name it does not know. */
const EDGE_MARKER_NAMES: readonly unknown[] = ['classic', 'block', 'diamond', 'circle'];

/**
 * Logger interface for warning about unknown properties.
 */
interface ApiSanitizationLogger {
  warn(message: string, context?: Record<string, unknown>): void;
}

/**
 * Keep the attributes whose name and value type the schema allows.
 *
 * @param path Path of the attribute group within attrs, for the log
 */
function filterTypedAttrs(
  attrs: Record<string, unknown>,
  allowed: AttrTypes,
  path: string,
  logger?: ApiSanitizationLogger,
  cellId?: string,
): Record<string, unknown> {
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attrs)) {
    const type = value === null ? 'null' : typeof value;
    if (Object.hasOwn(allowed, key) && (allowed[key] as readonly string[]).includes(type)) {
      filtered[key] = value;
    } else if (key !== 'filter') {
      // 'filter' is a known transient, removed silently
      logger?.warn(`Invalid attribute '${path}.${key}' removed from cell`, {
        cellId,
        property: `${path}.${key}`,
      });
    }
  }
  return filtered;
}

/**
 * Filter an attrs object to match NodeAttrs schema.
 * Removes any properties not in the schema.
 */
function filterNodeAttrs(
  attrs: Record<string, unknown>,
  logger?: ApiSanitizationLogger,
  cellId?: string,
): Record<string, unknown> {
  const filtered: Record<string, unknown> = {};

  for (const [selectorKey, selectorValue] of Object.entries(attrs)) {
    if (!Object.hasOwn(NODE_ATTRS_SCHEMA, selectorKey)) {
      logger?.warn(`Unknown attrs selector '${selectorKey}' removed from node`, {
        cellId,
        selector: selectorKey,
      });
      continue;
    }
    if (!isPlainObject(selectorValue)) continue;

    const group = filterTypedAttrs(
      selectorValue,
      (NODE_ATTRS_SCHEMA as Record<string, AttrTypes>)[selectorKey],
      selectorKey,
      logger,
      cellId,
    );
    if (Object.keys(group).length > 0) {
      filtered[selectorKey] = group;
    }
  }

  return filtered;
}

/**
 * Filter an attrs object to match EdgeAttrs schema.
 * Removes any properties not in the schema.
 */
function filterEdgeAttrs(
  attrs: Record<string, unknown>,
  logger?: ApiSanitizationLogger,
  cellId?: string,
): Record<string, unknown> {
  for (const selectorKey of Object.keys(attrs)) {
    if (selectorKey !== 'line') {
      logger?.warn(`Unknown attrs selector '${selectorKey}' removed from edge`, {
        cellId,
        selector: selectorKey,
      });
    }
  }
  if (!isPlainObject(attrs['line'])) return {};

  const { sourceMarker, targetMarker, ...direct } = attrs['line'];
  const line = filterTypedAttrs(direct, EDGE_LINE_ATTRS_SCHEMA, 'line', logger, cellId);
  for (const [key, value] of Object.entries({ sourceMarker, targetMarker })) {
    if (!isPlainObject(value)) continue;
    const marker = filterTypedAttrs(value, EDGE_MARKER_SCHEMA, `line.${key}`, logger, cellId);
    if (!EDGE_MARKER_NAMES.includes(marker['name'])) delete marker['name'];
    if (Object.keys(marker).length > 0) {
      line[key] = marker;
    }
  }

  return Object.keys(line).length > 0 ? { line } : {};
}

function pickKeys(
  source: Record<string, unknown>,
  allowed: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of allowed) {
    if (source[key] !== undefined) {
      result[key] = source[key];
    }
  }
  return result;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Filter an edge label position to the EdgeLabel schema (number or LabelPositionObject).
 */
function filterEdgeLabelPosition(position: unknown): unknown {
  if (!isPlainObject(position)) {
    return position;
  }
  const filtered = pickKeys(position, Object.keys(EDGE_LABEL_POSITION_KEYS));
  if (isPlainObject(filtered['offset'])) {
    filtered['offset'] = pickKeys(filtered['offset'], Object.keys(EDGE_LABEL_OFFSET_KEYS));
  }
  if (isPlainObject(filtered['options'])) {
    filtered['options'] = pickKeys(
      filtered['options'],
      Object.keys(EDGE_LABEL_POSITION_OPTIONS_KEYS),
    );
  }
  return filtered;
}

/**
 * Filter a single edge label to the EdgeLabel schema (additionalProperties: false at every level).
 */
function filterEdgeLabel(label: Record<string, unknown>): Record<string, unknown> {
  const filtered: Record<string, unknown> = {};
  if (label['position'] !== undefined) {
    filtered['position'] = filterEdgeLabelPosition(label['position']);
  }
  const attrs = label['attrs'];
  if (isPlainObject(attrs)) {
    const filteredAttrs: Record<string, unknown> = {};
    if (isPlainObject(attrs['text'])) {
      filteredAttrs['text'] = filterTypedAttrs(attrs['text'], EDGE_LABEL_TEXT_TYPES, 'text');
    }
    filtered['attrs'] = filteredAttrs;
  }
  return filtered;
}

type ApiPoint = components['schemas']['Point'];
type ApiEdgeTerminal = components['schemas']['EdgeTerminal'];
type ApiPortConfiguration = components['schemas']['PortConfiguration'];
type ApiNodePosition = NonNullable<components['schemas']['Node']['position']>;
type ApiNodeSize = NonNullable<components['schemas']['Node']['size']>;
type ApiEdgeLabel = components['schemas']['EdgeLabel'];
type ApiEdgeLabelAttrs = NonNullable<ApiEdgeLabel['attrs']>;
type ApiEdgeLabelPosition = Extract<NonNullable<ApiEdgeLabel['position']>, object>;
type ApiEdgeRouter = Extract<components['schemas']['EdgeRouter'], object>;
type ApiEdgeConnector = Extract<components['schemas']['EdgeConnector'], object>;

/**
 * Key sets of the closed (additionalProperties: false) nested cell objects. Each is checked
 * against the generated type, so a schema change fails compilation until it is updated.
 */
const NODE_POSITION_KEYS = { x: true, y: true } as const satisfies Record<
  keyof ApiNodePosition,
  true
>;
const NODE_SIZE_KEYS = { width: true, height: true } as const satisfies Record<
  keyof ApiNodeSize,
  true
>;
const EDGE_TERMINAL_KEYS = { cell: true, port: true } as const satisfies Record<
  keyof ApiEdgeTerminal,
  true
>;
const POINT_KEYS = { x: true, y: true } as const satisfies Record<keyof ApiPoint, true>;
const PORT_CONFIGURATION_KEYS = { groups: true, items: true } as const satisfies Record<
  keyof ApiPortConfiguration,
  true
>;
const PORT_GROUP_KEYS = { position: true, attrs: true } as const satisfies Record<
  keyof NonNullable<ApiPortConfiguration['groups']>[string],
  true
>;
const PORT_ITEM_KEYS = {
  id: true,
  group: true,
  attrs: true,
  label: true,
} as const satisfies Record<keyof NonNullable<ApiPortConfiguration['items']>[number], true>;
type ApiPortLabel = NonNullable<NonNullable<ApiPortConfiguration['items']>[number]['label']>;
const PORT_LABEL_KEYS = { text: true, position: true } as const satisfies Record<
  keyof ApiPortLabel,
  true
>;
const PORT_LABEL_POSITION_KEYS = { name: true } as const satisfies Record<
  keyof NonNullable<ApiPortLabel['position']>,
  true
>;
/** EdgeRouter and EdgeConnector objects are {name, args}; args is open (additionalProperties: true). */
const NAME_ARGS_KEYS = { name: true, args: true } as const satisfies Record<
  keyof (ApiEdgeRouter & ApiEdgeConnector),
  true
>;
type ApiRouterName = Extract<components['schemas']['EdgeRouter'], string>;
type ApiConnectorName = Extract<components['schemas']['EdgeConnector'], string>;

/** API router and connector names, mapped to the names X6 registers them under. */
const X6_ROUTER_NAMES = {
  normal: 'normal',
  orth: 'orth',
  one_side: 'oneSide',
  manhattan: 'manhattan',
  metro: 'metro',
  er: 'er',
} as const satisfies Record<ApiRouterName, string>;
const X6_CONNECTOR_NAMES = {
  normal: 'normal',
  rounded: 'rounded',
  smooth: 'smooth',
  jumpover: 'jumpover',
} as const satisfies Record<ApiConnectorName, string>;

/**
 * The X6 name of a stored edge router or connector. X6 does not draw an edge whose
 * router or connector it does not know. Stored args are dropped: the editor never
 * writes any, and X6 takes them as they are.
 *
 * @returns undefined when the stored value cannot be used, so the default applies
 */
export function toX6EdgeStyle(kind: 'router' | 'connector', value: unknown): string | undefined {
  const names: Record<string, string> = kind === 'router' ? X6_ROUTER_NAMES : X6_CONNECTOR_NAMES;
  const name = isPlainObject(value) ? value['name'] : value;
  return typeof name === 'string' && Object.hasOwn(names, name) ? names[name] : undefined;
}

/**
 * Keys within an EdgeLabel (additionalProperties: false at every level). The editor also
 * writes textAnchor in attrs.text for X6 rendering; it is not part of the schema and is
 * removed for the API (X6's default edge label supplies centered anchors when a diagram is
 * reloaded). dominantBaseline must not be added: it would shift a label X6 already centers,
 * until the next reload.
 */
const EDGE_LABEL_TEXT_TYPES = {
  text: ['string'],
  fontSize: ['number'],
  fill: ['string'],
  fontFamily: ['string'],
} as const satisfies Record<keyof NonNullable<ApiEdgeLabelAttrs['text']>, AttrTypes[string]>;
const EDGE_LABEL_POSITION_KEYS = {
  distance: true,
  offset: true,
  angle: true,
  options: true,
} as const satisfies Record<keyof ApiEdgeLabelPosition, true>;
const EDGE_LABEL_OFFSET_KEYS = { x: true, y: true } as const satisfies Record<
  keyof Extract<NonNullable<ApiEdgeLabelPosition['offset']>, object>,
  true
>;
const EDGE_LABEL_POSITION_OPTIONS_KEYS = {
  absoluteDistance: true,
  reverseDistance: true,
  absoluteOffset: true,
  keepGradient: true,
  ensureLegibility: true,
} as const satisfies Record<keyof NonNullable<ApiEdgeLabelPosition['options']>, true>;

/**
 * Filter a closed nested cell object (position, size, source, target, ports, router,
 * connector) or list of them (vertices) to the spec shape. Returns undefined when the
 * value has the wrong container type, so the caller drops it.
 */
function filterNestedCellValue(key: string, value: unknown): unknown {
  switch (key) {
    case 'position':
      return isPlainObject(value) ? pickKeys(value, Object.keys(NODE_POSITION_KEYS)) : undefined;
    case 'size':
      return isPlainObject(value) ? pickKeys(value, Object.keys(NODE_SIZE_KEYS)) : undefined;
    case 'source':
    case 'target':
      return isPlainObject(value) ? pickKeys(value, Object.keys(EDGE_TERMINAL_KEYS)) : undefined;
    case 'vertices':
      return Array.isArray(value)
        ? value.filter(isPlainObject).map(v => pickKeys(v, Object.keys(POINT_KEYS)))
        : undefined;
    case 'ports': {
      if (!isPlainObject(value)) return undefined;
      const ports = pickKeys(value, Object.keys(PORT_CONFIGURATION_KEYS));
      if (isPlainObject(ports['groups'])) {
        ports['groups'] = Object.fromEntries(
          Object.entries(ports['groups'])
            .filter((entry): entry is [string, Record<string, unknown>] => isPlainObject(entry[1]))
            .map(([name, group]) => [name, pickKeys(group, Object.keys(PORT_GROUP_KEYS))]),
        );
      } else {
        delete ports['groups'];
      }
      if (Array.isArray(ports['items'])) {
        ports['items'] = ports['items'].filter(isPlainObject).map(filterPortItem);
      } else {
        delete ports['items'];
      }
      return ports;
    }
    case 'router':
    case 'connector': {
      if (typeof value === 'string') return value;
      if (!isPlainObject(value)) return undefined;
      const filtered = pickKeys(value, Object.keys(NAME_ARGS_KEYS));
      if (!isPlainObject(filtered['args'])) delete filtered['args'];
      return filtered;
    }
    default:
      return value;
  }
}

function filterPortItem(value: Record<string, unknown>): Record<string, unknown> {
  const item = pickKeys(value, Object.keys(PORT_ITEM_KEYS));
  if (!isPlainObject(item['label'])) {
    delete item['label'];
    return item;
  }
  const label = pickKeys(item['label'], Object.keys(PORT_LABEL_KEYS));
  const position = label['position'];
  if (isPlainObject(position) && position['name'] !== undefined) {
    label['position'] = pickKeys(position, Object.keys(PORT_LABEL_POSITION_KEYS));
  } else {
    delete label['position'];
  }
  return { ...item, label };
}

const NESTED_CELL_KEYS = [
  'position',
  'size',
  'source',
  'target',
  'vertices',
  'ports',
  'router',
  'connector',
] as const;

/**
 * Filter cell data. CellData is open (additionalProperties: true), but its declared
 * _metadata property is a list of closed Metadata objects, so those items are filtered,
 * items with an empty value (schema minLength 1) are dropped, and a non-array _metadata
 * is dropped.
 */
function filterCellData(
  data: Record<string, unknown>,
  logger?: ApiSanitizationLogger,
  cellId?: string,
): Record<string, unknown> {
  if (!('_metadata' in data)) {
    return data;
  }
  const { _metadata, ...rest } = data;
  if (Array.isArray(_metadata)) {
    return { ...rest, _metadata: filterMetadataList(_metadata) };
  }
  if (logger) {
    logger.warn(`Invalid 'data._metadata' removed from cell`, { cellId, property: '_metadata' });
  }
  return rest;
}

/**
 * Sanitize a single cell for API submission.
 *
 * This function:
 * 1. Filters top-level properties to only those allowed by the schema
 * 2. Silently removes known-transient properties (tools, type, children, etc.)
 * 3. Logs warnings for unknown properties being removed
 * 4. Deep-filters attrs to match NodeAttrs/EdgeAttrs schema
 *
 * @param cell The cell to sanitize
 * @param logger Optional logger for warning about unknown properties
 * @returns Sanitized cell ready for API submission
 */
export function sanitizeCellForApi(cell: Cell, logger?: ApiSanitizationLogger): Cell {
  const cellId = cell.id;
  const isEdge = isEdgeShape(cell.shape);
  const allowedFields = isEdge ? EDGE_ALLOWED_FIELDS : NODE_ALLOWED_FIELDS;

  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(cell)) {
    // Check if this is an allowed field
    if ((allowedFields as readonly string[]).includes(key)) {
      // Special handling for attrs - deep filter
      if (key === 'attrs') {
        if (isPlainObject(value)) {
          const filteredAttrs = isEdge
            ? filterEdgeAttrs(value, logger, cellId)
            : filterNodeAttrs(value, logger, cellId);

          if (Object.keys(filteredAttrs).length > 0) {
            sanitized[key] = filteredAttrs;
          }
        } else if (logger) {
          logger.warn(`Invalid 'attrs' removed from ${isEdge ? 'edge' : 'node'}`, {
            cellId,
            property: key,
          });
        }
      } else if (key === 'data') {
        if (isPlainObject(value)) {
          sanitized[key] = filterCellData(value, logger, cellId);
        } else if (logger) {
          logger.warn(`Invalid 'data' removed from ${isEdge ? 'edge' : 'node'}`, {
            cellId,
            property: key,
          });
        }
      } else if ((NESTED_CELL_KEYS as readonly string[]).includes(key)) {
        const filtered = filterNestedCellValue(key, value);
        if (filtered !== undefined) {
          sanitized[key] = filtered;
        } else if (logger) {
          logger.warn(`Invalid '${key}' removed from ${isEdge ? 'edge' : 'node'}`, {
            cellId,
            property: key,
          });
        }
      } else if (isEdge && key === 'labels') {
        if (Array.isArray(value)) {
          sanitized[key] = value.filter(isPlainObject).map(filterEdgeLabel);
        } else if (logger) {
          logger.warn(`Invalid 'labels' removed from edge`, { cellId, property: key });
        }
      } else if (isEdge && key === 'defaultLabel') {
        if (isPlainObject(value)) {
          sanitized[key] = filterEdgeLabel(value);
        } else if (logger) {
          logger.warn(`Invalid 'defaultLabel' removed from edge`, { cellId, property: key });
        }
      } else {
        sanitized[key] = value;
      }
    } else if ((KNOWN_TRANSIENT_FIELDS as readonly string[]).includes(key)) {
      // Silently skip known transient fields
      continue;
    } else {
      // Unknown field - log warning
      if (logger) {
        logger.warn(`Unknown property '${key}' removed from ${isEdge ? 'edge' : 'node'}`, {
          cellId,
          property: key,
        });
      }
    }
  }

  // Normalize edge shape to canonical 'flow' (convert legacy 'edge' to 'flow')
  if (isEdge) {
    sanitized['shape'] = CANONICAL_EDGE_SHAPE;
  }

  return sanitized as Cell;
}

/**
 * Convert children arrays to parent references.
 *
 * X6 may export cells with a 'children' array on parent nodes.
 * The API expects child nodes to have a 'parent' reference instead.
 * This function builds a parent lookup and sets parent references on child cells.
 *
 * @param cells Array of cells to process
 * @returns Cells with children converted to parent references
 */
function convertChildrenToParent(cells: Cell[]): Cell[] {
  // Build a map of cell ID -> parent ID from children arrays
  const parentMap = new Map<string, string>();

  for (const cell of cells) {
    const children = (cell as Record<string, unknown>)['children'] as string[] | undefined;
    if (Array.isArray(children)) {
      for (const childId of children) {
        if (typeof childId === 'string') {
          parentMap.set(childId, cell.id);
        }
      }
    }
  }

  // Apply parent references to child cells
  return cells.map(cell => {
    const parentId = parentMap.get(cell.id);
    if (parentId && !cell['parent']) {
      // Only set parent if not already set
      return { ...cell, parent: parentId };
    }
    return cell;
  });
}

/**
 * Sanitize an array of cells for API submission with children-to-parent conversion.
 *
 * This function:
 * 1. Converts 'children' arrays on parent cells to 'parent' references on child cells
 * 2. Applies sanitizeCellForApi() to each cell
 *
 * @param cells Array of cells to sanitize
 * @param logger Optional logger for warning about unknown properties
 * @returns Array of sanitized cells ready for API submission
 */
export function sanitizeCellsForApi(cells: Cell[], logger?: ApiSanitizationLogger): Cell[] {
  // First convert children to parent references
  const withParentRefs = convertChildrenToParent(cells);

  // Then sanitize each cell
  return withParentRefs.map(cell => sanitizeCellForApi(cell, logger));
}

/**
 * Normalize a cell's edge shape from legacy 'edge' to canonical 'flow'.
 * Use this when receiving cells from the server or during import.
 *
 * @param cell The cell to normalize
 * @returns Cell with normalized shape (edge → flow)
 */
export function normalizeEdgeShape<T extends { shape?: string }>(cell: T): T {
  if (cell.shape === 'edge') {
    return { ...cell, shape: CANONICAL_EDGE_SHAPE };
  }
  return cell;
}

/**
 * Normalize edge shapes for an array of cells.
 * Converts legacy 'edge' shape to canonical 'flow'.
 *
 * @param cells Array of cells to normalize
 * @returns Array of cells with normalized shapes
 */
export function normalizeCellShapes<T extends { shape?: string }>(cells: T[]): T[] {
  return cells.map(normalizeEdgeShape);
}
