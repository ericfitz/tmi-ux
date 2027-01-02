import {
  Component,
  DestroyRef,
  OnDestroy,
  OnInit,
  Optional,
  ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog } from '@angular/material/dialog';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { forkJoin, identity, MonoTypeOperatorFunction, Subscription } from 'rxjs';
import { distinctUntilChanged, skip, startWith } from 'rxjs/operators';

import {
  COMMON_IMPORTS,
  CORE_MATERIAL_IMPORTS,
  FORM_MATERIAL_IMPORTS,
  DATA_MATERIAL_IMPORTS,
  FEEDBACK_MATERIAL_IMPORTS,
  UrlDropZoneDirective,
} from '@app/shared/imports';

import { isAlreadyReported, LoadLatestError } from '@app/shared/utils/http-error.utils';
import { LoggerService } from '../../../../core/services/logger.service';
import { LanguageService } from '../../../../i18n/language.service';
import { ThreatModelService } from '../../services/threat-model.service';
import { ThreatModelAuthorizationService } from '../../services/threat-model-authorization.service';
import { CellDataExtractionService } from '../../../../shared/services/cell-data-extraction.service';
import { FrameworkService } from '../../../../shared/services/framework.service';
import {
  CVSSScore,
  Metadata,
  SSVCScore,
  Threat,
  ThreatModel,
} from '../../models/threat-model.model';
import { Diagram } from '../../models/diagram.model';
import type { components } from '@app/generated/api-types';
import { FrameworkModel, ThreatTypeModel } from '../../../../shared/models/framework.model';

type ApiThreatInput = components['schemas']['ThreatInput'];
import {
  FieldOption,
  getFieldOptions,
  migrateFieldValue,
} from '../../../../shared/utils/field-value-helpers';
import {
  DiagramOption,
  CellOption,
  AssetOption,
} from '../threat-editor-dialog/threat-editor-dialog.component';
import {
  MetadataDialogComponent,
  MetadataDialogData,
} from '../metadata-dialog/metadata-dialog.component';
import {
  InvokeAddonDialogComponent,
  InvokeAddonDialogData,
  InvokeAddonDialogResult,
} from '../invoke-addon-dialog/invoke-addon-dialog.component';
import { CvssCalculatorDialogComponent } from '../cvss-calculator-dialog/cvss-calculator-dialog.component';
import {
  CvssCalculatorDialogResult,
  CvssVersion,
} from '../cvss-calculator-dialog/cvss-calculator-dialog.types';
import { SsvcCalculatorDialogComponent } from '../ssvc-calculator-dialog/ssvc-calculator-dialog.component';
import { SsvcCalculatorDialogResult } from '../ssvc-calculator-dialog/ssvc-calculator-dialog.types';
import { CwePickerDialogComponent } from '../cwe-picker-dialog/cwe-picker-dialog.component';
import { CwePickerDialogResult } from '../cwe-picker-dialog/cwe-picker-dialog.types';
import { FrameworkMappingPickerDialogComponent } from '../framework-mapping-picker-dialog/framework-mapping-picker-dialog.component';
import { FrameworkMappingPickerDialogResult } from '../framework-mapping-picker-dialog/framework-mapping-picker-dialog.types';
import { isValidUrl } from '../../../../shared/utils/url.util';
import { AddonService } from '../../../../core/services/addon.service';
import { Addon } from '../../../../types/addon.types';
import { CweService } from '../../../../shared/services/cwe.service';
import {
  DeleteConfirmationDialogComponent,
  DeleteConfirmationDialogData,
  DeleteConfirmationDialogResult,
} from '@app/shared/components/delete-confirmation-dialog/delete-confirmation-dialog.component';

/**
 * Interface for threat form values
 */
interface ThreatFormValues {
  name: string;
  description: string;
  severity: string | null;
  threat_type: string[];
  asset_id?: string;
  diagram_id?: string;
  cell_id?: string;
  score?: number;
  priority?: string | null;
  mitigated?: boolean;
  status?: string | null;
  mitigation?: string;
  issue_uri?: string;
  include_in_report?: boolean;
  timmy_enabled?: boolean;
  cwe_id: string[];
  cvss: CVSSScore[];
  ssvc: SSVCScore | null;
}

/**
 * Full-page component for viewing and editing individual threats.
 * Replaces the dialog for editing existing threats from the tm-edit page.
 */
@Component({
  selector: 'app-threat-page',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslocoModule,
    ...COMMON_IMPORTS,
    ...CORE_MATERIAL_IMPORTS,
    ...FORM_MATERIAL_IMPORTS,
    ...DATA_MATERIAL_IMPORTS,
    ...FEEDBACK_MATERIAL_IMPORTS,
    UrlDropZoneDirective,
  ],
  templateUrl: './threat-page.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./threat-page.component.scss'],
})
export class ThreatPageComponent implements OnInit, OnDestroy {
  private destroyRef: DestroyRef | null = null;

  // Route data
  threatModelId = '';
  threatId = '';
  threatModel: ThreatModel | null = null;
  threat: Threat | null = null;

  // Form
  threatForm: FormGroup;

  // Authorization
  canEdit = false;

  // Localization
  currentLocale = 'en-US';
  currentDirection: 'ltr' | 'rtl' = 'ltr';

  // Dropdown options
  diagramOptions: DiagramOption[] = [];
  cellOptions: CellOption[] = [];
  assetOptions: AssetOption[] = [];
  threatTypeOptions: string[] = [];
  private threatTypeModels: ThreatTypeModel[] = [];
  severityOptions: FieldOption[] = [];
  statusOptions: FieldOption[] = [];
  priorityOptions: FieldOption[] = [];

  // True when the threat model has no diagrams at all.
  hasNoDiagramsInThreatModel = false;
  // True when a diagram is selected but it has no cells.
  selectedDiagramHasNoCells = false;
  // True while cells for the selected diagram are being fetched.
  isLoadingCells = false;
  // The most recently loaded full diagram (with cells). Used by
  // _getSelectedCellType to look up a cell's shape for the framework-mapping
  // picker; the threat-model response does not include cells inline.
  private loadedDiagram: Diagram | null = null;

  // Special option for "Not associated" selection
  readonly NOT_ASSOCIATED_VALUE = '';

  // Framework data
  private framework: FrameworkModel | null = null;

  // Subscriptions
  private diagramChangeSubscription: Subscription | null = null;

  // Track if save is in progress
  isSaving = false;

  // Addons for threat
  addonsForThreat: Addon[] = [];

  // CWE name lookup
  private cweNameMap = new Map<string, string>();
  /**
   * True once the threat's stored metadata has been fetched (#1076). Saving and
   * the metadata dialog wait for it: the server's threat PUT replaces stored
   * metadata, so a save without it would clear it.
   */
  threatLoaded = false;
  /** The stored threat did not load, so the form stays read-only until a retry succeeds. */
  threatLoadFailed = false;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private fb: FormBuilder,
    private snackBar: MatSnackBar,
    private dialog: MatDialog,
    private logger: LoggerService,
    private languageService: LanguageService,
    private translocoService: TranslocoService,
    private threatModelService: ThreatModelService,
    private authorizationService: ThreatModelAuthorizationService,
    private cellDataExtractionService: CellDataExtractionService,
    private frameworkService: FrameworkService,
    private addonService: AddonService,
    private cweService: CweService,
    @Optional() destroyRef?: DestroyRef,
  ) {
    this.destroyRef = destroyRef ?? null;
    this.threatForm = this.fb.group({
      name: ['', [Validators.required, Validators.maxLength(256)]],
      asset_id: [''],
      description: ['', Validators.maxLength(2048)],
      severity: [null],
      threat_type: [[]],
      diagram_id: [''],
      cell_id: [''],
      score: [null],
      priority: [null],
      mitigated: [false],
      status: [null],
      mitigation: ['', Validators.maxLength(1024)],
      issue_uri: [''],
      include_in_report: [true],
      timmy_enabled: [true],
      cwe_id: [[]],
      cvss: [[]],
      ssvc: [null],
    });
  }

  /**
   * Helper to conditionally apply takeUntilDestroyed
   * Returns identity operator when destroyRef is not available (tests)
   */
  private untilDestroyed<T>(): MonoTypeOperatorFunction<T> {
    return this.destroyRef ? takeUntilDestroyed<T>(this.destroyRef) : identity;
  }

  ngOnInit(): void {
    // Get route parameters
    this.threatModelId = this.route.snapshot.paramMap.get('id') || '';
    this.threatId = this.route.snapshot.paramMap.get('threatId') || '';

    // Get resolved threat model
    this.threatModel = this.route.snapshot.data['threatModel'] as ThreatModel | null;

    if (!this.threatModel) {
      this.logger.error('Threat model not found');
      void this.router.navigate(['/dashboard']);
      return;
    }

    // Find threat in threat model
    this.threat = this.threatModel.threats?.find(t => t.id === this.threatId) || null;

    if (!this.threat) {
      this.logger.warn('Threat not found', {
        threatModelId: this.threatModelId,
        threatId: this.threatId,
      });
      this.showLoadFailed('common.objectTypes.threat');
      void this.router.navigate(['/tm', this.threatModelId]);
      return;
    }

    this.logger.info('Threat page loaded', {
      threatModelId: this.threatModelId,
      threatId: this.threatId,
      threatName: this.threat.name,
    });

    // Subscribe to authorization
    this.authorizationService.canEdit$.pipe(this.untilDestroyed()).subscribe(canEdit => {
      this.canEdit = canEdit;
      this.updateFormEditability();
    });

    // Subscribe to language changes
    this.languageService.currentLanguage$
      .pipe(skip(1), this.untilDestroyed())
      .subscribe(language => {
        this.currentLocale = language.code;
        this.currentDirection = language.rtl ? 'rtl' : 'ltr';
        this.reinitializeDropdownOptions();
      });

    this.languageService.direction$.pipe(this.untilDestroyed()).subscribe(direction => {
      this.currentDirection = direction;
    });

    // Load frameworks and initialize
    this.loadFrameworksAndInitialize();

    // Load addons
    this.loadAddons();

    // Load CWE names for tooltips
    this.cweService
      .loadWeaknesses()
      .pipe(this.untilDestroyed())
      .subscribe(weaknesses => {
        for (const w of weaknesses) {
          this.cweNameMap.set(w.cwe_id, w.name);
        }
      });
  }

  ngOnDestroy(): void {
    this.diagramChangeSubscription?.unsubscribe();
  }

  /**
   * Load frameworks and initialize the form
   */
  private loadFrameworksAndInitialize(): void {
    this.frameworkService
      .loadAllFrameworks()
      .pipe(this.untilDestroyed())
      .subscribe({
        next: (frameworks: FrameworkModel[]) => {
          this.framework =
            frameworks.find(f => f.name === this.threatModel?.threat_model_framework) || null;

          this.logger.debugComponent('ThreatPageComponent', 'Framework loaded', {
            frameworkName: this.framework?.name,
            threatTypeCount: this.framework?.threatTypes?.length,
          });

          // Initialize dropdown options
          this.initializeDropdownOptions();

          // Populate form with threat data
          this.populateForm();

          // Set up diagram change filtering
          this.setupDiagramChangeFiltering();

          this.loadThreat();
        },
        error: (err: unknown) => {
          this.logger.error('Failed to load frameworks', err);
          // Without the error: nothing else reports a 400 or 403 for a static file
          this.showLoadFailed('createThreatModel.framework');
          // Initialize with defaults even if frameworks fail to load
          this.initializeDropdownOptions();
          this.populateForm();
          this.setupDiagramChangeFiltering();
          this.loadThreat();
        },
      });
  }

  /**
   * Initialize all dropdown options
   */
  private initializeDropdownOptions(): void {
    this.initializeDiagramOptions();
    this.initializeCellOptions();
    this.initializeAssetOptions();
    this.initializeThreatTypeOptions();
    this.initializeFieldOptions();
  }

  /**
   * Reinitialize dropdown options (for language changes)
   */
  private reinitializeDropdownOptions(): void {
    this.initializeDiagramOptions();
    this.initializeAssetOptions();
    this.initializeThreatTypeOptions();
    this.initializeFieldOptions();
    // Reload cells for the currently-selected diagram so their "not associated"
    // entry picks up the new locale.
    const currentDiagramId = this.threatForm.get('diagram_id')?.value as string;
    this.loadCellsForDiagram(currentDiagramId);
  }

  /**
   * Initialize diagram options for the dropdown
   */
  private initializeDiagramOptions(): void {
    const diagrams = this.threatModel?.diagrams ?? [];
    this.hasNoDiagramsInThreatModel = diagrams.length === 0;

    this.diagramOptions = [
      {
        id: this.NOT_ASSOCIATED_VALUE,
        name: this.translocoService.translate('threatEditor.notAssociatedWithDiagram'),
      },
      ...diagrams.map(d => ({ id: d.id, name: d.name })),
    ];
    // A saved diagram that is not listed stays selectable, so saving keeps it
    const savedId = this.threat?.diagram_id;
    if (savedId && !diagrams.some(d => d.id === savedId)) {
      this.diagramOptions.push({ id: savedId, name: savedId });
    }
  }

  /**
   * Initialize cell options. Cells are loaded per-selected-diagram (see
   * loadCellsForDiagram); on init we just show the "not associated" entry
   * and let populateForm() trigger the actual fetch.
   */
  private initializeCellOptions(): void {
    this.cellOptions = [
      {
        id: this.NOT_ASSOCIATED_VALUE,
        label: this.translocoService.translate('threatEditor.notAssociatedWithCell'),
      },
    ];
  }

  /**
   * Initialize asset options for the dropdown
   */
  private initializeAssetOptions(): void {
    this.assetOptions = [
      {
        id: this.NOT_ASSOCIATED_VALUE,
        name: this.translocoService.translate('threatEditor.notAssociatedWithAsset'),
        type: '',
      },
    ];

    if (this.threatModel?.assets) {
      const sortedAssets = [...this.threatModel.assets].sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      this.assetOptions = [
        ...this.assetOptions,
        ...sortedAssets.map(a => ({ id: a.id, name: a.name, type: a.type })),
      ];
    }
    const savedId = this.threat?.asset_id;
    if (savedId && !this.assetOptions.some(a => a.id === savedId)) {
      this.assetOptions.push({ id: savedId, name: savedId, type: '' });
    }
  }

  /**
   * Initialize threat type options based on the framework
   */
  private initializeThreatTypeOptions(): void {
    if (this.framework?.threatTypes?.length) {
      this.threatTypeModels = this.framework.threatTypes;
      this.threatTypeOptions = this.threatTypeModels.map(tt => tt.name);
    } else {
      const defaultTypes = [
        'Spoofing',
        'Tampering',
        'Repudiation',
        'Information Disclosure',
        'Denial of Service',
        'Elevation of Privilege',
      ];
      this.threatTypeModels = defaultTypes.map(name => ({ name, appliesTo: [] }));
      this.threatTypeOptions = defaultTypes;
    }
  }

  /**
   * Get the shape of the currently selected cell from the loaded diagram.
   */
  private _getSelectedCellType(): string | null {
    const cellId = this.threatForm.get('cell_id')?.value as string;
    if (!cellId || cellId === this.NOT_ASSOCIATED_VALUE) return null;

    const cell = this.loadedDiagram?.cells?.find(c => c.id === cellId);
    return cell?.shape ?? null;
  }

  /**
   * Initialize field options for severity, status, and priority dropdowns
   */
  private initializeFieldOptions(): void {
    this.severityOptions = getFieldOptions('threatEditor.threatSeverity', this.translocoService);
    this.statusOptions = getFieldOptions('threatEditor.threatStatus', this.translocoService);
    this.priorityOptions = getFieldOptions('threatEditor.threatPriority', this.translocoService);
  }

  /**
   * Load cells for the given diagram and refresh the cell dropdown.
   * - "not associated" / empty: drop cells back to just "not associated".
   * - Real diagram: fetch the full diagram (cells are not included inline
   *   on the threat-model response) and extract its cells.
   *
   * A selected cell_id that is not in the loaded set stays listed by its id, so
   * a missing cell or a failed load never clears the saved association.
   */
  private loadCellsForDiagram(diagramId: string | null | undefined): void {
    const notAssociatedOption: CellOption = {
      id: this.NOT_ASSOCIATED_VALUE,
      label: this.translocoService.translate('threatEditor.notAssociatedWithCell'),
    };

    if (!diagramId || diagramId === this.NOT_ASSOCIATED_VALUE) {
      this.cellOptions = [notAssociatedOption];
      this.selectedDiagramHasNoCells = false;
      this.isLoadingCells = false;
      this.loadedDiagram = null;
      this.keepSelectedCellListed();
      return;
    }

    this.isLoadingCells = true;
    this.selectedDiagramHasNoCells = false;
    this.cellOptions = [notAssociatedOption];
    this.keepSelectedCellListed();

    this.threatModelService
      .getDiagramById(this.threatModelId, diagramId)
      .pipe(this.untilDestroyed())
      .subscribe({
        next: (diagram: Diagram) => {
          this.isLoadingCells = false;
          this.loadedDiagram = diagram;
          const diagramForExtract: ThreatModel = {
            ...(this.threatModel as ThreatModel),
            diagrams: [diagram],
          };
          const cellData = this.cellDataExtractionService.extractFromThreatModel(
            diagramForExtract,
            diagram.id,
          );
          this.cellOptions = [notAssociatedOption, ...cellData.cells];
          this.selectedDiagramHasNoCells = cellData.cells.length === 0;
          this.keepSelectedCellListed();
        },
        error: (err: unknown) => {
          this.isLoadingCells = false;
          this.logger.error('Failed to load diagram cells', err);
          this.loadedDiagram = null;
          this.cellOptions = [notAssociatedOption];
          this.selectedDiagramHasNoCells = false;
          this.keepSelectedCellListed();
          this.showLoadFailed('common.objectTypes.diagram', err);
        },
      });
  }

  /** Add the selected cell_id to cellOptions, labeled by id, if it is not listed. */
  private keepSelectedCellListed(): void {
    const cellId = this.threatForm.get('cell_id')?.value as string;
    if (cellId && !this.cellOptions.some(cell => cell.id === cellId)) {
      this.cellOptions = [...this.cellOptions, { id: cellId, label: cellId }];
    }
  }

  /**
   * When the user picks another diagram, clear the cell and load that diagram's cells.
   */
  private setupDiagramChangeFiltering(): void {
    const diagramControl = this.threatForm.get('diagram_id');
    if (diagramControl) {
      this.diagramChangeSubscription = diagramControl.valueChanges
        // enable() re-emits the unchanged value, which must not clear the cell
        .pipe(
          startWith(diagramControl.value),
          distinctUntilChanged(),
          skip(1),
          this.untilDestroyed(),
        )
        .subscribe((diagramId: string) => {
          this.threatForm.patchValue({ cell_id: this.NOT_ASSOCIATED_VALUE }, { emitEvent: false });
          this.loadCellsForDiagram(diagramId);
        });
    }
  }

  /**
   * Populate form with threat data
   */
  private populateForm(): void {
    if (!this.threat) return;

    // Migrate legacy values (numeric keys, old localized strings) to canonical keys
    const migratedSeverity = migrateFieldValue(
      this.threat.severity,
      'threatEditor.threatSeverity',
      this.translocoService,
    );
    const migratedStatus = migrateFieldValue(
      this.threat.status,
      'threatEditor.threatStatus',
      this.translocoService,
    );
    const migratedPriority = migrateFieldValue(
      this.threat.priority,
      'threatEditor.threatPriority',
      this.translocoService,
    );

    const assetIdValue = this.threat.asset_id || this.NOT_ASSOCIATED_VALUE;
    const diagramIdValue = this.threat.diagram_id || this.NOT_ASSOCIATED_VALUE;

    this.threatForm.patchValue({
      name: this.threat.name,
      asset_id: assetIdValue,
      description: this.threat.description || '',
      severity: migratedSeverity,
      threat_type: this.threat.threat_type || [],
      diagram_id: diagramIdValue,
      cell_id: this.threat.cell_id || this.NOT_ASSOCIATED_VALUE,
      score: this.threat.score ?? null,
      priority: migratedPriority,
      mitigated: this.threat.mitigated || false,
      status: migratedStatus,
      mitigation: this.threat.mitigation || '',
      issue_uri: this.threat.issue_uri || '',
      include_in_report: this.threat.include_in_report,
      timmy_enabled: this.threat.timmy_enabled ?? true,
      cwe_id: this.threat.cwe_id || [],
      cvss: this.threat.cvss || [],
      ssvc: this.threat.ssvc ?? null,
    });

    // populateForm runs before setupDiagramChangeFiltering wires up the
    // valueChanges subscription, so trigger the initial cells load manually.
    this.loadCellsForDiagram(diagramIdValue);

    // Mark form as pristine after initial population
    this.threatForm.markAsPristine();
  }

  /**
   * Update form editability based on permissions and on whether the stored threat is loaded
   */
  private updateFormEditability(): void {
    if (this.canEdit && this.threatLoaded) {
      this.threatForm.enable();
    } else {
      this.threatForm.disable();
    }
  }

  /**
   * Navigate back to threat model page
   */
  navigateBack(): void {
    void this.router.navigate(['/tm', this.threatModelId]);
  }

  /**
   * Cancel and navigate back
   */
  cancel(): void {
    if (this.threatForm.dirty) {
      const confirmed = window.confirm(
        this.translocoService.translate('common.unsavedChangesWarning') ||
          'You have unsaved changes. Are you sure you want to close?',
      );
      if (confirmed) {
        this.navigateBack();
      }
    } else {
      this.navigateBack();
    }
  }

  /**
   * Save the threat
   */
  save(): void {
    if (this.threatForm.invalid || !this.canEdit || this.isSaving || !this.threatLoaded) return;

    this.isSaving = true;

    const threatData = this.buildThreatData();
    // Metadata in a threat PUT replaces the stored set, so send what was loaded
    // from the metadata sub-resource.
    threatData.metadata = this.threat?.metadata ?? [];

    this.threatModelService
      .updateThreat(this.threatModelId, this.threatId, threatData, this.threat?.version)
      .pipe(this.untilDestroyed())
      .subscribe({
        next: () => {
          this.isSaving = false;
          this.snackBar.open(
            this.translocoService.translate('common.savedSuccessfully'),
            this.translocoService.translate('common.close'),
            { duration: 3000 },
          );
          this.navigateBack();
        },
        error: err => {
          this.isSaving = false;
          this.logger.error('Failed to save threat', err);
          if (err instanceof LoadLatestError) this.loadThreat();
          if (isAlreadyReported(err)) return;
          this.snackBar.open(
            this.translocoService.translate('common.saveFailed'),
            this.translocoService.translate('common.close'),
            { duration: 5000 },
          );
        },
      });
  }

  /**
   * Fill the form with the threat as it is stored now. The copy in the threat model has no
   * version and lacks fields and metadata, which a save based on it would clear.
   */
  loadThreat(): void {
    const loadedBefore = this.threatLoaded;
    this.threatLoadFailed = false;
    this.setThreatLoaded(false);
    forkJoin({
      threat: this.threatModelService.getThreat(this.threatModelId, this.threatId),
      metadata: this.threatModelService.getThreatMetadata(this.threatModelId, this.threatId),
    })
      .pipe(this.untilDestroyed())
      .subscribe({
        next: ({ threat, metadata }) => {
          this.threat = { ...threat, metadata: metadata ?? [] };
          this.populateForm();
          this.setThreatLoaded(true);
        },
        error: (err: unknown) => {
          this.logger.error('Failed to load the stored threat', err);
          // After a conflict the form still holds the old version; its next save asks again
          this.setThreatLoaded(loadedBefore);
          this.threatLoadFailed = !loadedBefore;
          this.showLoadFailed('common.objectTypes.threat', err);
        },
      });
  }

  private setThreatLoaded(loaded: boolean): void {
    this.threatLoaded = loaded;
    this.updateFormEditability();
  }

  private showLoadFailed(itemKey: string, error?: unknown): void {
    if (isAlreadyReported(error)) return;
    this.snackBar.open(
      this.translocoService.translate('common.requestFailed.load', {
        item: this.translocoService.translate<string>(itemKey),
      }),
      this.translocoService.translate('common.close'),
      { duration: 5000 },
    );
  }

  private buildThreatData(): Partial<ApiThreatInput> {
    const formValues = this.threatForm.getRawValue() as ThreatFormValues;

    return {
      name: formValues.name,
      description: formValues.description || '',
      severity: formValues.severity || null,
      threat_type: formValues.threat_type || [],
      asset_id:
        formValues.asset_id && formValues.asset_id !== this.NOT_ASSOCIATED_VALUE
          ? formValues.asset_id
          : null,
      diagram_id:
        formValues.diagram_id && formValues.diagram_id !== this.NOT_ASSOCIATED_VALUE
          ? formValues.diagram_id
          : null,
      cell_id:
        formValues.cell_id && formValues.cell_id !== this.NOT_ASSOCIATED_VALUE
          ? formValues.cell_id
          : null,
      score: formValues.score ?? undefined, // see ericfitz/tmi#208 for server-side clearing
      priority: formValues.priority || null,
      mitigated: formValues.mitigated,
      status: formValues.status || null,
      mitigation: formValues.mitigation || '',
      issue_uri: formValues.issue_uri || '',
      include_in_report: formValues.include_in_report,
      timmy_enabled: formValues.timmy_enabled,
      cwe_id: formValues.cwe_id || [],
      cvss: formValues.cvss || [],
      // Null (not undefined) so clearing an SSVC assessment is persisted as a
      // removal rather than omitted from the payload and silently retained.
      ssvc: formValues.ssvc ?? null,
    };
  }

  /**
   * Delete the threat
   */
  deleteThreat(): void {
    if (!this.canEdit || !this.threat) return;

    // Show confirmation dialog
    const dialogData: DeleteConfirmationDialogData = {
      id: this.threat.id,
      name: this.threat.name,
      objectType: 'threat',
    };

    const dialogRef = this.dialog.open(DeleteConfirmationDialogComponent, {
      width: '700px',
      data: dialogData,
      disableClose: true,
    });

    dialogRef.afterClosed().subscribe((result: DeleteConfirmationDialogResult | undefined) => {
      if (result?.confirmed) {
        this.threatModelService
          .deleteThreat(this.threatModelId, this.threatId)
          .pipe(this.untilDestroyed())
          .subscribe({
            next: () => {
              this.snackBar.open(
                this.translocoService.translate('common.deletedSuccessfully') ||
                  'Deleted successfully',
                this.translocoService.translate('common.close') || 'Close',
                { duration: 3000 },
              );
              this.navigateBack();
            },
            error: err => {
              this.logger.error('Failed to delete threat', err);
              if (isAlreadyReported(err)) return;
              this.snackBar.open(
                this.translocoService.translate('common.deleteFailed') || 'Delete failed',
                this.translocoService.translate('common.close') || 'Close',
                { duration: 5000 },
              );
            },
          });
      }
    });
  }

  /**
   * Open the metadata dialog and persist the returned entries through the
   * threat's bulk metadata endpoint.
   */
  openMetadataDialog(): void {
    if (!this.threat || !this.threatLoaded) return;

    const data: MetadataDialogData = {
      metadata: this.threat.metadata || [],
      isReadOnly: !this.canEdit,
      objectType: 'Threat',
      objectName: `${this.translocoService.translate('common.objectTypes.threat')}: ${this.threat.name} (${this.threat.id})`,
    };
    const dialogRef = this.dialog.open(MetadataDialogComponent, {
      width: '600px',
      maxHeight: '90vh',
      data,
    });

    dialogRef
      .afterClosed()
      .pipe(this.untilDestroyed())
      .subscribe((result: Metadata[] | undefined) => {
        if (!result || !this.canEdit) return;
        this.threatModelService
          .updateThreatMetadata(this.threatModelId, this.threatId, result)
          .pipe(this.untilDestroyed())
          .subscribe({
            next: (updated: Metadata[]) => {
              if (!this.threat) return;
              this.threat.metadata = updated ?? result;
            },
            error: (err: unknown) => {
              this.logger.error('Failed to update threat metadata', err);
              if (isAlreadyReported(err)) return;
              this.snackBar.open(
                this.translocoService.translate('common.saveFailed'),
                this.translocoService.translate('common.close'),
                { duration: 3000 },
              );
            },
          });
      });
  }

  // Issue URI methods
  /**
   * Copy text to clipboard
   */
  copyToClipboard(text: string): void {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        this.snackBar.open(
          this.translocoService.translate('common.copiedToClipboard'),
          this.translocoService.translate('common.close'),
          { duration: 2000 },
        );
      })
      .catch((err: unknown) => {
        const errorMessage = err instanceof Error ? err.message : String(err);
        this.logger.error('Could not copy text: ', errorMessage);
      });
  }

  /**
   * Handles a URL dropped onto the issue URI container.
   * Sets the issue_uri form control value to the dropped URL.
   */
  onIssueUriUrlDropped(url: string): void {
    if (!this.canEdit) return;
    this.threatForm.get('issue_uri')?.setValue(url);
    this.threatForm.get('issue_uri')?.markAsDirty();
  }

  /**
   * Check if a string is a valid URL
   */
  isValidUrl(url: string): boolean {
    return isValidUrl(url);
  }

  /**
   * Opens URI in new tab
   */
  openUriInNewTab(uri: string): void {
    if (isValidUrl(uri)) {
      window.open(uri, '_blank', 'noopener,noreferrer');
    }
  }

  /**
   * Remove a CWE ID chip
   */
  getCweName(cweId: string): string {
    return this.cweNameMap.get(cweId) || cweId;
  }

  removeCweId(cweId: string): void {
    const current = this.threatForm.get('cwe_id')?.value as string[];
    const index = current.indexOf(cweId);
    if (index >= 0) {
      const updated = [...current];
      updated.splice(index, 1);
      this.threatForm.patchValue({ cwe_id: updated });
      this.threatForm.markAsDirty();
    }
  }

  /**
   * Open the CWE picker dialog to browse and select a CWE
   */
  openCwePicker(): void {
    const dialogRef = this.dialog.open(CwePickerDialogComponent, {
      width: '700px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      data: {
        existingCweIds: this.threatForm.get('cwe_id')?.value as string[],
      },
    });

    dialogRef
      .afterClosed()
      .pipe(this.untilDestroyed())
      .subscribe((result: CwePickerDialogResult | undefined) => {
        if (!result) return;
        const current = this.threatForm.get('cwe_id')?.value as string[];
        if (!current.includes(result.cweId)) {
          this.threatForm.patchValue({ cwe_id: [...current, result.cweId] });
          this.threatForm.markAsDirty();
        }
      });
  }

  /**
   * Open the framework mapping picker dialog to select threat types
   */
  openFrameworkMappingPicker(): void {
    const dialogRef = this.dialog.open(FrameworkMappingPickerDialogComponent, {
      width: '500px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      data: {
        availableTypes: this.threatTypeModels,
        selectedTypes: this.threatForm.get('threat_type')?.value as string[],
        cellType: this._getSelectedCellType(),
      },
    });

    dialogRef
      .afterClosed()
      .pipe(this.untilDestroyed())
      .subscribe((result: FrameworkMappingPickerDialogResult | undefined) => {
        if (!result) return;
        this.threatForm.patchValue({ threat_type: result.selectedTypes });
        this.threatForm.markAsDirty();
      });
  }

  /**
   * Remove a threat type chip
   */
  removeThreatType(typeName: string): void {
    const current = this.threatForm.get('threat_type')?.value as string[];
    const updated = current.filter(t => t !== typeName);
    this.threatForm.patchValue({ threat_type: updated });
    this.threatForm.markAsDirty();
  }

  /**
   * Whether the Add CVSS button should be enabled.
   * Disabled when both 3.1 and 4.0 versions already have entries.
   */
  get canAddCvss(): boolean {
    const versions = this._getExistingCvssVersions();
    return !versions.includes('3.1') || !versions.includes('4.0');
  }

  /**
   * Open the CVSS calculator dialog to create a new entry
   */
  openCvssCalculator(): void {
    const dialogRef = this.dialog.open(CvssCalculatorDialogComponent, {
      width: '800px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      data: {
        existingVersions: this._getExistingCvssVersions(),
      },
    });

    dialogRef
      .afterClosed()
      .pipe(this.untilDestroyed())
      .subscribe((result: CvssCalculatorDialogResult | undefined) => {
        if (!result) return;
        const current = this.threatForm.get('cvss')?.value as CVSSScore[];
        this.threatForm.patchValue({
          cvss: [...current, result.entry],
        });
        this.threatForm.markAsDirty();
      });
  }

  /**
   * Open the CVSS calculator dialog to edit an existing entry
   */
  editCvssEntry(index: number): void {
    const current = this.threatForm.get('cvss')?.value as CVSSScore[];
    if (index < 0 || index >= current.length) return;

    const dialogRef = this.dialog.open(CvssCalculatorDialogComponent, {
      width: '800px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      data: {
        existingEntry: current[index],
        existingIndex: index,
      },
    });

    dialogRef
      .afterClosed()
      .pipe(this.untilDestroyed())
      .subscribe((result: CvssCalculatorDialogResult | undefined) => {
        if (!result || result.editIndex === undefined) return;
        const updated = [...current];
        updated[result.editIndex] = result.entry;
        this.threatForm.patchValue({ cvss: updated });
        this.threatForm.markAsDirty();
      });
  }

  /**
   * Remove a CVSS entry by index
   */
  removeCvssEntry(index: number): void {
    const current = this.threatForm.get('cvss')?.value as CVSSScore[];
    if (index >= 0 && index < current.length) {
      const updated = [...current];
      updated.splice(index, 1);
      this.threatForm.patchValue({ cvss: updated });
      this.threatForm.markAsDirty();
    }
  }

  private _getExistingCvssVersions(): CvssVersion[] {
    const entries = (this.threatForm.get('cvss')?.value as CVSSScore[]) ?? [];
    const versions: CvssVersion[] = [];
    if (entries.some(e => e.vector?.startsWith('CVSS:3.'))) versions.push('3.1');
    if (entries.some(e => e.vector?.startsWith('CVSS:4.0'))) versions.push('4.0');
    return versions;
  }

  /**
   * Open the SSVC calculator dialog to create a new entry
   */
  openSsvcCalculator(): void {
    const dialogRef = this.dialog.open(SsvcCalculatorDialogComponent, {
      width: '700px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      data: {},
    });

    dialogRef
      .afterClosed()
      .pipe(this.untilDestroyed())
      .subscribe((result: SsvcCalculatorDialogResult | undefined) => {
        if (!result) return;
        this.threatForm.patchValue({ ssvc: result.entry });
        this.threatForm.markAsDirty();
      });
  }

  /**
   * Open the SSVC calculator dialog to edit the existing entry
   */
  editSsvcEntry(): void {
    const existing = this.threatForm.get('ssvc')?.value as SSVCScore | null;
    if (!existing) return;

    const dialogRef = this.dialog.open(SsvcCalculatorDialogComponent, {
      width: '700px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      data: { existingEntry: existing },
    });

    dialogRef
      .afterClosed()
      .pipe(this.untilDestroyed())
      .subscribe((result: SsvcCalculatorDialogResult | undefined) => {
        if (!result) return;
        this.threatForm.patchValue({ ssvc: result.entry });
        this.threatForm.markAsDirty();
      });
  }

  /**
   * Remove the SSVC entry
   */
  removeSsvcEntry(): void {
    this.threatForm.patchValue({ ssvc: null });
    this.threatForm.markAsDirty();
  }

  /**
   * Get CSS class for the SSVC decision chip
   */
  getSsvcDecisionClass(): string {
    const ssvc = this.threatForm.get('ssvc')?.value as SSVCScore | null;
    if (!ssvc) return '';
    switch (ssvc.decision) {
      case 'Defer':
        return 'ssvc-decision-defer';
      case 'Scheduled':
        return 'ssvc-decision-scheduled';
      case 'Out-of-Cycle':
        return 'ssvc-decision-out-of-cycle';
      case 'Immediate':
        return 'ssvc-decision-immediate';
      default:
        return '';
    }
  }

  /**
   * Load addons from server and filter for threat type
   */
  private loadAddons(): void {
    this.addonService
      .list()
      .pipe(this.untilDestroyed())
      .subscribe({
        next: response => {
          this.addonsForThreat = (response.addons ?? []).filter(addon =>
            addon.objects?.includes('threat'),
          );
        },
        error: error => {
          this.logger.error('Failed to load addons', error);
          this.addonsForThreat = [];
          this.showLoadFailed('common.addons', error);
        },
      });
  }

  /**
   * Gets the icon name for display, handling material-symbols: prefix
   */
  getAddonIcon(addon: Addon): string {
    if (!addon.icon) {
      return 'extension';
    }
    return addon.icon.replace('material-symbols:', '');
  }

  /**
   * Invoke addon for this threat
   */
  invokeAddon(addon: Addon): void {
    if (!this.threatModel || !this.threat) {
      this.logger.error('Cannot invoke addon: no threat model or threat loaded');
      return;
    }

    const dialogData: InvokeAddonDialogData = {
      addon,
      threatModelId: this.threatModelId,
      threatModelName: this.threatModel.name,
      objectType: 'threat',
      isBulk: false,
      objectId: this.threatId,
      objectName: this.threat.name,
    };

    const dialogRef = this.dialog.open(InvokeAddonDialogComponent, {
      width: '550px',
      maxHeight: '90vh',
      data: dialogData,
    });

    dialogRef
      .afterClosed()
      .pipe(this.untilDestroyed())
      .subscribe((result: InvokeAddonDialogResult | undefined) => {
        if (result?.submitted && result.response) {
          this.logger.info('Addon invoked successfully', {
            addonId: addon.id,
            threatId: this.threatId,
          });
        }
      });
  }
}
