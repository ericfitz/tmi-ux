import { Observable } from 'rxjs';
import { ThreatModel } from '../../models/threat-model.model';

/**
 * Data passed to the ExportDialogComponent when opened.
 */
export interface ExportDialogData {
  /** Display name of the threat model being exported */
  threatModelName: string;
  /** Observable that fetches the full threat model data for export */
  fetchObservable: Observable<ThreatModel>;
}

/** Part of a threat model did not load, so there is nothing complete to export. */
export class ExportLoadError extends Error {
  constructor(
    /** Translation key of what did not load */
    readonly itemKey: string,
    override readonly cause: unknown,
  ) {
    super(`Export could not load ${itemKey}`);
  }
}

/**
 * Result returned when the export dialog closes.
 * Undefined if the user cancelled.
 */
export interface ExportDialogResult {
  /** The prepared JSON blob ready for download */
  blob: Blob;
  /** The suggested filename */
  filename: string;
}
