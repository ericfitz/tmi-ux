import {
  Component,
  Inject,
  OnInit,
  OnDestroy,
  ViewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatTable, MatTableDataSource } from '@angular/material/table';
import { TranslocoModule } from '@jsverse/transloco';
import { Subscription } from 'rxjs';

import {
  DIALOG_IMPORTS,
  DATA_MATERIAL_IMPORTS,
  ScrollIndicatorDirective,
} from '@app/shared/imports';
import { Metadata } from '../../models/threat-model.model';

export interface MetadataDialogData {
  metadata: Metadata[];
  isReadOnly?: boolean;
  objectType?: string;
  objectName?: string;
}

/** The characters the API allows in a metadata key (`Metadata.key` in the OpenAPI spec). */
const METADATA_KEY_PATTERN = /^[a-zA-Z0-9_./:-]+$/;
const MAX_METADATA_KEY_LENGTH = 256;
const MAX_METADATA_VALUE_LENGTH = 1024;

@Component({
  selector: 'app-metadata-dialog',
  standalone: true,
  imports: [...DIALOG_IMPORTS, ...DATA_MATERIAL_IMPORTS, TranslocoModule, ScrollIndicatorDirective],
  templateUrl: './metadata-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      .metadata-dialog {
        width: 100%;
        max-width: 90vw;
        min-width: 500px;
      }

      .dialog-subtitle {
        font-size: 14px;
        font-weight: 400;
        color: var(--color-text-secondary);
        margin: -12px 24px 4px 24px;
        padding: 0;
        line-height: 1.4;
      }

      .metadata-content {
        min-height: 200px;
        max-height: 60vh;
        overflow-y: auto;
        overflow-x: hidden;
      }

      .table-container {
        margin: 4px 0;
        width: 100%;
        overflow-x: auto;
      }

      .metadata-table {
        width: 100%;
        min-width: 400px;
      }

      /* Ensure table rows are compact */
      .metadata-table .mat-mdc-row,
      .metadata-table .mat-mdc-header-row {
        height: auto !important;
        min-height: auto !important;
      }

      .table-field {
        width: 100%;
        min-width: 120px;
        margin: 0 !important;
      }

      /* Override Material form field heights aggressively with ng-deep */
      ::ng-deep .metadata-table .table-field.mat-mdc-form-field {
        height: 28px !important;
        min-height: 28px !important;
        max-height: 28px !important;
      }

      ::ng-deep .metadata-table .table-field .mat-mdc-form-field-wrapper {
        height: 28px !important;
        min-height: 28px !important;
        max-height: 28px !important;
        padding: 0 !important;
      }

      .table-field .mat-mdc-form-field-wrapper {
        padding: 0 !important;
        margin: 0 !important;
        height: 32px !important;
      }

      /* Target all wrapper elements aggressively with ng-deep */
      ::ng-deep .metadata-table .table-field .mat-mdc-text-field-wrapper {
        padding: 0 4px !important;
        margin: 0 !important;
        height: 28px !important;
        min-height: 28px !important;
        max-height: 28px !important;
      }

      ::ng-deep .metadata-table .table-field .mat-mdc-form-field-flex {
        padding: 0 !important;
        margin: 0 !important;
        height: 28px !important;
        min-height: 28px !important;
        max-height: 28px !important;
        align-items: center !important;
      }

      .table-field .mat-mdc-form-field-subscript-wrapper {
        height: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        display: none !important;
        line-height: 0 !important;
      }

      ::ng-deep .metadata-table .table-field .mat-mdc-form-field-infix {
        min-height: 24px !important;
        height: 24px !important;
        max-height: 24px !important;
        padding: 0 4px !important;
        display: flex !important;
        align-items: center !important;
      }

      /* Input element itself - minimize all spacing around text */
      ::ng-deep .metadata-table .table-field input.mat-mdc-input-element {
        padding: 0 !important;
        margin: 0 !important;
        height: 20px !important;
        max-height: 20px !important;
        line-height: 20px !important;
        border: none !important;
        outline: none !important;
        box-shadow: none !important;
      }

      .table-field input {
        font-size: 14px;
        vertical-align: top !important;
      }

      /* Remove any default Material outline styling that adds space */
      .table-field .mdc-notched-outline {
        border: 1px solid rgba(0, 0, 0, 0.38) !important;
      }

      .table-field .mdc-notched-outline__leading,
      .table-field .mdc-notched-outline__notch,
      .table-field .mdc-notched-outline__trailing {
        border-top: 1px solid rgba(0, 0, 0, 0.38) !important;
        border-bottom: 1px solid rgba(0, 0, 0, 0.38) !important;
        margin: 0 !important;
        padding: 0 !important;
      }

      /* Make key and value columns equal width */
      .mat-column-key,
      .mat-column-value {
        flex: 1;
        min-width: 150px;
      }

      /* Make actions column wider */
      .mat-column-actions {
        width: 100px;
        max-width: 100px;
        text-align: center;
      }

      .mat-column-actions .mat-mdc-icon-button {
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        height: 28px !important;
        width: 28px !important;
        transform: translateY(-2px) !important;
        margin: 0 auto !important;
        padding: 0 !important;
      }

      .mat-mdc-cell,
      .mat-mdc-header-cell {
        vertical-align: middle;
      }

      .mat-mdc-cell {
        height: 34px !important;
        padding: 1px 4px !important;
        vertical-align: middle !important;
        border-bottom: 1px solid var(--theme-divider) !important;
      }

      .mat-mdc-header-cell {
        height: 32px !important;
        padding: 2px 4px !important;
        vertical-align: middle !important;
        border-bottom: 1px solid var(--theme-divider) !important;
      }

      .invalid-key {
        color: var(--color-error);
        text-decoration: underline wavy;
      }

      .key-error {
        color: var(--color-error);
        padding: 8px 24px 0;
        margin: 0;
      }

      .no-items-message {
        text-align: center;
        color: var(--color-text-secondary);
        padding: 16px;
        font-style: italic;
      }

      mat-dialog-actions {
        padding: 16px 24px;
        margin: 0;
        flex-wrap: wrap;
        gap: 8px;
      }

      /* Responsive adjustments */
      @media (max-width: 768px) {
        .metadata-dialog {
          min-width: 320px;
          max-width: 95vw;
        }

        .metadata-table {
          min-width: 320px;
        }

        .table-field {
          min-width: 80px;
        }

        .mat-column-key,
        .mat-column-value {
          min-width: 120px;
        }

        .mat-column-actions {
          width: 80px;
          max-width: 80px;
        }
      }
    `,
  ],
})
export class MetadataDialogComponent implements OnInit, OnDestroy {
  dataSource = new MatTableDataSource<Metadata>([]);
  displayedColumns: string[] = [];
  readonly maxKeyLength = MAX_METADATA_KEY_LENGTH;
  readonly maxValueLength = MAX_METADATA_VALUE_LENGTH;

  // Deliberately not sortable: deleteItem() indexes dataSource.data by the *rendered*
  // row index, and MatTableDataSource sorts a separate render copy — so a delete would
  // remove the wrong row. This is a small editable form grid, not a data table.
  @ViewChild('metadataTable') metadataTable!: MatTable<Metadata>;

  private _subscriptions: Subscription = new Subscription();

  constructor(
    public dialogRef: MatDialogRef<MetadataDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: MetadataDialogData,
  ) {}

  ngOnInit(): void {
    this.dataSource.data = [...this.data.metadata];
    this.displayedColumns = this.data.isReadOnly ? ['key', 'value'] : ['key', 'value', 'actions'];
  }

  ngOnDestroy(): void {
    this._subscriptions.unsubscribe();
  }

  /**
   * Gets filtered metadata - removes empty entries and validates
   * @returns Valid metadata entries (both key and value must be non-empty), keys trimmed
   */
  private getValidMetadata(): Metadata[] {
    return this.dataSource.data
      .filter(item => this.isSaved(item))
      .map(item => ({ ...item, key: item.key.trim() }));
  }

  private isSaved(item: Metadata): boolean {
    return !!item.key?.trim() && !!item.value?.trim();
  }

  /** Whether an entry would be saved with a key the API refuses. */
  isInvalidKey(item: Metadata): boolean {
    return this.isSaved(item) && !METADATA_KEY_PATTERN.test(item.key.trim());
  }

  hasInvalidKey(): boolean {
    return this.dataSource.data.some(item => this.isInvalidKey(item));
  }

  /**
   * Adds a new metadata item to the list
   */
  addItem(): void {
    const newData = [
      ...this.dataSource.data,
      {
        key: '',
        value: '',
      },
    ];
    this.dataSource.data = newData;
  }

  /**
   * Deletes a metadata item from the list
   * @param index The index of the metadata item to delete
   */
  deleteItem(index: number): void {
    if (index >= 0 && index < this.dataSource.data.length) {
      const newData = [...this.dataSource.data];
      newData.splice(index, 1);
      this.dataSource.data = newData;
    }
  }

  /**
   * Saves the metadata and closes the dialog
   * Only saves valid metadata entries (non-empty key and value pairs)
   */
  save(): void {
    if (this.hasInvalidKey()) return;
    const validMetadata = this.getValidMetadata();
    this.dialogRef.close(validMetadata);
  }

  /**
   * Closes the dialog without saving (cancel)
   */
  cancel(): void {
    this.dialogRef.close();
  }

  /**
   * Gets the tabindex for the add button
   * @returns The tabindex value after all table rows
   */
  getAddButtonTabIndex(): number {
    return this.dataSource.data.length * 3 + 1;
  }

  /**
   * Gets the tabindex for the cancel button
   * @returns The tabindex value after the add button
   */
  getCancelButtonTabIndex(): number {
    return this.dataSource.data.length * 3 + 2;
  }

  /**
   * Gets the tabindex for the save button
   * @returns The tabindex value after the cancel button
   */
  getSaveButtonTabIndex(): number {
    return this.dataSource.data.length * 3 + 3;
  }
}
