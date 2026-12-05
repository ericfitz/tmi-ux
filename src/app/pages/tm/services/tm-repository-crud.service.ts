import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

import { calculateOffset } from '@app/shared/utils/pagination.util';
import type { components } from '@app/generated/api-types';

import { ThreatModelService } from './threat-model.service';
import { RepositoryFormResult } from './tm-dialog.service';
import { Repository, Metadata } from '../models/threat-model.model';

// SEM@ba9b79db6a4de74a7d4fb361c47c368342bdc317: type alias for the API repository input schema (pure)
type ApiRepositoryInput = components['schemas']['RepositoryInput'];

/** Repositories loaded for one page of the repositories sub-table. */
export interface RepositoriesPage {
  repositories: Repository[];
  total: number;
}

/**
 * Repository CRUD orchestration extracted from TmEditComponent. Owns the
 * form-value mapping and the ThreatModelService calls. Does NOT touch
 * repositoriesDataSource or pagination view state.
 */
@Injectable({ providedIn: 'root' })
// SEM@273bab474c740f41e9d130e66d12ffdd239e9ac9: orchestrate repository CRUD API calls for a threat model
export class TmRepositoryCrudService {
  // SEM@273bab474c740f41e9d130e66d12ffdd239e9ac9: inject ThreatModelService dependency
  constructor(private threatModelService: ThreatModelService) {}

  /** Map repository editor form values to a Partial<ApiRepositoryInput>. */
  // SEM@273bab474c740f41e9d130e66d12ffdd239e9ac9: convert repository form values to an API repository input payload (pure)
  buildRepositoryData(values: RepositoryFormResult): Partial<ApiRepositoryInput> {
    return {
      name: values.name,
      description: values.description || undefined,
      type: values.type,
      uri: values.uri,
      parameters: values.parameters,
      include_in_report: values.include_in_report,
    };
  }

  /**
   * Build a repository PUT body. The PUT replaces every writable field, so a
   * field left out is cleared or reset to its schema default. The editor result
   * is complete for name, description, type, uri and parameters (an emptied
   * value is omitted, which clears it); include_in_report and timmy_enabled come
   * from the editor when it carries them (including false) and from the
   * existing repository otherwise. `metadata` is not part of RepositoryInput:
   * the server keeps the stored set when a PUT omits it
   * (repository_store_gorm.go updates it only when non-nil).
   */
  // SEM@273bab474c740f41e9d130e66d12ffdd239e9ac9: build a full-replacement repository PUT body from form values and the existing repository (pure)
  buildRepositoryPutBody(
    existing: Repository,
    values: RepositoryFormResult,
  ): Partial<ApiRepositoryInput> {
    // Exhaustive: a writable field added to RepositoryInput fails compilation
    // here until it is handled, so the PUT can never silently clear it.
    const body = {
      name: values.name,
      description: values.description || undefined,
      type: values.type,
      uri: values.uri,
      parameters: values.parameters,
      include_in_report: values.include_in_report ?? existing.include_in_report,
      timmy_enabled: values.timmy_enabled ?? existing.timmy_enabled,
    } satisfies Record<keyof ApiRepositoryInput, unknown>;
    return body;
  }

  /** Load one page of repositories for a threat model. */
  // SEM@273bab474c740f41e9d130e66d12ffdd239e9ac9: fetch one page of repositories for a threat model (reads DB)
  loadRepositories(
    threatModelId: string,
    pageIndex: number,
    pageSize: number,
  ): Observable<RepositoriesPage> {
    const offset = calculateOffset(pageIndex, pageSize);
    return this.threatModelService
      .getRepositoriesForThreatModel(threatModelId, pageSize, offset)
      .pipe(
        map(response => ({
          repositories: response.repositories ?? [],
          total: response.total ?? 0,
        })),
      );
  }

  /** Create a repository from editor form values. */
  // SEM@273bab474c740f41e9d130e66d12ffdd239e9ac9: store a new repository for a threat model from form values (reads DB)
  createRepository(threatModelId: string, values: RepositoryFormResult): Observable<Repository> {
    return this.threatModelService.createRepository(
      threatModelId,
      this.buildRepositoryData(values),
    );
  }

  /** Update a repository from editor form values; emits the updated repository. */
  // SEM@273bab474c740f41e9d130e66d12ffdd239e9ac9: update an existing repository for a threat model from form values (reads DB)
  updateRepository(
    threatModelId: string,
    existing: Repository,
    values: RepositoryFormResult,
  ): Observable<Repository> {
    return this.threatModelService.updateRepository(
      threatModelId,
      existing.id,
      this.buildRepositoryPutBody(existing, values),
    );
  }

  /** Delete a repository; emits the success boolean. */
  // SEM@273bab474c740f41e9d130e66d12ffdd239e9ac9: delete a repository from a threat model by ID (reads DB)
  deleteRepository(threatModelId: string, repositoryId: string): Observable<boolean> {
    return this.threatModelService.deleteRepository(threatModelId, repositoryId);
  }

  /** Update a repository's metadata; emits the updated metadata array. */
  // SEM@273bab474c740f41e9d130e66d12ffdd239e9ac9: update metadata on a repository for a threat model (reads DB)
  updateRepositoryMetadata(
    threatModelId: string,
    repositoryId: string,
    metadata: Metadata[],
  ): Observable<Metadata[]> {
    return this.threatModelService.updateRepositoryMetadata(threatModelId, repositoryId, metadata);
  }
}
