import { Injectable } from '@angular/core';
import type { Metadata, User } from '../../models/threat-model.model';
import { LoggerService } from '../../../../core/services/logger.service';
import {
  sanitizeCellsForApi,
  sanitizeCellForApi,
} from '../../../dfd/utils/cell-property-filter.util';
import type { Cell } from '../../../../core/types/websocket-message.types';
import type { components } from '@app/generated/api-types';
import {
  filterAuthorizationList,
  filterCellNestedObjects,
  filterColorPalette,
  filterCvssList,
  filterDiagramImage,
  filterMetadataList,
  filterRepositoryParameters,
} from './api-shape-filters';

// SEM@ba9b79db6a4de74a7d4fb361c47c368342bdc317: type alias for the API ThreatModelInput schema (pure)
type ApiThreatModelInput = components['schemas']['ThreatModelInput'];
// SEM@ba9b79db6a4de74a7d4fb361c47c368342bdc317: type alias for the API ThreatInput schema (pure)
type ApiThreatInput = components['schemas']['ThreatInput'];
// SEM@ba9b79db6a4de74a7d4fb361c47c368342bdc317: type alias for the API AssetInput schema (pure)
type ApiAssetInput = components['schemas']['AssetInput'];
// SEM@ba9b79db6a4de74a7d4fb361c47c368342bdc317: type alias for the API NoteInput schema (pure)
type ApiNoteInput = components['schemas']['NoteInput'];
// SEM@ba9b79db6a4de74a7d4fb361c47c368342bdc317: type alias for the API DocumentInput schema (pure)
type ApiDocumentInput = components['schemas']['DocumentInput'];
// SEM@ba9b79db6a4de74a7d4fb361c47c368342bdc317: type alias for the API RepositoryInput schema (pure)
type ApiRepositoryInput = components['schemas']['RepositoryInput'];
// SEM@ba9b79db6a4de74a7d4fb361c47c368342bdc317: type alias for the API CreateDiagramRequest schema (pure)
type ApiCreateDiagramRequest = components['schemas']['CreateDiagramRequest'];
type ApiDiagramImage = NonNullable<components['schemas']['DfdDiagramInput']['image']>;
type ApiColorPaletteEntry = components['schemas']['ColorPaletteEntry'];
/**
 * Owner as submitted to the API: the fields the server derives are optional, because
 * the client omits them when it has no value the schema would accept.
 */
type ApiOwner = Omit<User, 'email' | 'display_name'> & { email?: string; display_name?: string };

/**
 * Service for filtering read-only fields from objects before sending to the server.
 * Based on the OpenAPI specification, these fields are server-managed and should not
 * be included in POST/PUT/PATCH requests.
 */
@Injectable({
  providedIn: 'root',
})
// SEM@ba9b79db6a4de74a7d4fb361c47c368342bdc317: filter server-managed read-only fields from API request payloads before submission (pure)
export class ReadonlyFieldFilterService {
  // SEM@a91514ef0d60c68d539e3d6ba9a8e2fdd27bc815: inject logger dependency (pure)
  constructor(private readonly _logger: LoggerService) {}

  /**
   * Read-only fields on Authorization that should be stripped before POST/PUT/PATCH.
   * display_name is populated by the server based on the principal identity.
   * @see components['schemas']['Authorization'] in @app/generated/api-types
   */
  private readonly _authorizationReadOnlyFields = ['display_name'] as const;

  /**
   * Owner fields the server derives from provider + provider_id, and which the API
   * schema will not accept empty: User.email must match the email pattern and
   * display_name has minLength 1. The UI has neither for a principal the user has
   * only just typed, so an empty one is dropped rather than submitted.
   * @see components['schemas']['User'] in @app/generated/api-types
   */
  private readonly _ownerServerDerivedFields = ['email', 'display_name'] as const;

  /**
   * Constructs a typed ApiThreatModelInput from the input data, picking only
   * allowed fields. Metadata is extracted separately for the metadata endpoint.
   */
  // SEM@5e45ee715126061060ab5a5b0de9079ec7ee3414: filter raw data to allowed threat model fields, extracting metadata separately (pure)
  filterThreatModel(data: Record<string, unknown>): {
    filtered: ApiThreatModelInput;
    metadata: Metadata[] | undefined;
  } {
    const metadata = filterMetadataList(data['metadata']);

    const filtered: ApiThreatModelInput = {
      name: data['name'] as string,
      is_confidential: (data['is_confidential'] as boolean) ?? false,
    };

    if (data['description'] != null) filtered.description = data['description'] as string;
    if (data['threat_model_framework'] != null)
      filtered.threat_model_framework = data[
        'threat_model_framework'
      ] as ApiThreatModelInput['threat_model_framework'];
    const authorization = filterAuthorizationList(data['authorization']);
    if (authorization) filtered.authorization = authorization;
    if (data['issue_uri'] != null) filtered.issue_uri = data['issue_uri'] as string;

    return { filtered, metadata };
  }

  /**
   * Constructs a typed ApiThreatInput from the input data, picking only
   * allowed fields. Metadata is extracted separately for the metadata endpoint.
   */
  // SEM@5e45ee715126061060ab5a5b0de9079ec7ee3414: filter a threat object to only API-writable fields, split out metadata (pure)
  filterThreat(data: Record<string, unknown>): {
    filtered: ApiThreatInput;
    metadata: Metadata[] | undefined;
  } {
    const metadata = filterMetadataList(data['metadata']);

    const filtered: ApiThreatInput = {
      name: data['name'] as string,
      threat_type: (data['threat_type'] as string[]) ?? [],
      include_in_report: (data['include_in_report'] as boolean) ?? true,
      timmy_enabled: (data['timmy_enabled'] as boolean) ?? true,
    };

    if (data['description'] != null) filtered.description = data['description'] as string;
    if (data['mitigation'] != null) filtered.mitigation = data['mitigation'] as string;
    if (data['diagram_id'] != null) filtered.diagram_id = data['diagram_id'] as string;
    if (data['cell_id'] != null) filtered.cell_id = data['cell_id'] as string;
    if (data['severity'] != null) filtered.severity = data['severity'] as string;
    if (data['score'] != null) filtered.score = data['score'] as number;
    if (data['priority'] != null) filtered.priority = data['priority'] as string;
    if (data['mitigated'] != null) filtered.mitigated = data['mitigated'] as boolean;
    if (data['status'] != null) filtered.status = data['status'] as string;
    if (data['issue_uri'] != null) filtered.issue_uri = data['issue_uri'] as string;
    if (data['asset_id'] != null) filtered.asset_id = data['asset_id'] as string;
    if (data['cwe_id'] != null) filtered.cwe_id = data['cwe_id'] as string[];
    const cvss = filterCvssList(data['cvss']);
    if (cvss) filtered.cvss = cvss;

    return { filtered, metadata };
  }

  /**
   * Constructs a typed ApiCreateDiagramRequest from the input data.
   * Extracts fields that belong in the subsequent PUT
   * (DfdDiagramInput) for separate handling.
   */
  // SEM@5e45ee715126061060ab5a5b0de9079ec7ee3414: filter a diagram object to CreateDiagramRequest fields, extract deferred fields (pure)
  filterDiagram(data: Record<string, unknown>): {
    filtered: ApiCreateDiagramRequest;
    metadata: Metadata[] | undefined;
    cells: unknown[] | undefined;
    description: string | undefined;
    includeInReport: boolean | undefined;
    image: ApiDiagramImage | undefined;
    colorPalette: ApiColorPaletteEntry[] | undefined;
    timmyEnabled: boolean | undefined;
  } {
    const metadata = filterMetadataList(data['metadata']);
    const cells = data['cells'] as unknown[] | undefined;
    const description = data['description'] as string | undefined;
    const includeInReport = data['include_in_report'] as boolean | undefined;
    const image = filterDiagramImage(data['image']);
    const colorPalette = filterColorPalette(data['color_palette']);
    const timmyEnabled = data['timmy_enabled'] as boolean | undefined;

    // Allow-list: only pass fields accepted by CreateDiagramRequest
    const filtered: ApiCreateDiagramRequest = {
      name: data['name'] as string,
      type: (data['type'] as ApiCreateDiagramRequest['type']) ?? 'DFD-1.0.0',
    };

    return {
      filtered,
      metadata,
      cells,
      description,
      includeInReport,
      image,
      colorPalette,
      timmyEnabled,
    };
  }

  /**
   * Constructs a typed ApiNoteInput from the input data, picking only
   * allowed fields. Metadata is extracted separately for the metadata endpoint.
   */
  // SEM@5e45ee715126061060ab5a5b0de9079ec7ee3414: filter a note object to only API-writable fields, split out metadata (pure)
  filterNote(data: Record<string, unknown>): {
    filtered: ApiNoteInput;
    metadata: Metadata[] | undefined;
  } {
    const metadata = filterMetadataList(data['metadata']);

    const filtered: ApiNoteInput = {
      name: data['name'] as string,
      content: (data['content'] as string) ?? '',
      include_in_report: (data['include_in_report'] as boolean) ?? true,
      timmy_enabled: (data['timmy_enabled'] as boolean) ?? true,
    };

    if (data['description'] != null) filtered.description = data['description'] as string;

    return { filtered, metadata };
  }

  /**
   * Constructs a typed ApiAssetInput from the input data, picking only
   * allowed fields. Metadata is extracted separately for the metadata endpoint.
   */
  // SEM@5e45ee715126061060ab5a5b0de9079ec7ee3414: filter an asset object to only API-writable fields, split out metadata (pure)
  filterAsset(data: Record<string, unknown>): {
    filtered: ApiAssetInput;
    metadata: Metadata[] | undefined;
  } {
    const metadata = filterMetadataList(data['metadata']);

    const filtered: ApiAssetInput = {
      name: data['name'] as string,
      type: (data['type'] as ApiAssetInput['type']) ?? 'data',
      include_in_report: (data['include_in_report'] as boolean) ?? true,
      timmy_enabled: (data['timmy_enabled'] as boolean) ?? true,
    };

    if (data['description'] != null) filtered.description = data['description'] as string;
    if (data['criticality'] != null) filtered.criticality = data['criticality'] as string;
    if (data['classification'] != null)
      filtered.classification = data['classification'] as string[];
    if (data['sensitivity'] != null) filtered.sensitivity = data['sensitivity'] as string;

    return { filtered, metadata };
  }

  /**
   * Constructs a typed ApiDocumentInput from the input data, picking only
   * allowed fields. Metadata is extracted separately for the metadata endpoint.
   */
  // SEM@5e45ee715126061060ab5a5b0de9079ec7ee3414: filter a document object to only API-writable fields, split out metadata (pure)
  filterDocument(data: Record<string, unknown>): {
    filtered: ApiDocumentInput;
    metadata: Metadata[] | undefined;
  } {
    const metadata = filterMetadataList(data['metadata']);

    const filtered: ApiDocumentInput = {
      name: data['name'] as string,
      uri: (data['uri'] as string) ?? '',
      include_in_report: (data['include_in_report'] as boolean) ?? true,
      timmy_enabled: (data['timmy_enabled'] as boolean) ?? true,
    };

    if (data['description'] != null) filtered.description = data['description'] as string;

    return { filtered, metadata };
  }

  /**
   * Constructs a typed ApiRepositoryInput from the input data, picking only
   * allowed fields. Metadata is extracted separately for the metadata endpoint.
   */
  // SEM@5e45ee715126061060ab5a5b0de9079ec7ee3414: filter a repository object to only API-writable fields, split out metadata (pure)
  filterRepository(data: Record<string, unknown>): {
    filtered: ApiRepositoryInput;
    metadata: Metadata[] | undefined;
  } {
    const metadata = filterMetadataList(data['metadata']);

    const filtered: ApiRepositoryInput = {
      uri: (data['uri'] as string) ?? '',
      include_in_report: (data['include_in_report'] as boolean) ?? true,
      timmy_enabled: (data['timmy_enabled'] as boolean) ?? true,
    };

    if (data['name'] != null) filtered.name = data['name'] as string;
    if (data['description'] != null) filtered.description = data['description'] as string;
    if (data['type'] != null) filtered.type = data['type'] as ApiRepositoryInput['type'];
    const parameters = filterRepositoryParameters(data['parameters']);
    if (parameters) filtered.parameters = parameters;

    return { filtered, metadata };
  }

  /**
   * Filters read-only fields from an Authorization object.
   * Removes display_name which is a server-managed field.
   *
   * @param authorization The authorization object to filter
   * @returns Filtered authorization object ready for API submission
   */
  // SEM@e6f1f6d3e3dcf79489800b4db20b247e10a3b305: strip server-managed read-only fields from an authorization object (pure)
  filterAuthorization(authorization: Record<string, unknown>): Record<string, unknown> {
    return this._filterFields(authorization, this._authorizationReadOnlyFields);
  }

  /**
   * Strips owner fields the server derives, when the UI has no value for them.
   *
   * Sending `email: ''` is rejected outright (500, "email: failed to pass regex
   * validation"), which discards the whole permissions PATCH along with it. The
   * server resolves the account from provider + provider_id and fills both fields in.
   *
   * @param owner The owner object to filter
   * @returns Owner object ready for API submission
   */
  // SEM@e6f1f6d3e3dcf79489800b4db20b247e10a3b305: drop empty server-derived identity fields from an owner object (pure)
  filterOwner(owner: User): ApiOwner {
    const filtered: ApiOwner = { ...owner };

    for (const field of this._ownerServerDerivedFields) {
      const value = filtered[field];
      if (typeof value !== 'string' || value.trim() === '') {
        delete filtered[field];
      }
    }

    return filtered;
  }

  /**
   * Filters an array of authorization objects.
   *
   * @param authorizations Array of authorizations to filter
   * @returns Array of filtered authorizations
   */
  // SEM@e6f1f6d3e3dcf79489800b4db20b247e10a3b305: strip server-managed read-only fields from an array of authorization objects (pure)
  filterAuthorizations(authorizations: unknown[]): unknown[] {
    return authorizations.map(auth => {
      if (typeof auth === 'object' && auth !== null) {
        return this.filterAuthorization(auth as Record<string, unknown>);
      }
      return auth;
    });
  }

  /**
   * Filters cell-specific fields to match API schema requirements.
   *
   * Uses the centralized cell-property-filter utility which:
   * - Removes known-transient properties (tools, children, visible, zIndex, markup, etc.)
   * - Filters attrs to match NodeAttrs/EdgeAttrs schema
   * - Warns about unknown properties being removed
   * - Ensures edge shape is set correctly for discriminator
   *
   * @param cell The cell object to filter
   * @returns Filtered cell object ready for API submission
   */
  // SEM@18b5b056436f5b56f58815b0bb5bfe9b18b41346: filter a diagram cell to API schema-compliant fields for submission (pure)
  filterCell(cell: Record<string, unknown>): Record<string, unknown> {
    return filterCellNestedObjects(sanitizeCellForApi(cell as Cell, this._logger));
  }

  /**
   * Filters an array of cells, applying API schema compliance filtering to each.
   *
   * This method:
   * - Converts 'children' arrays to 'parent' references on child cells
   * - Filters each cell to match the OpenAPI Cell/Node/Edge schemas
   * - Logs warnings for unknown properties being removed
   *
   * @param cells Array of cells to filter
   * @returns Array of filtered cells ready for API submission
   */
  // SEM@a91514ef0d60c68d539e3d6ba9a8e2fdd27bc815: filter an array of diagram cells to API schema-compliant fields (pure)
  filterCells(cells: unknown[]): unknown[] {
    // Filter out non-object cells and cast to Cell[]
    const validCells = cells.filter(
      (cell): cell is Cell => typeof cell === 'object' && cell !== null,
    );

    return sanitizeCellsForApi(validCells, this._logger).map(cell => filterCellNestedObjects(cell));
  }

  /**
   * Generic field filtering helper (block-list)
   */
  // SEM@6a4147f1cdd39d730dcaa36b63b6eb46b181e330: remove a block-listed set of field names from an object (pure)
  private _filterFields(
    data: Record<string, unknown>,
    fieldsToRemove: readonly string[],
  ): Record<string, unknown> {
    const filtered: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(data)) {
      if (!fieldsToRemove.includes(key)) {
        filtered[key] = value;
      }
    }

    return filtered;
  }
}
