import { Component, Inject, OnInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTable, MatTableDataSource } from '@angular/material/table';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { forkJoin, take } from 'rxjs';

import { isAlreadyReported, LoadLatestError } from '@app/shared/utils/http-error.utils';
import { LoggerService } from '../../../../core/services/logger.service';
import { DIALOG_IMPORTS, DATA_MATERIAL_IMPORTS } from '@app/shared/imports';
import { Asset, Threat } from '../../models/threat-model.model';
import type { components } from '@app/generated/api-types';
import {
  ThreatEditorDialogComponent,
  ThreatEditorDialogData,
  DiagramOption,
  CellOption,
} from '../threat-editor-dialog/threat-editor-dialog.component';
import { ThreatModelService } from '../../services/threat-model.service';
import { buildThreatPutBody } from '../../services/tm-threat-crud.service';
import { FrameworkService } from '../../../../shared/services/framework.service';
import { NotificationService } from '../../../../shared/services/notification.service';
import { FrameworkModel } from '../../../../shared/models/framework.model';
import { getFieldLabel } from '../../../../shared/utils/field-value-helpers';

type ApiThreatInput = components['schemas']['ThreatInput'];

export interface ThreatsDialogData {
  threats: Threat[];
  isReadOnly?: boolean;
  objectType?: string;
  objectName?: string;
  threatModelId?: string;
  diagramId?: string;
  diagramName?: string;
  diagrams?: DiagramOption[];
  cells?: CellOption[];
}

@Component({
  selector: 'app-threats-dialog',
  standalone: true,
  imports: [...DIALOG_IMPORTS, ...DATA_MATERIAL_IMPORTS, TranslocoModule],
  templateUrl: './threats-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./threats-dialog.component.scss'],
})
export class ThreatsDialogComponent implements OnInit {
  dataSource = new MatTableDataSource<Threat>([]);
  displayedColumns: string[] = ['severity', 'description', 'actions'];

  // Deliberately not sortable: deleteThreat() and the in-place row update below index
  // dataSource.data by the *rendered* row index, and MatTableDataSource sorts a separate
  // render copy — so those writes would hit the wrong row. See the same note in
  // permissions-dialog and metadata-dialog.
  @ViewChild('threatsTable') threatsTable!: MatTable<Threat>;

  constructor(
    public dialogRef: MatDialogRef<ThreatsDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: ThreatsDialogData,
    private logger: LoggerService,
    private dialog: MatDialog,
    private threatModelService: ThreatModelService,
    private frameworkService: FrameworkService,
    private translocoService: TranslocoService,
    private snackBar: MatSnackBar,
    private notificationService: NotificationService,
  ) {}

  ngOnInit(): void {
    this.dataSource.data = [...this.data.threats];
    if (this.data.isReadOnly) {
      this.displayedColumns = ['severity', 'description'];
    }
  }

  /**
   * Gets the severity label for display
   * @param severity The threat severity camelCase key
   * @returns Localized severity label
   */
  getSeverityLabel(severity: string | null): string {
    if (!severity) {
      return this.translocoService.translate('common.notSet');
    }
    return getFieldLabel(severity, 'threatEditor.threatSeverity', this.translocoService);
  }

  /**
   * Gets the severity color class for display
   * @param severity The threat severity camelCase key
   * @returns CSS class name for the severity
   */
  getSeverityClass(severity: string | null): string {
    return 'severity-' + (severity ?? 'none');
  }

  /**
   * Handles row click to open threat for editing
   * @param threat The threat to edit
   */
  onThreatRowClick(threat: Threat): void {
    if (this.data.isReadOnly) {
      return; // Don't allow editing in read-only mode
    }
    this.editThreat(threat);
  }

  /**
   * Opens threat for editing in the threat editor dialog
   * @param threat The threat to edit
   */
  editThreat(threat: Threat): void {
    if (!this.data.threatModelId) {
      this.logger.warn('Cannot edit threat: No threat model ID available');
      return;
    }

    this.logger.info('Opening threat editor for editing', { threatId: threat.id });

    // Load the threat model to get the framework information
    this.threatModelService
      .getThreatModelById(this.data.threatModelId)
      .pipe(take(1))
      .subscribe({
        next: threatModel => {
          const currentFrameworkName = threatModel.threat_model_framework;

          // Load frameworks to find the matching one
          this.frameworkService
            .loadAllFrameworks()
            .pipe(take(1))
            .subscribe({
              next: frameworks => {
                const framework = frameworks.find(f => f.name === currentFrameworkName);

                if (!framework) {
                  this.logger.warn('Framework not found for threat model', {
                    threatModelFramework: currentFrameworkName,
                    availableFrameworks: frameworks.map(f => f.name),
                  });
                } else {
                  this.logger.info('Using framework for threat editor', {
                    framework: framework.name,
                    frameworkThreatTypes: framework.threatTypes.map(tt => tt.name),
                  });
                }

                // Open the threat editor with framework information
                this.openThreatEditorDialog(threat, framework);
              },
              error: error => {
                this.notificationService.showRequestFailed(
                  'load',
                  'createThreatModel.framework',
                  'Failed to load frameworks for threat edit',
                  error,
                );
                // Fallback: open without framework
                this.openThreatEditorDialog(threat);
              },
            });
        },
        error: error => {
          this.logger.error('Failed to load threat model for edit', error);
          this.showError('threatEditor.openFailed');
        },
      });
  }

  /**
   * Opens the threat editor dialog with the provided data
   */
  private openThreatEditorDialog(threat: Threat, framework?: FrameworkModel): void {
    // The listed threat has no version and lacks fields and metadata (#1076), which a
    // save based on it would clear; edit the stored one.
    forkJoin({
      stored: this.threatModelService.getThreat(this.data.threatModelId!, threat.id),
      metadata: this.threatModelService.getThreatMetadata(this.data.threatModelId!, threat.id),
      assets: this.threatModelService.getAllAssetsForThreatModel(this.data.threatModelId!),
    })
      .pipe(take(1))
      .subscribe({
        next: ({ stored, metadata, assets }) =>
          this.openThreatEditorDialogWith({ ...stored, metadata }, assets, framework),
        error: error => {
          this.logger.error('Failed to load the stored threat or assets for edit', error);
          this.showError('threatEditor.openFailed');
        },
      });
  }

  /**
   * Opens the threat editor for a threat whose stored metadata is loaded
   */
  private openThreatEditorDialogWith(
    threat: Threat,
    assets: Asset[],
    framework?: FrameworkModel,
  ): void {
    const dialogData: ThreatEditorDialogData = {
      threat: threat,
      threatModelId: this.data.threatModelId!,
      mode: 'edit',
      diagramId: this.data.diagramId,
      cellId: threat.cell_id,
      diagrams: this.data.diagrams || [],
      cells: this.data.cells || [],
      assets: assets.map(a => ({ id: a.id, name: a.name, type: a.type })),
      framework: framework,
    };

    const dialogRef = this.dialog.open(ThreatEditorDialogComponent, {
      width: '650px',
      maxHeight: '90vh',
      panelClass: 'threat-editor-dialog-650',
      data: dialogData,
    });

    dialogRef.afterClosed().subscribe((result: Partial<Threat> | null) => {
      if (result) {
        this.logger.info('Threat editor closed with changes, updating threat');

        const updatedThreatData: Partial<ApiThreatInput> = {
          ...buildThreatPutBody(threat, result),
          metadata: result.metadata || threat.metadata || [],
        };

        // Update the threat via the API
        this.threatModelService
          .updateThreat(this.data.threatModelId!, threat.id, updatedThreatData, threat.version)
          .pipe(take(1))
          .subscribe({
            next: updatedThreat => {
              this.logger.info('Threat updated successfully', { threatId: threat.id });

              this.replaceThreat(updatedThreat);
            },
            error: error => {
              this.logger.error('Failed to update threat', error);
              if (error instanceof LoadLatestError) this.loadLatestThreat(threat.id);
              if (!isAlreadyReported(error)) this.showError('threatEditor.saveFailed');
            },
          });
      }
    });
  }

  /** Show the threat that someone else saved. */
  private loadLatestThreat(threatId: string): void {
    this.threatModelService
      .getThreat(this.data.threatModelId!, threatId)
      .pipe(take(1))
      .subscribe({
        next: threat => this.replaceThreat(threat),
        error: error => {
          this.logger.error('Failed to load the latest threat', error);
          if (!isAlreadyReported(error)) this.showError('threatEditor.openFailed');
        },
      });
  }

  /** Show this version of a listed threat. */
  private replaceThreat(threat: Threat): void {
    this.dataSource.data = this.dataSource.data.map(t => (t.id === threat.id ? threat : t));
  }

  private showError(key: string): void {
    this.snackBar.open(
      this.translocoService.translate(key),
      this.translocoService.translate('common.close'),
      { duration: 5000 },
    );
  }

  /**
   * Deletes a threat from the list
   * @param index The index of the threat to delete
   */
  deleteThreat(index: number): void {
    if (index >= 0 && index < this.dataSource.data.length) {
      const newData = [...this.dataSource.data];
      newData.splice(index, 1);
      this.dataSource.data = newData;
    }
  }

  /**
   * Opens the threat editor to add a new threat
   */
  addThreat(): void {
    // Close this dialog and signal that we want to open the threat editor
    this.dialogRef.close({ action: 'openThreatEditor' });
  }

  /**
   * Closes the dialog without saving (cancel)
   */
  close(): void {
    this.dialogRef.close();
  }

  /**
   * Gets the tabindex for the add button
   * @returns The tabindex value after all delete buttons
   */
  getAddButtonTabIndex(): number {
    return this.dataSource.data.length + 1;
  }

  /**
   * Gets the tabindex for the close button
   * @returns The tabindex value after the add button
   */
  getCloseButtonTabIndex(): number {
    return this.dataSource.data.length + 2;
  }
}
