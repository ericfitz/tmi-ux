import type { components } from '@app/generated/api-types';

type Schemas = components['schemas'];
type ApiMetadata = Schemas['Metadata'];
type ApiCvssScore = Schemas['CVSSScore'];
type ApiColorPaletteEntry = Schemas['ColorPaletteEntry'];
type ApiAuthorization = Schemas['Authorization'];
type ApiRepositoryParameters = NonNullable<Schemas['RepositoryInput']['parameters']>;
type ApiDiagramImage = NonNullable<Schemas['DfdDiagramInput']['image']>;

/**
 * Key sets of the nested objects the API schema closes (additionalProperties: false).
 * Each is checked against the generated type, so a schema change fails compilation here
 * until the key set is updated.
 */
const METADATA_KEYS = { key: true, value: true } as const satisfies Record<keyof ApiMetadata, true>;
const CVSS_KEYS = { vector: true, score: true } as const satisfies Record<keyof ApiCvssScore, true>;
const COLOR_PALETTE_ENTRY_KEYS = { position: true, color: true } as const satisfies Record<
  keyof ApiColorPaletteEntry,
  true
>;
/** display_name is derived by the server from the principal, so it is not submitted. */
const AUTHORIZATION_KEYS = {
  principal_type: true,
  provider: true,
  provider_id: true,
  email: true,
  role: true,
} as const satisfies Record<Exclude<keyof ApiAuthorization, 'display_name'>, true>;
const REPOSITORY_PARAMETER_KEYS = {
  refType: true,
  refValue: true,
  subPath: true,
} as const satisfies Record<keyof ApiRepositoryParameters, true>;
const DIAGRAM_IMAGE_KEYS = { svg: true, update_vector: true } as const satisfies Record<
  keyof ApiDiagramImage,
  true
>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pick(source: Record<string, unknown>, allowed: object): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(allowed)) {
    if (source[key] !== undefined) {
      result[key] = source[key];
    }
  }
  return result;
}

function pickObject(value: unknown, allowed: object): Record<string, unknown> | undefined {
  return isPlainObject(value) ? pick(value, allowed) : undefined;
}

function pickObjectList(value: unknown, allowed: object): Record<string, unknown>[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.filter(isPlainObject).map(item => pick(item, allowed));
}

/**
 * Filter metadata entries to {key, value}; a non-array yields undefined. Entries with an
 * empty value are dropped: the schema requires minLength 1 and one rejects the request.
 */
export function filterMetadataList(value: unknown): ApiMetadata[] | undefined {
  return pickObjectList(value, METADATA_KEYS)?.filter(item => item['value'] !== '') as
    ApiMetadata[] | undefined;
}

/** Filter CVSS entries to {vector, score}; a non-array yields undefined. */
export function filterCvssList(value: unknown): ApiCvssScore[] | undefined {
  return pickObjectList(value, CVSS_KEYS) as ApiCvssScore[] | undefined;
}

/** Filter palette entries to {position, color}; a non-array yields undefined. */
export function filterColorPalette(value: unknown): ApiColorPaletteEntry[] | undefined {
  return pickObjectList(value, COLOR_PALETTE_ENTRY_KEYS) as ApiColorPaletteEntry[] | undefined;
}

/** Filter authorization entries to the writable Authorization keys; a non-array yields undefined. */
export function filterAuthorizationList(value: unknown): ApiAuthorization[] | undefined {
  return pickObjectList(value, AUTHORIZATION_KEYS) as ApiAuthorization[] | undefined;
}

/** Filter repository parameters to {refType, refValue, subPath}; a non-object yields undefined. */
export function filterRepositoryParameters(value: unknown): ApiRepositoryParameters | undefined {
  return pickObject(value, REPOSITORY_PARAMETER_KEYS) as ApiRepositoryParameters | undefined;
}

/** Filter a diagram image to {svg, update_vector}; a non-object yields undefined. */
export function filterDiagramImage(value: unknown): ApiDiagramImage | undefined {
  return pickObject(value, DIAGRAM_IMAGE_KEYS);
}
