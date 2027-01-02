import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  OnDestroy,
  OnInit,
  ViewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatGridListModule } from '@angular/material/grid-list';
import { MatPaginator, MatPaginatorIntl } from '@angular/material/paginator';
import { MatSort, MatSortModule } from '@angular/material/sort';
import { MatTableDataSource, MatTableModule } from '@angular/material/table';
import { PaginatorIntlService } from '@app/shared/services/paginator-intl.service';
import {
  DEFAULT_SUBTABLE_PAGE_SIZE,
  SUBTABLE_PAGE_SIZE_OPTIONS,
} from '@app/types/pagination.types';
import { isValidUrl } from '@app/shared/utils/url.util';
import { copyToClipboardWithFeedback } from '@app/shared/utils/clipboard.util';
import { ActivatedRoute, Router } from '@angular/router';
import { ThreatModelAuthorizationService } from './services/threat-model-authorization.service';
import { AuthorizationPrepareService } from './services/providers/authorization-prepare.service';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Observable, Subscription, Subject } from 'rxjs';
import { debounceTime, filter, distinctUntilChanged, takeUntil } from 'rxjs/operators';
import { LanguageService } from '../../i18n/language.service';
import { LoggerService } from '../../core/services/logger.service';
import { NotificationService } from '../../shared/services/notification.service';
import { SvgCacheService } from './services/svg-cache.service';
import { BrandingConfigService } from '../../core/services/branding-config.service';
import { AddonService } from '../../core/services/addon.service';
import { SecurityReviewerService } from '../../shared/services/security-reviewer.service';
import { Addon, AddonObjectType } from '../../types/addon.types';

import {
  COMMON_IMPORTS,
  CORE_MATERIAL_IMPORTS,
  FORM_MATERIAL_IMPORTS,
  DATA_MATERIAL_IMPORTS,
  FEEDBACK_MATERIAL_IMPORTS,
  UrlDropZoneDirective,
} from '@app/shared/imports';
import { DocumentEditorDialogData } from './components/document-editor-dialog/document-editor-dialog.component';
import { RepositoryEditorDialogData } from './components/repository-editor-dialog/repository-editor-dialog.component';
import {
  NoteEditorDialogData,
  NoteEditorResult,
} from '@app/shared/components/note-editor-dialog/note-editor-dialog.component';
import { AssetEditorDialogData } from './components/asset-editor-dialog/asset-editor-dialog.component';
import {
  PermissionsDialogComponent,
  PermissionsDialogData,
} from './components/permissions-dialog/permissions-dialog.component';
import { MetadataDialogData } from './components/metadata-dialog/metadata-dialog.component';
import { ThreatEditorDialogData } from './components/threat-editor-dialog/threat-editor-dialog.component';
import {
  InvokeAddonDialogComponent,
  InvokeAddonDialogData,
  InvokeAddonDialogResult,
} from './components/invoke-addon-dialog/invoke-addon-dialog.component';
import {
  ExportDialogComponent,
  ExportDialogData,
  ExportDialogResult,
} from './components/export-dialog/export-dialog.component';

import { Diagram, DIAGRAMS_BY_ID } from './models/diagram.model';
import {
  Authorization,
  Asset,
  Document,
  Metadata,
  Note,
  Repository,
  Threat,
  ThreatModel,
  User,
} from './models/threat-model.model';
import { ThreatModelService } from './services/threat-model.service';
import { ThreatFilterStateService } from './services/threat-filter-state.service';
import {
  ThreatFilters,
  createDefaultThreatFilters,
  hasAdvancedThreatFilters,
  hasAnyThreatFilters,
} from './models/threat-filter.model';
import { ThreatModelReportService } from './services/report/threat-model-report.service';
import { TmEditFormattingService } from './services/tm-edit-formatting.service';
import { TmEditAutoSaveService, ThreatModelFormValues } from './services/tm-edit-auto-save.service';
import { TmDialogService } from './services/tm-dialog.service';
import { TmDocumentCrudService } from './services/tm-document-crud.service';
import { TmDiagramCrudService } from './services/tm-diagram-crud.service';
import { TmThreatCrudService, ThreatQueryState } from './services/tm-threat-crud.service';
import { TmRepositoryCrudService } from './services/tm-repository-crud.service';
import { TmNoteCrudService } from './services/tm-note-crud.service';
import { TmAssetCrudService } from './services/tm-asset-crud.service';
import { FrameworkService } from '../../shared/services/framework.service';
import { CellDataExtractionService } from '../../shared/services/cell-data-extraction.service';
import { FrameworkModel } from '../../shared/models/framework.model';
import {
  FieldOption,
  getFieldLabel,
  getFieldOptions,
} from '../../shared/utils/field-value-helpers';
import { DeleteConfirmationDialogData } from '@app/shared/components/delete-confirmation-dialog/delete-confirmation-dialog.component';
import { UserDisplayComponent } from '@app/shared/components/user-display/user-display.component';
import {
  PickedUser,
  UserPickerDialogComponent,
} from '@app/shared/components/user-picker-dialog/user-picker-dialog.component';
import { ProjectPickerComponent } from '@app/shared/components/project-picker/project-picker.component';
import { environment } from '../../../environments/environment';
import { LoadLatestError } from '@app/shared/utils/http-error.utils';

@Component({
  selector: 'app-tm-edit',
  standalone: true,
  imports: [
    ...COMMON_IMPORTS,
    ...CORE_MATERIAL_IMPORTS,
    ...FORM_MATERIAL_IMPORTS,
    ...DATA_MATERIAL_IMPORTS,
    ...FEEDBACK_MATERIAL_IMPORTS,
    MatGridListModule,
    MatTableModule,
    MatSortModule,
    TranslocoModule,
    UserDisplayComponent,
    ProjectPickerComponent,
    UrlDropZoneDirective,
  ],
  templateUrl: './tm-edit.component.html',
  styleUrls: ['./tm-edit.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [{ provide: MatPaginatorIntl, useClass: PaginatorIntlService }],
})
export class TmEditComponent implements OnInit, OnDestroy, AfterViewInit {
  threatModel: ThreatModel | undefined;
  threatModelForm: FormGroup;
  isNewThreatModel = false;
  private _diagrams: Diagram[] = [];
  currentLocale: string = 'en-US';
  currentDirection: 'ltr' | 'rtl' = 'ltr';
  isEditingIssueUri = false;
  initialIssueUriValue = '';
  frameworks: FrameworkModel[] = [];

  readonly showConfidential = environment.enableConfidentialThreatModels ?? false;

  // Permission properties
  canEdit = false;
  canManagePermissions = false;

  // Section collapse state
  inputsSectionExpanded = true;
  outputsSectionExpanded = true;

  // Computed SVG properties to prevent infinite loops
  diagramSvgValidation = new Map<string, boolean>();
  diagramSvgDataUrls = new Map<string, string>();

  // Hover preview state
  hoveredDiagramId: string | null = null;
  private hoverTimeout: ReturnType<typeof setTimeout> | null = null;

  // Status dropdown options
  statusOptions: FieldOption[] = [];

  // Threat card filter state
  threatFilters: ThreatFilters = createDefaultThreatFilters();
  showAdvancedThreatFilters = false;
  threatSeverityOptions: FieldOption[] = [];
  threatStatusOptions: FieldOption[] = [];
  threatPriorityOptions: FieldOption[] = [];
  threatTypeOptions: string[] = [];
  threatSortActive = 'severity';
  threatSortDirection: 'asc' | 'desc' | '' = 'desc';
  private threatNameFilterChanged$ = new Subject<string>();
  private destroy$ = new Subject<void>();

  // Security reviewer dropdown
  securityReviewerOptions: User[] = [];
  securityReviewerMode: 'dropdown' | 'picker' | 'loading' = 'loading';

  // Project picker
  projectName: string | null = null;

  // Addon cache - filtered lists by object type
  addonsForThreatModel: Addon[] = [];
  addonsForAsset: Addon[] = [];
  addonsForThreat: Addon[] = [];
  addonsForDiagram: Addon[] = [];
  addonsForNote: Addon[] = [];
  addonsForDocument: Addon[] = [];
  addonsForRepository: Addon[] = [];

  // Addon row context for row-level invocations
  private currentAddonRowContext: {
    type: AddonObjectType;
    id: string;
    name: string;
    metadata?: Metadata[];
  } | null = null;

  // Table data sources
  assetsDataSource = new MatTableDataSource<Asset>([]);
  threatsDataSource = new MatTableDataSource<Threat>([]);
  diagramsDataSource = new MatTableDataSource<Diagram>([]);
  notesDataSource = new MatTableDataSource<Note>([]);
  documentsDataSource = new MatTableDataSource<Document>([]);
  repositoriesDataSource = new MatTableDataSource<Repository>([]);

  // Table sort ViewChildren
  @ViewChild('assetsSort') assetsSort!: MatSort;
  @ViewChild('diagramsSort') diagramsSort!: MatSort;
  @ViewChild('notesSort') notesSort!: MatSort;
  @ViewChild('documentsSort') documentsSort!: MatSort;
  @ViewChild('repositoriesSort') repositoriesSort!: MatSort;

  // Table paginator ViewChildren
  @ViewChild('assetsPaginator') assetsPaginator!: MatPaginator;
  @ViewChild('threatsPaginator') threatsPaginator!: MatPaginator;
  @ViewChild('diagramsPaginator') diagramsPaginator!: MatPaginator;
  @ViewChild('notesPaginator') notesPaginator!: MatPaginator;
  @ViewChild('documentsPaginator') documentsPaginator!: MatPaginator;
  @ViewChild('repositoriesPaginator') repositoriesPaginator!: MatPaginator;

  // Pagination state for sub-tables
  assetsPageIndex = 0;
  assetsPageSize = DEFAULT_SUBTABLE_PAGE_SIZE;
  totalAssets = 0;

  threatsPageIndex = 0;
  threatsPageSize = DEFAULT_SUBTABLE_PAGE_SIZE;
  totalThreats = 0;

  diagramsPageIndex = 0;
  diagramsPageSize = DEFAULT_SUBTABLE_PAGE_SIZE;
  totalDiagrams = 0;

  notesPageIndex = 0;
  notesPageSize = DEFAULT_SUBTABLE_PAGE_SIZE;
  totalNotes = 0;

  documentsPageIndex = 0;
  documentsPageSize = DEFAULT_SUBTABLE_PAGE_SIZE;
  totalDocuments = 0;

  repositoriesPageIndex = 0;
  repositoriesPageSize = DEFAULT_SUBTABLE_PAGE_SIZE;
  totalRepositories = 0;

  readonly subtablePageSizeOptions = SUBTABLE_PAGE_SIZE_OPTIONS;

  // Displayed columns for each table
  assetsDisplayedColumns: string[] = [
    'icon',
    'name',
    'description',
    'criticality',
    'sensitivity',
    'classification',
    'actions',
  ];
  threatsDisplayedColumns: string[] = [
    'icon',
    'severity',
    'name',
    'description',
    'status',
    'mitigated',
    'hyperlink',
    'actions',
  ];
  diagramsDisplayedColumns: string[] = ['icon', 'name', 'description', 'thumbnail', 'actions'];
  notesDisplayedColumns: string[] = ['icon', 'name', 'description', 'actions'];
  documentsDisplayedColumns: string[] = ['icon', 'name', 'description', 'hyperlink', 'actions'];
  repositoriesDisplayedColumns: string[] = ['icon', 'name', 'description', 'hyperlink', 'actions'];

  get diagrams(): Diagram[] {
    return this._diagrams;
  }

  set diagrams(value: Diagram[]) {
    const safe = value ?? [];
    this._diagrams = safe;
    this.diagramsDataSource.data = safe;
    this.computeDiagramSvgData();
  }

  /** Whether the server advertises Timmy chat; gates the launcher button. */
  readonly timmyEnabled$: Observable<boolean>;

  // Enhanced save behavior properties
  // Simplified form tracking
  private _subscriptions = new Subscription();
  private _autoSaveSubject = new Subject<void>();
  private _isLoadingInitialData = false;
  private _originalFormValues?: ThreatModelFormValues;
  private _isSaving = false;
  /** Versions that this page's own saves made, and that do not follow the held one yet. */
  private readonly _ownVersions = new Set<number>();

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private threatModelService: ThreatModelService,
    private threatModelReportService: ThreatModelReportService,
    private fb: FormBuilder,
    private dialog: MatDialog,
    private languageService: LanguageService,
    private logger: LoggerService,
    private svgCacheService: SvgCacheService,
    private transloco: TranslocoService,
    private frameworkService: FrameworkService,
    private authorizationService: ThreatModelAuthorizationService,
    private cellDataExtractionService: CellDataExtractionService,
    private authorizationPrepare: AuthorizationPrepareService,
    private cdr: ChangeDetectorRef,
    private addonService: AddonService,
    private snackBar: MatSnackBar,
    private notificationService: NotificationService,
    private securityReviewerService: SecurityReviewerService,
    private threatFilterStateService: ThreatFilterStateService,
    private formattingService: TmEditFormattingService,
    private autoSaveService: TmEditAutoSaveService,
    private dialogService: TmDialogService,
    private documentCrud: TmDocumentCrudService,
    private diagramCrud: TmDiagramCrudService,
    private threatCrud: TmThreatCrudService,
    private repositoryCrud: TmRepositoryCrudService,
    private noteCrud: TmNoteCrudService,
    private assetCrud: TmAssetCrudService,
    private brandingConfig: BrandingConfigService,
  ) {
    this.timmyEnabled$ = this.brandingConfig.timmyEnabled$;
    this.threatModelForm = this.fb.group({
      name: ['', [Validators.required, Validators.maxLength(100)]],
      description: ['', Validators.maxLength(500)],
      threat_model_framework: ['STRIDE', Validators.required],
      issue_uri: [''],
      status: [null],
    });
  }

  /**
   * Copy text to clipboard with snackbar feedback
   * @param text Text to copy
   */
  copyToClipboard(text: string): void {
    copyToClipboardWithFeedback(text, {
      snackBar: this.snackBar,
      transloco: this.transloco,
      logger: this.logger,
    });
  }

  /**
   * Copy the threat model ID to clipboard
   */
  copyThreatModelId(): void {
    if (this.threatModel?.id) {
      this.copyToClipboard(this.threatModel.id);
    }
  }

  /**
   * Enter edit mode for issue URI
   */
  editIssueUri(): void {
    this.isEditingIssueUri = true;
    // Focus the input field after the view updates
    setTimeout(() => {
      const input = document.querySelector(
        'input[formControlName="issue_uri"]',
      ) as HTMLInputElement;
      if (input) {
        input.focus();
      }
    }, 0);
  }

  /**
   * Check if we should show the hyperlink view for issue URI
   */
  shouldShowIssueUriHyperlink(): boolean {
    return (
      !this.isEditingIssueUri &&
      !!this.initialIssueUriValue &&
      this.initialIssueUriValue.trim() !== ''
    );
  }

  /**
   * Opens URI in new tab when clicked
   */
  openUriInNewTab(uri: string): void {
    if (isValidUrl(uri)) {
      window.open(uri, '_blank', 'noopener,noreferrer');
    }
  }

  /**
   * Check if a URL is valid
   */
  isValidUrl(url: string): boolean {
    return isValidUrl(url);
  }

  /** Gets the translated label for a threat severity value, handling legacy numeric values. */
  getThreatSeverityLabel(severity: string | null | undefined): string {
    return getFieldLabel(severity, 'threatEditor.threatSeverity', this.transloco);
  }

  /** Gets the translated label for a threat status value, handling legacy numeric values. */
  getThreatStatusLabel(status: string | null | undefined): string {
    return getFieldLabel(status, 'threatEditor.threatStatus', this.transloco);
  }

  /** Gets the CSS class for a threat severity value, handling legacy numeric values. */
  getThreatSeverityClass(severity: string | null | undefined): string {
    return this.formattingService.getThreatSeverityClass(severity);
  }

  ngOnInit(): void {
    // Initialize status dropdown options
    this.statusOptions = getFieldOptions('threatModels.status', this.transloco);

    // Initialize threat filter dropdown options
    this.threatSeverityOptions = getFieldOptions('threatEditor.threatSeverity', this.transloco);
    this.threatStatusOptions = getFieldOptions('threatEditor.threatStatus', this.transloco);
    this.threatPriorityOptions = getFieldOptions('threatEditor.threatPriority', this.transloco);

    // Set up debounced name filter for threats
    this.threatNameFilterChanged$
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe(value => {
        this.threatFilters.name = value;
        this.threatsPageIndex = 0;
        this.loadThreatsAndSaveState();
      });

    // Disable auto-save during initial data loading
    this._isLoadingInitialData = true;

    // Set up simplified auto-save subscription
    this._subscriptions.add(
      this._autoSaveSubject.pipe(debounceTime(300)).subscribe(() => {
        // this.logger.debugComponent('TmEdit', 'Auto-save triggered, calling performAutoSave');
        this.performAutoSave();
      }),
    );

    // Set up simplified form-level change monitoring
    this.setupFormChangeMonitoring();

    // Load frameworks from JSON files
    this._subscriptions.add(
      this.frameworkService.loadAllFrameworks().subscribe({
        next: frameworks => {
          this.frameworks = frameworks;
          this.updateThreatTypeOptions();
          // this.logger.info('Loaded frameworks for threat model editor', {
          //   count: frameworks.length,
          //   frameworks: frameworks.map(f => f.name),
          // });
          // this.logger.debugComponent('TmEdit', 'Framework details loaded', {
          //   frameworks: frameworks.map(f => ({
          //     name: f.name,
          //     threatTypeCount: f.threatTypes.length,
          //     threatTypes: f.threatTypes.map(tt => tt.name),
          //   })),
          // });
        },
        error: error => {
          this.frameworks = [];
          this.notificationService.showRequestFailed(
            'load',
            'createThreatModel.framework',
            'Failed to load frameworks',
            error,
          );
        },
      }),
    );

    // Subscribe to language changes
    this._subscriptions.add(
      this.languageService.currentLanguage$.subscribe(language => {
        this.currentLocale = language.code;
        this.currentDirection = language.rtl ? 'rtl' : 'ltr';
        // Refresh status dropdown options for new language
        this.statusOptions = getFieldOptions('threatModels.status', this.transloco);
        this.threatSeverityOptions = getFieldOptions('threatEditor.threatSeverity', this.transloco);
        this.threatStatusOptions = getFieldOptions('threatEditor.threatStatus', this.transloco);
        this.threatPriorityOptions = getFieldOptions('threatEditor.threatPriority', this.transloco);
      }),
    );

    // Also subscribe to direction changes
    this._subscriptions.add(
      this.languageService.direction$.subscribe(direction => {
        this.currentDirection = direction;
      }),
    );

    // Get threat model from route resolver
    const threatModel = this.route.snapshot.data['threatModel'] as ThreatModel;
    const id = this.route.snapshot.paramMap.get('id');

    if (!threatModel || !id) {
      this.logger.error('Threat model not found in route data', { id });
      void this.router.navigate(['/dashboard']);
      return;
    }

    // Set up the threat model data
    this.threatModel = threatModel;
    this.isNewThreatModel = false; // Resolved threat models are not new

    // Populate threat type options from the threat model's framework
    this.updateThreatTypeOptions();

    // Restore threat card state if returning to the same threat model
    this.restoreThreatCardState(id);

    // Load threats via API with filters, sorting, and pagination
    this.loadThreats(id);

    // Subscribe to authorization changes
    this._subscriptions.add(
      this.authorizationService.canEdit$.subscribe(canEdit => {
        this.canEdit = canEdit;
        this.updateFormEditability();
      }),
    );

    this._subscriptions.add(
      this.authorizationService.canManagePermissions$.subscribe(canManage => {
        this.canManagePermissions = canManage;
      }),
    );

    // Store the initial issue URI value
    this.initialIssueUriValue = threatModel.issue_uri || '';

    this.threatModelForm.patchValue({
      name: threatModel.name,
      description: threatModel.description || '',
      threat_model_framework: threatModel.threat_model_framework || 'STRIDE',
      issue_uri: this.initialIssueUriValue,
      status: threatModel.status || null,
    });

    // Store original form values for change comparison
    this._originalFormValues = {
      name: threatModel.name,
      description: threatModel.description || '',
      threat_model_framework: threatModel.threat_model_framework || 'STRIDE',
      issue_uri: this.initialIssueUriValue,
      status: threatModel.status || null,
    };

    // Update framework control disabled state based on threats
    this.updateFrameworkControlState();

    // Load diagrams separately
    this.loadDiagrams(id);

    // Load assets separately
    this.loadAssets(id);

    // Load documents separately
    this.loadDocuments(id);

    // Load repositories separately
    this.loadRepositories(id);

    // Load notes separately
    this.loadNotes(id);

    // Load addons for menus
    this.loadAddons();

    // Load security reviewers for the reviewer dropdown
    this.loadSecurityReviewers();

    // Re-enable auto-save after initial population is complete
    setTimeout(() => {
      this._isLoadingInitialData = false;
    }, 100);
  }

  /**
   * Update form editability based on permissions
   */
  private updateFormEditability(): void {
    if (this.canEdit) {
      this.threatModelForm.enable();
    } else {
      this.threatModelForm.disable();
    }
  }

  ngAfterViewInit(): void {
    // Connect sort to data sources
    if (this.assetsSort) {
      this.assetsDataSource.sort = this.assetsSort;
    }
    // Threats table uses server-side sorting — no client-side MatSort setup needed
    if (this.diagramsSort) {
      this.diagramsDataSource.sort = this.diagramsSort;
    }
    if (this.notesSort) {
      this.notesDataSource.sort = this.notesSort;
    }
    if (this.documentsSort) {
      this.documentsDataSource.sort = this.documentsSort;
    }
    if (this.repositoriesSort) {
      this.repositoriesDataSource.sort = this.repositoriesSort;
    }
  }

  ngOnDestroy(): void {
    // Save threat card state for restoration if returning to same TM
    this.saveThreatCardState();

    // Complete destroy subject for takeUntil subscriptions
    this.destroy$.next();
    this.destroy$.complete();

    // Clean up subscriptions
    this._subscriptions.unsubscribe();

    // Clear hover timeout
    if (this.hoverTimeout) {
      clearTimeout(this.hoverTimeout);
    }

    // Clear SVG caches to prevent memory leaks
    this.clearSvgCaches();
  }

  /**
   * Clear all SVG-related caches
   * This should be called when navigating away from threat models
   */
  private clearSvgCaches(): void {
    this.svgCacheService.clearAllCaches();
    this.diagramSvgValidation.clear();
    this.diagramSvgDataUrls.clear();
  }

  /** Toggle the Inputs section expand/collapse state */
  toggleInputsSection(): void {
    this.inputsSectionExpanded = !this.inputsSectionExpanded;
  }

  /** Toggle the Outputs section expand/collapse state */
  toggleOutputsSection(): void {
    this.outputsSectionExpanded = !this.outputsSectionExpanded;
  }

  /**
   * Set up simplified form-level change monitoring
   */
  private setupFormChangeMonitoring(): void {
    // Single form-level subscription for all changes
    this._subscriptions.add(
      this.threatModelForm.valueChanges
        .pipe(
          debounceTime(1000), // Debounce for 1 second
          filter(() => !this._isLoadingInitialData), // Skip during initial loading
          filter(() => this.threatModelForm.valid), // Only save valid forms
          distinctUntilChanged((prev, curr) => JSON.stringify(prev) === JSON.stringify(curr)), // Prevent duplicate saves
        )
        .subscribe((formValue: ThreatModelFormValues) => {
          if (this.threatModel && this.hasFormChanged(formValue)) {
            this.autoSaveThreatModel();
          }
        }),
    );
  }

  /**
   * Check if form values have changed from original
   */
  private hasFormChanged(formValue: ThreatModelFormValues): boolean {
    return this.autoSaveService.hasFormChanged(formValue, this._originalFormValues);
  }

  /**
   * Update original form values after successful save
   */
  private updateOriginalFormValues(formValue: ThreatModelFormValues): void {
    this._originalFormValues = { ...formValue };
  }

  /**
   * Handle framework selection change (for framework-specific logic)
   */
  onFrameworkChange(event: { value: unknown }): void {
    if (
      !this._isLoadingInitialData &&
      this.threatModel &&
      event.value !== this.threatModel.threat_model_framework
    ) {
      // Handle framework change logic (threat type updates, etc.)
      const newFramework = event.value as string;
      const isInitialFrameworkSet =
        !this.threatModel.threat_model_framework &&
        newFramework === 'STRIDE' &&
        (!this.threatModel.threats || this.threatModel.threats.length === 0);

      if (!isInitialFrameworkSet) {
        this.handleFrameworkChange(this.threatModel.threat_model_framework, newFramework);
      }

      // Update the model framework field
      this.threatModel.threat_model_framework = newFramework;

      // Trigger auto-save for framework changes (form valueChanges will handle the debouncing)
      if (!isInitialFrameworkSet) {
        this._autoSaveSubject.next();
      }
    }
  }

  // ─── Security Reviewer ───────────────────────────────────────────────

  /**
   * Load security reviewer options via shared SecurityReviewerService.
   */
  private loadSecurityReviewers(): void {
    this._subscriptions.add(
      this.securityReviewerService
        .loadReviewerOptions(this.threatModel?.security_reviewer)
        .subscribe(result => {
          if (result.mode === 'dropdown') {
            this.securityReviewerOptions = result.reviewers;
            this.securityReviewerMode = 'dropdown';
          } else {
            this.securityReviewerMode = 'picker';
          }
          this.cdr.detectChanges();
        }),
    );
  }

  /**
   * Handle security reviewer dropdown selection change.
   * Persists immediately via PATCH (not through form auto-save).
   */
  onSecurityReviewerChange(event: { value: unknown }): void {
    if (!this.threatModel || !this.canEdit) return;

    const selectedUser = event.value as User | null;
    const previousReviewer = this.threatModel.security_reviewer ?? null;

    // Update local model immediately for responsive UI
    this.threatModel.security_reviewer = selectedUser;

    this._subscriptions.add(
      this.threatModelService
        .patchThreatModel(this.threatModel.id, { security_reviewer: selectedUser })
        .subscribe({
          next: result => {
            if (result && this.threatModel) {
              this.threatModel.security_reviewer = result.security_reviewer;
              this._keepVersion(result);
              this.threatModel.modified_at = result.modified_at;
              this.cdr.detectChanges();
              this.logger.info('Security reviewer updated', {
                threatModelId: this.threatModel.id,
                reviewer: selectedUser?.email ?? 'none',
              });
            }
          },
          error: error => {
            this.notificationService.showRequestFailed(
              'save',
              'threatModels.securityReviewer',
              'Failed to update security reviewer',
              error,
            );
            // Rollback on error
            if (this.threatModel) {
              this.threatModel.security_reviewer = previousReviewer;
              this.cdr.detectChanges();
            }
          },
        }),
    );
  }

  /**
   * Open user picker dialog for security reviewer (fallback when group list unavailable)
   */
  openSecurityReviewerPicker(): void {
    if (!this.threatModel || !this.canEdit) return;

    const dialogRef = this.dialog.open(UserPickerDialogComponent, {
      data: {
        title: this.transloco.translate('threatModels.changeSecurityReviewer'),
      },
    });

    this._subscriptions.add(
      dialogRef.afterClosed().subscribe((selectedUser: PickedUser | undefined) => {
        if (!selectedUser || !this.threatModel) return;

        const user: User = {
          principal_type: 'user',
          provider: selectedUser.provider,
          // SAML directory results carry no provider_user_id; the server
          // resolves sparse principals by provider + email
          provider_id: selectedUser.provider_user_id || selectedUser.email,
          email: selectedUser.email,
          display_name: selectedUser.name,
        };

        this.onSecurityReviewerChange({ value: user });
      }),
    );
  }

  /**
   * Clear the security reviewer assignment
   */
  clearSecurityReviewer(): void {
    this.onSecurityReviewerChange({ value: null });
  }

  /**
   * Compare function for mat-select to match User objects by provider identity
   */
  compareReviewers = (a: User | null, b: User | null): boolean =>
    this.securityReviewerService.compareReviewers(a, b);

  // ─── End Security Reviewer ─────────────────────────────────────────

  // ─── Project Picker ───────────────────────────────────────────────

  /**
   * Handle project picker selection change.
   * Persists immediately via PATCH (not through form auto-save).
   */
  onProjectChange(projectId: string | null): void {
    if (!this.threatModel || !this.canEdit) return;

    const previousProjectId = this.threatModel.project_id ?? null;

    // Update local model immediately for responsive UI
    this.threatModel.project_id = projectId;

    this._subscriptions.add(
      this.threatModelService
        .patchThreatModel(this.threatModel.id, { project_id: projectId })
        .subscribe({
          next: result => {
            if (result && this.threatModel) {
              this.threatModel.project_id = result.project_id;
              this._keepVersion(result);
              this.threatModel.modified_at = result.modified_at;
              this.cdr.detectChanges();
              this.logger.info('Project updated', {
                threatModelId: this.threatModel.id,
                projectId: projectId ?? 'none',
              });
            }
          },
          error: error => {
            this.notificationService.showRequestFailed(
              'save',
              'common.project',
              'Failed to update project',
              error,
            );
            // Rollback on error
            if (this.threatModel) {
              this.threatModel.project_id = previousProjectId;
              this.cdr.detectChanges();
            }
          },
        }),
    );
  }

  // ─── End Project Picker ───────────────────────────────────────────

  /**
   * Simplified field blur handler (mainly for UI state like issue URL editing)
   */
  onFieldBlur(fieldName: string, event: Event): void {
    // Only handle UI-specific blur logic now - auto-save is handled by form valueChanges
    if (fieldName === 'issue_uri') {
      this.onIssueUriBlur(event);
    }
  }

  /**
   * Issue URI blur handler for UI state management
   */
  onIssueUriBlur(_event: Event): void {
    // Update the display value for consistency
    const currentValue = (this.threatModelForm.get('issue_uri')?.value as string) || '';
    this.initialIssueUriValue = currentValue;
    this.isEditingIssueUri = false;
    // Auto-save is now handled by form valueChanges subscription
  }

  /**
   * Handles a URL dropped onto the issue URI container.
   * Sets the issue_uri form control value to the dropped URL.
   */
  onIssueUriUrlDropped(url: string): void {
    if (!this.canEdit) return;
    this.threatModelForm.get('issue_uri')?.setValue(url);
    this.threatModelForm.get('issue_uri')?.markAsDirty();
    this.initialIssueUriValue = url;
    this.isEditingIssueUri = false;
  }

  /**
   * Opens a dialog to create a new threat
   * If the user confirms, adds the threat to the threat model
   */
  addThreat(): void {
    this.openThreatEditor();
  }

  /**
   * Opens the threat page for editing an existing threat, or dialog for creating a new threat.
   * For existing threats, navigates to the full-page threat editor at /tm/:id/threat/:threatId.
   * For new threats, opens the dialog for quick creation.
   * @param threat Optional threat to edit or view
   * @param shapeType Optional shape type to filter applicable threat types (used for dialog creation)
   */
  openThreatEditor(threat?: Threat, shapeType?: string): void {
    if (!this.threatModel) {
      return;
    }

    // For existing threats, navigate to the full page
    if (threat?.id) {
      this.logger.debugComponent('TmEditComponent', 'Navigating to threat page', {
        threatId: threat.id,
        threatModelId: this.threatModel.id,
      });
      void this.router.navigate(['/tm', this.threatModel.id, 'threat', threat.id]);
      return;
    }

    // For create mode, use dialog
    this.openCreateThreatDialog(shapeType);
  }

  /**
   * Opens the threat editor dialog to create a new threat
   * @param shapeType Optional shape type to filter applicable threat types
   */
  private openCreateThreatDialog(shapeType?: string): void {
    if (!this.threatModel) {
      return;
    }

    // Get the current framework from the form (which may be different from saved model)
    const currentFrameworkName =
      (this.threatModelForm.get('threat_model_framework')?.value as string) ||
      this.threatModel?.threat_model_framework;

    // Find the framework model that matches the current framework selection
    const framework = this.frameworks.find(f => f.name === currentFrameworkName);

    if (!framework) {
      this.logger.warn('Framework not found for current selection', {
        currentFrameworkName,
        savedFramework: this.threatModel.threat_model_framework,
        availableFrameworks: this.frameworks.map(f => f.name),
      });
    } else {
      this.logger.debugComponent('TmEditComponent', 'Using framework for threat editor', {
        currentFrameworkName,
        frameworkThreatTypes: framework.threatTypes.map(tt => tt.name),
        shapeType: shapeType || 'none',
      });
    }

    // Extract diagram and cell data using the utility service
    const cellData = this.cellDataExtractionService.extractFromThreatModel(this.threatModel);

    const dialogData: ThreatEditorDialogData = {
      threatModelId: this.threatModel.id,
      mode: 'create',
      isReadOnly: !this.canEdit,
      diagrams: cellData.diagrams,
      cells: cellData.cells,
      assets: this.threatModel.assets?.map(a => ({ id: a.id, name: a.name, type: a.type })) || [],
      framework,
      shapeType,
    };

    this._subscriptions.add(
      this.dialogService.openThreatEditor(dialogData).subscribe(result => {
        if (!result || !this.threatModel) return;
        this._handleCreateThreatResult(result);
      }),
    );
  }

  /** Handle creating a new threat from dialog result. */
  private _handleCreateThreatResult(result: Partial<Threat>): void {
    if (!this.threatModel) return;
    this._subscriptions.add(
      this.threatCrud.createThreat(this.threatModel.id, result).subscribe({
        next: () => {
          if (this.threatModel) {
            this.loadThreats(this.threatModel.id);
          }
          this.updateFrameworkControlState();
        },
        error: error => {
          this.notificationService.showRequestFailed(
            'save',
            'common.objectTypes.threat',
            'Failed to create threat',
            error,
          );
        },
      }),
    );
  }

  /**
   * Deletes a threat from the threat model
   * @param threat The threat to delete
   * @param event The click event
   */
  deleteThreat(threat: Threat, event: Event): void {
    // Prevent event propagation to avoid opening the threat editor
    event.stopPropagation();
    // Remove focus from the button to restore non-focused state
    (event.target as HTMLElement)?.blur();

    if (!this.canEdit) {
      this.logger.warn('Cannot delete threat - insufficient permissions');
      return;
    }

    if (!this.threatModel || !this.threatModel.threats) {
      return;
    }

    // Show confirmation dialog
    const dialogData: DeleteConfirmationDialogData = {
      id: threat.id,
      name: threat.name,
      objectType: 'threat',
    };

    this._subscriptions.add(
      this.dialogService.openDeleteConfirmation(dialogData).subscribe(result => {
        if (!result?.confirmed || !this.threatModel || !this.threatModel.threats) return;
        this._subscriptions.add(
          this.threatCrud.deleteThreat(this.threatModel.id, threat.id).subscribe({
            next: success => {
              if (success && this.threatModel && this.threatModel.threats) {
                // Remove the threat from local state using filter (immutable)
                // and update data source for immediate UI refresh
                this.threatModel.threats = this.threatModel.threats.filter(t => t.id !== threat.id);
                this.threatsDataSource.data = this.threatModel.threats;

                // Update framework control state since we removed a threat
                this.updateFrameworkControlState();
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'delete',
                'common.objectTypes.threat',
                'Failed to delete threat',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Opens a dialog to create a new diagram
   * If the user confirms, adds the new diagram to the threat model
   */
  addDiagram(): void {
    if (!this.canEdit) {
      this.logger.warn('Cannot add diagram - insufficient permissions');
      return;
    }
    this._subscriptions.add(
      this.dialogService
        .openDiagramCreate({ threatModelName: this.threatModel?.name || '' })
        .subscribe(diagramData => {
          if (!diagramData || !this.threatModel) return;
          this._subscriptions.add(
            this.diagramCrud.createDiagram(this.threatModel.id, diagramData).subscribe({
              next: created => {
                if (!this.threatModel) return;
                this.diagrams = [...this.diagrams, created];
                this.totalDiagrams = this.totalDiagrams + 1;
                this.threatModel.diagrams = [...(this.threatModel.diagrams ?? []), created];
              },
              error: error =>
                this.notificationService.showRequestFailed(
                  'save',
                  'common.objectTypes.diagram',
                  'Failed to create diagram',
                  error,
                ),
            }),
          );
        }),
    );
  }

  /**
   * Deletes a diagram from the threat model
   * @param diagram The diagram to delete
   * @param event The click event
   */
  deleteDiagram(diagram: Diagram, event: Event): void {
    // Prevent event propagation to avoid navigating to the diagram
    event.stopPropagation();
    // Remove focus from the button to restore non-focused state
    (event.target as HTMLElement)?.blur();

    if (!this.threatModel || !this.threatModel.diagrams || !this.canEdit) {
      if (!this.canEdit) {
        this.logger.warn('Cannot delete diagram - insufficient permissions');
      }
      return;
    }

    // Show confirmation dialog
    const dialogData: DeleteConfirmationDialogData = {
      id: diagram.id,
      name: diagram.name,
      objectType: 'diagram',
    };

    this._subscriptions.add(
      this.dialogService.openDeleteConfirmation(dialogData).subscribe(result => {
        if (!result?.confirmed || !this.threatModel) return;
        this._subscriptions.add(
          this.diagramCrud.deleteDiagram(this.threatModel.id, diagram.id).subscribe({
            next: success => {
              if (success && this.threatModel && this.threatModel.diagrams) {
                // Remove the diagram from local state using filter (immutable)
                this.threatModel.diagrams = this.threatModel.diagrams.filter(
                  (d: string | Diagram) => (typeof d === 'string' ? d : d.id) !== diagram.id,
                );

                // Remove the diagram from the display array using filter
                // This triggers the setter which updates diagramsDataSource.data
                this.diagrams = this.diagrams.filter(d => d.id !== diagram.id);

                // Remove from DIAGRAMS_BY_ID map
                DIAGRAMS_BY_ID.delete(diagram.id);
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'delete',
                'common.objectTypes.diagram',
                'Failed to delete diagram',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Opens a dialog to create a new document
   * If the user confirms, adds the new document to the threat model
   */
  addDocument(uri?: string): void {
    if (!this.canEdit) {
      this.logger.warn('Cannot add document - insufficient permissions');
      return;
    }
    const dialogData: DocumentEditorDialogData = {
      mode: 'create',
      isReadOnly: !this.canEdit,
      threatModelId: this.threatModel?.id,
      ...(uri ? { document: { uri } as Document } : {}),
    };

    this._subscriptions.add(
      this.dialogService.openDocumentEditor(dialogData).subscribe(result => {
        if (!result || !this.threatModel) return;

        // Service-mode: the dialog already created the document in-place.
        if (result.createdDocument) {
          this.loadDocuments(this.threatModel.id);
          return;
        }

        this._subscriptions.add(
          this.documentCrud.createDocument(this.threatModel.id, result.values).subscribe({
            next: () => {
              if (this.threatModel) {
                this.loadDocuments(this.threatModel.id);
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'save',
                'common.objectTypes.document',
                'Failed to create document',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Handles a URL dropped onto the documents card.
   * Opens the create document dialog with the URI pre-populated.
   */
  onDocumentUrlDropped(url: string): void {
    if (!this.canEdit || this.dialog.openDialogs.length > 0) return;
    this.addDocument(url);
  }

  /**
   * Opens a dialog to edit a document
   * If the user confirms, updates the document in the threat model
   * @param document The document to edit
   * @param event The click event
   */
  editDocument(document: Document, event: Event): void {
    event.stopPropagation();
    (event.target as HTMLElement)?.blur();

    if (!this.threatModel) {
      return;
    }

    const dialogData: DocumentEditorDialogData = {
      document,
      mode: 'edit',
      isReadOnly: !this.canEdit,
      threatModelId: this.threatModel.id,
    };

    this._subscriptions.add(
      this.dialogService.openDocumentEditor(dialogData).subscribe(result => {
        if (!result || !this.threatModel) return;

        this._subscriptions.add(
          this.documentCrud.updateDocument(this.threatModel.id, document, result.values).subscribe({
            next: updatedDocument => {
              if (this.threatModel && this.threatModel.documents) {
                const index = this.threatModel.documents.findIndex(d => d.id === document.id);
                if (index !== -1) {
                  this.threatModel.documents[index] = updatedDocument;
                }
                this.documentsDataSource.data = this.threatModel.documents;
              }
            },
            error: error => {
              if (error instanceof LoadLatestError) this.loadDocuments(this.threatModel!.id);
              this.notificationService.showRequestFailed(
                'save',
                'common.objectTypes.document',
                'Failed to update document',
                error,
              );
            },
          }),
        );
      }),
    );
  }

  /**
   * Deletes a document from the threat model
   * @param document The document to delete
   * @param event The click event
   */
  deleteDocument(document: Document, event: Event): void {
    event.stopPropagation();
    (event.target as HTMLElement)?.blur();

    if (!this.canEdit) {
      this.logger.warn('Cannot delete document - insufficient permissions');
      return;
    }

    if (!this.threatModel || !this.threatModel.documents) {
      return;
    }

    const dialogData: DeleteConfirmationDialogData = {
      id: document.id,
      name: document.name,
      objectType: 'document',
    };

    this._subscriptions.add(
      this.dialogService.openDeleteConfirmation(dialogData).subscribe(result => {
        if (!result?.confirmed || !this.threatModel) return;

        this._subscriptions.add(
          this.documentCrud.deleteDocument(this.threatModel.id, document.id).subscribe({
            next: success => {
              if (success && this.threatModel && this.threatModel.documents) {
                this.threatModel.documents = this.threatModel.documents.filter(
                  d => d.id !== document.id,
                );
                this.documentsDataSource.data = this.threatModel.documents;
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'delete',
                'common.objectTypes.document',
                'Failed to delete document',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Opens a dialog to create a new source code repository reference
   * If the user confirms, adds the new source code to the threat model
   */
  addRepository(uri?: string): void {
    if (!this.canEdit) {
      this.logger.warn('Cannot add repository - insufficient permissions');
      return;
    }

    const dialogData: RepositoryEditorDialogData = {
      mode: 'create',
      isReadOnly: !this.canEdit,
      ...(uri ? { repository: { uri } as Repository } : {}),
    };

    this._subscriptions.add(
      this.dialogService.openRepositoryEditor(dialogData).subscribe(result => {
        if (!result || !this.threatModel) return;
        this._subscriptions.add(
          this.repositoryCrud.createRepository(this.threatModel.id, result).subscribe({
            next: () => {
              if (this.threatModel) {
                this.loadRepositories(this.threatModel.id);
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'save',
                'common.objectTypes.repository',
                'Failed to create repository',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Handles a URL dropped onto the repositories card.
   * Opens the create repository dialog with the URI pre-populated.
   */
  onRepositoryUrlDropped(url: string): void {
    if (!this.canEdit || this.dialog.openDialogs.length > 0) return;
    this.addRepository(url);
  }

  /**
   * Opens a dialog to edit a repository reference
   * If the user confirms, updates the repository in the threat model
   * @param repository The repository to edit
   * @param event The click event
   */
  editRepository(repository: Repository, event: Event): void {
    // Prevent event propagation
    event.stopPropagation();
    // Remove focus from the button to restore non-focused state
    (event.target as HTMLElement)?.blur();

    if (!this.threatModel) {
      return;
    }

    const dialogData: RepositoryEditorDialogData = {
      repository,
      mode: 'edit',
      isReadOnly: !this.canEdit,
    };

    this._subscriptions.add(
      this.dialogService.openRepositoryEditor(dialogData).subscribe(result => {
        if (!result || !this.threatModel) return;
        this._subscriptions.add(
          this.repositoryCrud.updateRepository(this.threatModel.id, repository, result).subscribe({
            next: updatedRepository => {
              if (this.threatModel && this.threatModel.repositories) {
                const index = this.threatModel.repositories.findIndex(r => r.id === repository.id);
                if (index !== -1) {
                  this.threatModel.repositories[index] = updatedRepository;
                }
                this.repositoriesDataSource.data = this.threatModel.repositories;
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'save',
                'common.objectTypes.repository',
                'Failed to update repository',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Deletes a repository reference from the threat model
   * @param repository The repository to delete
   * @param event The click event
   */
  deleteRepository(repository: Repository, event: Event): void {
    // Prevent event propagation
    event.stopPropagation();
    // Remove focus from the button to restore non-focused state
    (event.target as HTMLElement)?.blur();

    if (!this.canEdit) {
      this.logger.warn('Cannot delete repository - insufficient permissions');
      return;
    }

    if (!this.threatModel || !this.threatModel.repositories) {
      return;
    }

    // Show confirmation dialog (no typed confirmation for repositories - reference only)
    const dialogData: DeleteConfirmationDialogData = {
      id: repository.id,
      name: repository.name,
      objectType: 'repository',
    };

    this._subscriptions.add(
      this.dialogService.openDeleteConfirmation(dialogData).subscribe(result => {
        if (!result?.confirmed || !this.threatModel || !this.threatModel.repositories) return;
        this._subscriptions.add(
          this.repositoryCrud.deleteRepository(this.threatModel.id, repository.id).subscribe({
            next: success => {
              if (success && this.threatModel && this.threatModel.repositories) {
                // Remove the repository from local state using filter (immutable)
                // and update data source for immediate UI refresh
                this.threatModel.repositories = this.threatModel.repositories.filter(
                  r => r.id !== repository.id,
                );
                this.repositoriesDataSource.data = this.threatModel.repositories;
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'delete',
                'common.objectTypes.repository',
                'Failed to delete repository',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Opens the metadata dialog for a specific repository
   */
  openRepositoryMetadataDialog(repository: Repository, event: Event): void {
    event.stopPropagation();
    // Remove focus from the button to restore non-focused state
    (event.target as HTMLElement)?.blur();

    const dialogData: MetadataDialogData = {
      metadata: repository.metadata || [],
      isReadOnly: !this.canEdit,
      objectType: 'Repository',
      objectName: `${this.transloco.translate('common.objectTypes.repository')}: ${repository.name} (${repository.id})`,
    };

    this._subscriptions.add(
      this.dialogService.openMetadata(dialogData).subscribe(result => {
        if (!result || !this.threatModel) return;
        this._subscriptions.add(
          this.repositoryCrud
            .updateRepositoryMetadata(this.threatModel.id, repository.id, result)
            .subscribe({
              next: updatedMetadata => {
                if (updatedMetadata && this.threatModel && this.threatModel.repositories) {
                  const repositoryIndex = this.threatModel.repositories.findIndex(
                    r => r.id === repository.id,
                  );
                  if (repositoryIndex !== -1) {
                    this.threatModel.repositories[repositoryIndex].metadata = updatedMetadata;
                  }
                  this.logger.info('Updated repository metadata via API', {
                    repositoryId: repository.id,
                    metadata: updatedMetadata,
                  });
                }
              },
              error: error =>
                this.notificationService.showRequestFailed(
                  'save',
                  'common.metadata',
                  'Failed to update repository metadata',
                  error,
                ),
            }),
        );
      }),
    );
  }

  /**
   * Opens the dialog to create a new note
   */
  addNote(): void {
    if (!this.canEdit) {
      this.logger.warn('User does not have permission to create notes');
      return;
    }

    const dialogData: NoteEditorDialogData = {
      mode: 'create',
      entityType: 'threat_model',
      isReadOnly: !this.canEdit,
    };
    const dialogRef = this.dialogService.openNoteEditor(dialogData);

    // Subscribe to save events from the dialog
    const saveSubscription = dialogRef.componentInstance.saveEvent.subscribe(noteResult => {
      if (!this.threatModel) {
        return;
      }
      this._subscriptions.add(
        this.noteCrud.createNote(this.threatModel.id, noteResult).subscribe({
          next: createdNote => {
            if (this.threatModel) {
              this.loadNotes(this.threatModel.id);
              // Notify the dialog that the note was created
              dialogRef.componentInstance.setCreatedNoteId(createdNote.id);
            }
          },
          error: error =>
            this.notificationService.showRequestFailed(
              'save',
              'common.objectTypes.note',
              'Failed to create note',
              error,
            ),
        }),
      );
    });

    this._subscriptions.add(saveSubscription);

    this._subscriptions.add(
      dialogRef.afterClosed().subscribe((result: NoteEditorResult | undefined) => {
        if (!result || !this.threatModel) {
          return;
        }
        // Check if the note was already created via the save button
        if (result.wasCreated && result.noteId) {
          // Note was already created, update it if there are changes
          this._subscriptions.add(
            this.noteCrud
              .updateNote(this.threatModel.id, result.noteId, result.formValue)
              .subscribe({
                next: updatedNote => {
                  if (this.threatModel && this.threatModel.notes) {
                    const index = this.threatModel.notes.findIndex(n => n.id === result.noteId);
                    if (index !== -1) {
                      this.threatModel.notes[index] = updatedNote;
                    }
                    this.notesDataSource.data = this.threatModel.notes;
                    this.logger.info('Updated note via API', { note: updatedNote });
                  }
                },
                error: error =>
                  this.notificationService.showRequestFailed(
                    'save',
                    'common.objectTypes.note',
                    'Failed to update note',
                    error,
                  ),
              }),
          );
        } else {
          // Note was not created yet, create it now
          this._subscriptions.add(
            this.noteCrud.createNote(this.threatModel.id, result.formValue).subscribe({
              next: () => {
                if (this.threatModel) {
                  this.loadNotes(this.threatModel.id);
                }
              },
              error: error =>
                this.notificationService.showRequestFailed(
                  'save',
                  'common.objectTypes.note',
                  'Failed to create note',
                  error,
                ),
            }),
          );
        }
      }),
    );
  }

  /**
   * Navigates to the full-page note editor for an existing note.
   * For new notes, use addNote() which opens the dialog.
   */
  editNote(note: Note, event: Event): void {
    event.stopPropagation();
    (event.target as HTMLElement)?.blur();

    if (!this.threatModel) {
      return;
    }

    // Navigate to full-page note editor (same pattern as openThreatEditor)
    this.logger.info('Navigating to note page', {
      threatModelId: this.threatModel.id,
      noteId: note.id,
    });
    void this.router.navigate(['/tm', this.threatModel.id, 'note', note.id]);
  }

  /**
   * Deletes a note from the threat model
   */
  deleteNote(note: Note, event: Event): void {
    event.stopPropagation();
    (event.target as HTMLElement)?.blur();

    if (!this.threatModel || !this.threatModel.notes || !this.canEdit) {
      this.logger.warn('User does not have permission to delete notes');
      return;
    }

    // Show confirmation dialog
    const dialogData: DeleteConfirmationDialogData = {
      id: note.id,
      name: note.name,
      objectType: 'note',
    };
    this._subscriptions.add(
      this.dialogService.openDeleteConfirmation(dialogData).subscribe(result => {
        if (!result?.confirmed || !this.threatModel || !this.threatModel.notes) {
          return;
        }
        this._subscriptions.add(
          this.noteCrud.deleteNote(this.threatModel.id, note.id).subscribe({
            next: success => {
              if (success && this.threatModel && this.threatModel.notes) {
                // Remove the note from local state using filter (immutable)
                // and update data source for immediate UI refresh
                this.threatModel.notes = this.threatModel.notes.filter(n => n.id !== note.id);
                this.notesDataSource.data = this.threatModel.notes;
                this.logger.info('Deleted note', { noteId: note.id });
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'delete',
                'common.objectTypes.note',
                'Failed to delete note',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Downloads a note as a markdown file
   */
  downloadNote(note: Note, event: Event): void {
    event.stopPropagation();

    const content = note.content || '';
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.threatModel?.name || 'ThreatModel'}-${note.name}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    URL.revokeObjectURL(url);
  }

  /**
   * Downloads a diagram model in the specified format
   * @param diagram The diagram to download
   * @param format The format to download: 'json', 'yaml', or 'graphml'
   */
  downloadDiagramModel(diagram: Diagram, format: 'json' | 'yaml' | 'graphml'): void {
    if (!this.threatModel) {
      this.logger.warn('Cannot download diagram model: no threat model loaded');
      return;
    }

    this.logger.info('Downloading diagram model', {
      diagramId: diagram.id,
      diagramName: diagram.name,
      format,
    });

    this._subscriptions.add(
      this.diagramCrud.getDiagramModel(this.threatModel.id, diagram.id, format).subscribe({
        next: content => {
          const mimeType = this.formattingService.getMimeTypeForFormat(format);
          const extension = this.formattingService.getExtensionForFormat(format);
          const filename = this.formattingService.generateDiagramModelFilename(
            this.threatModel?.name,
            diagram.name,
            extension,
          );
          const blob = new Blob([content], { type: mimeType });

          this.handleDiagramModelExport(blob, filename, format).catch(error => {
            this.logger.error('Error downloading diagram model', error);
          });
        },
        error: error => {
          this.notificationService.showRequestFailed(
            'load',
            'common.objectTypes.diagram',
            'Error fetching diagram model from API',
            error,
          );
        },
      }),
    );
  }

  /**
   * Handle diagram model export using File System Access API with fallback
   */
  private async handleDiagramModelExport(
    blob: Blob,
    filename: string,
    format: 'json' | 'yaml' | 'graphml',
  ): Promise<void> {
    if ('showSaveFilePicker' in window) {
      try {
        this.logger.debugComponent('TmEdit', 'Using File System Access API for diagram model save');

        const fileTypes = this.getFileTypesForFormat(format);
        const fileHandle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: fileTypes,
        });

        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();

        this.logger.info('Diagram model saved successfully using File System Access API', {
          filename,
          format,
        });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          this.logger.debugComponent('TmEdit', 'Diagram model save cancelled by user');
          return;
        } else {
          this.logger.warn('File System Access API failed, falling back to download method', error);
        }
      }
    } else {
      this.logger.debugComponent(
        'TmEdit',
        'File System Access API not supported, using fallback download method',
      );
    }

    // Fallback method
    try {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      this.logger.info('Diagram model downloaded successfully using fallback method', {
        filename,
        format,
      });
    } catch (fallbackError) {
      this.logger.error('Both File System Access API and fallback method failed', fallbackError);
      throw fallbackError;
    }
  }

  /**
   * Get file types configuration for the save dialog based on format
   */
  private getFileTypesForFormat(
    format: 'json' | 'yaml' | 'graphml',
  ): { description: string; accept: Record<string, string[]> }[] {
    switch (format) {
      case 'json':
        return [{ description: 'JSON files', accept: { 'application/json': ['.json'] } }];
      case 'yaml':
        return [{ description: 'YAML files', accept: { 'application/x-yaml': ['.yaml', '.yml'] } }];
      case 'graphml':
        return [{ description: 'GraphML files', accept: { 'application/xml': ['.graphml'] } }];
      default:
        return [];
    }
  }

  /**
   * Opens the metadata dialog for a specific note
   */
  openNoteMetadataDialog(note: Note, event: Event): void {
    event.stopPropagation();
    (event.target as HTMLElement)?.blur();

    const dialogData: MetadataDialogData = {
      metadata: note.metadata || [],
      isReadOnly: !this.canEdit,
      objectType: 'Note',
      objectName: `${this.transloco.translate('common.objectTypes.note')}: ${note.name} (${note.id})`,
    };
    this._subscriptions.add(
      this.dialogService.openMetadata(dialogData).subscribe(result => {
        if (!result || !this.threatModel || !this.canEdit) {
          return;
        }
        this._subscriptions.add(
          this.noteCrud.updateNoteMetadata(this.threatModel.id, note.id, result).subscribe({
            next: updatedMetadata => {
              if (updatedMetadata && this.threatModel && this.threatModel.notes) {
                const noteIndex = this.threatModel.notes.findIndex(n => n.id === note.id);
                if (noteIndex !== -1) {
                  this.threatModel.notes[noteIndex].metadata = updatedMetadata;
                }
                this.logger.info('Updated note metadata via API', {
                  noteId: note.id,
                  metadata: updatedMetadata,
                });
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'save',
                'common.metadata',
                'Failed to update note metadata',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Opens the metadata dialog for a specific document
   */
  openDocumentMetadataDialog(document: Document, event: Event): void {
    event.stopPropagation();
    (event.target as HTMLElement)?.blur();

    const dialogData: MetadataDialogData = {
      metadata: document.metadata || [],
      isReadOnly: !this.canEdit,
      objectType: 'Document',
      objectName: `${this.transloco.translate('common.objectTypes.document')}: ${document.name} (${document.id})`,
    };

    this._subscriptions.add(
      this.dialogService.openMetadata(dialogData).subscribe(result => {
        if (!result || !this.threatModel) return;

        this._subscriptions.add(
          this.documentCrud
            .updateDocumentMetadata(this.threatModel.id, document.id, result)
            .subscribe({
              next: updatedMetadata => {
                if (updatedMetadata && this.threatModel && this.threatModel.documents) {
                  const documentIndex = this.threatModel.documents.findIndex(
                    d => d.id === document.id,
                  );
                  if (documentIndex !== -1) {
                    this.threatModel.documents[documentIndex].metadata = updatedMetadata;
                  }
                  this.logger.info('Updated document metadata via API', {
                    documentId: document.id,
                    metadata: updatedMetadata,
                  });
                }
              },
              error: error =>
                this.notificationService.showRequestFailed(
                  'save',
                  'common.metadata',
                  'Failed to update document metadata',
                  error,
                ),
            }),
        );
      }),
    );
  }

  cancel(): void {
    // Clear SVG caches before navigating away
    this.clearSvgCaches();
    void this.router.navigate(['/dashboard']);
  }

  /**
   * Opens the permissions dialog to manage threat model permissions
   */
  openPermissionsDialog(): void {
    if (!this.threatModel) {
      return;
    }

    // Capture original state for rollback on cancel or on a failed PATCH
    const originalAuthorizations: Authorization[] = this.threatModel.authorization
      ? (JSON.parse(JSON.stringify(this.threatModel.authorization)) as Authorization[])
      : [];
    const originalOwner: User = { ...this.threatModel.owner };
    const originalModifiedAt = this.threatModel.modified_at;

    const dialogData: PermissionsDialogData = {
      permissions: this.threatModel.authorization || [],
      owner: this.threatModel.owner,
      isReadOnly: !this.canManagePermissions, // Only owners can modify permissions
      onOwnerChange: (newOwner: User) => {
        if (this.threatModel) {
          this.threatModel.owner = newOwner;
          this.threatModel.modified_at = new Date().toISOString();
        }
      },
    };

    const dialogRef = this.dialog.open(PermissionsDialogComponent, {
      width: '1000px',
      maxWidth: '90vw',
      maxHeight: '80vh',
      data: dialogData,
    });

    this._subscriptions.add(
      dialogRef
        .afterClosed()
        .subscribe((result: { permissions: Authorization[]; owner: User } | undefined) => {
          if (!this.threatModel) {
            return;
          }

          // onOwnerChange writes the new owner through the moment "set as owner" is
          // clicked, but nothing is persisted until save. Cancelling has to put back
          // what was on screen before the dialog opened, or the page shows an owner
          // and a modified time the server never accepted until the next reload.
          if (!result) {
            this.threatModel.authorization = originalAuthorizations;
            this.threatModel.owner = originalOwner;
            this.threatModel.modified_at = originalModifiedAt;
            return;
          }

          // Prepare authorizations for API (parse subject, transform provider)
          const preparedAuthorizations = this.authorizationPrepare.prepareForApi(
            result.permissions,
          );

          // Update local state
          this.threatModel.authorization = preparedAuthorizations;
          this.threatModel.owner = result.owner;
          this.threatModel.modified_at = new Date().toISOString();

          // Create updates object with both authorization and owner if owner changed
          const updates: Partial<Pick<ThreatModel, 'authorization' | 'owner'>> = {
            authorization: preparedAuthorizations,
          };

          // Only include owner in updates if it changed (compare by composite key)
          const originalOwnerKey = `${originalOwner.provider}:${originalOwner.provider_id}`;
          const newOwnerKey = `${result.owner.provider}:${result.owner.provider_id}`;
          if (originalOwnerKey !== newOwnerKey) {
            updates.owner = result.owner;
          }

          // Update the threat model with PATCH and error handling
          this._subscriptions.add(
            this.threatModelService
              .patchThreatModel(this.threatModel.id, updates, this.threatModel.version)
              .subscribe({
                next: updatedModel => {
                  if (updatedModel && this.threatModel) {
                    this.threatModel.version = updatedModel.version;
                    // Also count saves of single fields that were answered before this one
                    this._keepVersion(updatedModel);
                    // Update the relevant fields from the result
                    // Note: authorization from server response should already have display_name filtered out
                    // by ThreatModelService.patchThreatModel(), but we defensively ensure it here as well
                    this.threatModel.authorization = updatedModel.authorization;
                    this.threatModel.owner = updatedModel.owner;
                    this.threatModel.modified_at = updatedModel.modified_at;
                  }
                },
                error: error => {
                  this.notificationService.showRequestFailed(
                    'save',
                    'common.objectTypes.permissions',
                    'Failed to update permissions',
                    error,
                  );

                  // Rollback state on error
                  if (this.threatModel) {
                    this.threatModel.authorization = originalAuthorizations;
                    this.threatModel.owner = originalOwner;
                    this.threatModel.modified_at = originalModifiedAt;
                  }
                  if (error instanceof LoadLatestError) this._loadLatestPermissions();
                },
              }),
          );
        }),
    );
  }

  /** Show the permissions that someone else saved. */
  private _loadLatestPermissions(): void {
    this._subscriptions.add(
      this.threatModelService.getThreatModelById(this.threatModel!.id, true).subscribe({
        next: latest => {
          if (!this.threatModel) return;
          this.threatModel.version = latest.version;
          this.threatModel.authorization = latest.authorization;
          this.threatModel.owner = latest.owner;
          this.threatModel.modified_at = latest.modified_at;
          this.cdr.detectChanges();
        },
        error: error =>
          this.notificationService.showRequestFailed(
            'load',
            'common.objectTypes.permissions',
            'Failed to load the latest permissions',
            error,
          ),
      }),
    );
  }

  /**
   * Opens the metadata dialog to manage threat model metadata
   */
  openMetadataDialog(): void {
    if (!this.threatModel) {
      return;
    }

    // Fetch fresh metadata from the API so the dialog reflects server state
    // (the cached this.threatModel.metadata can lag a prior save's response).
    this._subscriptions.add(
      this.threatModelService.getThreatModelMetadata(this.threatModel.id).subscribe({
        next: metadata => {
          if (!this.threatModel) return;
          this.threatModel.metadata = metadata || [];

          const dialogData: MetadataDialogData = {
            metadata: this.threatModel.metadata,
            isReadOnly: !this.canEdit,
            objectType: 'ThreatModel',
            objectName: `${this.transloco.translate('common.objectTypes.threatModel')}: ${this.threatModel.name} (${this.threatModel.id})`,
          };

          this._subscriptions.add(
            this.dialogService.openMetadata(dialogData).subscribe(result => {
              if (result && this.threatModel) {
                this._subscriptions.add(
                  this.threatModelService
                    .updateThreatModelMetadata(this.threatModel.id, result)
                    .subscribe({
                      next: updatedMetadata => {
                        if (updatedMetadata && this.threatModel) {
                          this.threatModel.metadata = updatedMetadata;
                          this.threatModel.modified_at = new Date().toISOString();
                        }
                      },
                      error: error =>
                        this.notificationService.showRequestFailed(
                          'save',
                          'common.metadata',
                          'Failed to update threat model metadata',
                          error,
                        ),
                    }),
                );
              }
            }),
          );
        },
        error: error =>
          this.notificationService.showRequestFailed(
            'load',
            'common.metadata',
            'Failed to fetch threat model metadata',
            error,
          ),
      }),
    );
  }

  /**
   * Opens the metadata dialog for a specific diagram
   */
  openDiagramMetadataDialog(diagram: Diagram, event: Event): void {
    event.stopPropagation();
    // Remove focus from the button to restore non-focused state
    (event.target as HTMLElement)?.blur();

    if (!this.threatModel) return;

    // Fetch metadata from API since list endpoint doesn't include it
    this._subscriptions.add(
      this.diagramCrud.getDiagramMetadata(this.threatModel.id, diagram.id).subscribe({
        next: metadata => {
          const dialogData: MetadataDialogData = {
            metadata: metadata || [],
            isReadOnly: !this.canEdit,
            objectType: 'Diagram',
            objectName: `${this.transloco.translate('common.objectTypes.diagram')}: ${diagram.name} (${diagram.id})`,
          };
          this._subscriptions.add(
            this.dialogService.openMetadata(dialogData).subscribe(result => {
              if (!result || !this.threatModel) return;
              this._subscriptions.add(
                this.diagramCrud
                  .updateDiagramMetadata(this.threatModel.id, diagram.id, result)
                  .subscribe({
                    next: updatedMetadata => {
                      if (updatedMetadata) {
                        this.logger.info('Updated diagram metadata via API', {
                          diagramId: diagram.id,
                          metadata: updatedMetadata,
                        });
                      }
                    },
                    error: error =>
                      this.notificationService.showRequestFailed(
                        'save',
                        'common.metadata',
                        'Failed to update diagram metadata',
                        error,
                      ),
                  }),
              );
            }),
          );
        },
        error: error =>
          this.notificationService.showRequestFailed(
            'load',
            'common.metadata',
            'Failed to fetch diagram metadata',
            error,
          ),
      }),
    );
  }

  /**
   * Opens the metadata dialog for a specific threat
   */
  openThreatMetadataDialog(threat: Threat, event: Event): void {
    event.stopPropagation();
    // Remove focus from the button to restore non-focused state
    (event.target as HTMLElement)?.blur();

    if (!this.threatModel) return;

    // Fetch metadata from API since the threat list endpoint doesn't include it (#1076)
    this._subscriptions.add(
      this.threatCrud.getThreatMetadata(this.threatModel.id, threat.id).subscribe({
        next: metadata => {
          const loadedThreat = this.threatModel?.threats?.find(t => t.id === threat.id);
          if (loadedThreat) loadedThreat.metadata = metadata || [];
          const dialogData: MetadataDialogData = {
            metadata: metadata || [],
            isReadOnly: !this.canEdit,
            objectType: 'Threat',
            objectName: `${this.transloco.translate('common.objectTypes.threat')}: ${threat.name} (${threat.id})`,
          };
          this._subscriptions.add(
            this.dialogService.openMetadata(dialogData).subscribe(result => {
              if (!result || !this.threatModel) return;
              this._subscriptions.add(
                this.threatCrud
                  .updateThreatMetadata(this.threatModel.id, threat.id, result)
                  .subscribe({
                    next: updatedMetadata => {
                      const listThreat = this.threatModel?.threats?.find(t => t.id === threat.id);
                      if (updatedMetadata && listThreat) {
                        listThreat.metadata = updatedMetadata;
                        listThreat.modified_at = new Date().toISOString();
                      }
                      this.logger.info('Updated threat metadata via API', {
                        threatId: threat.id,
                        threatName: threat.name,
                        metadata: updatedMetadata,
                      });
                    },
                    error: error =>
                      this.notificationService.showRequestFailed(
                        'save',
                        'common.metadata',
                        'Failed to update threat metadata',
                        error,
                      ),
                  }),
              );
            }),
          );
        },
        error: error => {
          this.logger.error('Failed to fetch threat metadata', error);
          this.snackBar.open(
            this.transloco.translate('common.metadataLoadFailed'),
            this.transloco.translate('common.close'),
            { duration: 5000 },
          );
        },
      }),
    );
  }

  /**
   * Opens the repository view (placeholder for future functionality)
   */
  openRepositoryView(): void {
    // TODO: Implement repository view functionality
    this.logger.info('Repository view clicked - functionality to be implemented');
  }

  /**
   * Generates and saves a PDF report for the current threat model
   */
  async openReport(): Promise<void> {
    if (!this.threatModel) {
      this.logger.warn('Cannot generate report: no threat model loaded');
      return;
    }

    try {
      await this.threatModelReportService.generateReport(this.threatModel);

      this.logger.info('PDF report generation completed successfully');
    } catch (error) {
      this.notificationService.showRequestFailed(
        'load',
        'common.objectTypes.report',
        'Failed to generate PDF report',
        error,
      );
    }
  }

  /**
   * Navigate to the Timmy chat page for the current threat model.
   */
  openChat(): void {
    if (!this.threatModel) return;
    void this.router.navigate(['/tm', this.threatModel.id, 'chat']);
  }

  /**
   * Navigate to the audit trail page for the current threat model (all entities).
   */
  openAuditTrail(): void {
    if (!this.threatModel) return;
    void this.router.navigate(['/tm', this.threatModel.id, 'audit']);
  }

  /**
   * Navigate to the audit trail page scoped to a specific sub-entity.
   */
  openEntityAuditTrail(
    objectType: string,
    entityId: string,
    entityName: string,
    event?: MouseEvent,
  ): void {
    if (event) event.stopPropagation();
    if (!this.threatModel) return;
    void this.router.navigate(['/tm', this.threatModel.id, 'audit'], {
      queryParams: { objectType, objectId: entityId, entityName },
    });
  }

  downloadToDesktop(): void {
    if (!this.threatModel) {
      this.logger.warn('Cannot download threat model: no threat model loaded');
      return;
    }

    this.logger.info('Opening export dialog for threat model', {
      threatModelId: this.threatModel.id,
      threatModelName: this.threatModel.name,
    });

    const dialogRef = this.dialog.open<ExportDialogComponent, ExportDialogData, ExportDialogResult>(
      ExportDialogComponent,
      {
        width: '450px',
        data: {
          threatModelName: this.threatModel.name,
          fetchObservable: this.threatModelService.exportThreatModel(this.threatModel.id),
        },
        disableClose: true,
      },
    );

    this._subscriptions.add(
      dialogRef.afterClosed().subscribe(result => {
        if (!result) return;
        void this.triggerDownload(result.blob, result.filename);
      }),
    );
  }

  /**
   * Trigger a file download using the File System Access API with fallback.
   * Must be called within a user activation context (e.g., from a dialog
   * afterClosed callback triggered by a user click).
   */
  private async triggerDownload(blob: Blob, filename: string): Promise<void> {
    if ('showSaveFilePicker' in window) {
      try {
        const fileHandle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [
            {
              description: 'JSON files',
              accept: { 'application/json': ['.json'] },
            },
          ],
        });

        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();

        this.logger.info('Threat model saved via File System Access API', { filename });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          this.logger.debugComponent('TmEdit', 'Save cancelled by user');
          return;
        }
        this.logger.warn('File System Access API failed, using fallback', error);
      }
    }

    // Fallback: anchor element download
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    this.logger.info('Threat model downloaded via fallback method', { filename });
  }

  /**
   * Check if the threat model has any threats defined
   * Used to determine if the framework control should be disabled
   * @returns true if threats exist, false otherwise
   */
  hasThreats(): boolean {
    return !!(this.threatModel?.threats && this.threatModel.threats.length > 0);
  }

  /**
   * Update the framework control's disabled state based on whether threats exist
   * The framework cannot be changed once threats are defined to maintain data consistency
   * Also respects read-only mode permissions
   */
  private updateFrameworkControlState(): void {
    const frameworkControl = this.threatModelForm.get('threat_model_framework');
    if (frameworkControl) {
      if (this.hasThreats() || !this.canEdit) {
        frameworkControl.disable();
      } else {
        frameworkControl.enable();
      }
    }
  }

  /** Gets the appropriate Material icon for a diagram based on its type. */
  getDiagramIcon(diagram: Diagram): string {
    return this.formattingService.getDiagramIcon(diagram);
  }

  /** Gets tooltip text for a diagram icon showing the diagram type. */
  getDiagramTooltip(diagram: Diagram): string {
    return this.formattingService.getDiagramTooltip(diagram);
  }

  /**
   * Compute SVG data for all diagrams to prevent change detection loops
   */
  private computeDiagramSvgData(): void {
    this.diagramSvgValidation.clear();
    this.diagramSvgDataUrls.clear();

    this._diagrams.forEach(diagram => {
      if (diagram.image?.svg) {
        // Create cache key from diagram ID and SVG data
        const cacheKey = `${diagram.id}-${diagram.image.svg.substring(0, 50)}`;

        // Check validation
        let isValid: boolean;
        if (this.svgCacheService.hasValidationCache(cacheKey)) {
          isValid = this.svgCacheService.getValidationCache(cacheKey)!;
        } else {
          isValid = this.formattingService.isValidBase64Svg(diagram.image.svg);
          this.svgCacheService.setValidationCache(cacheKey, isValid);
        }
        this.diagramSvgValidation.set(diagram.id, isValid);

        // Check data URL
        if (isValid) {
          let dataUrl: string;
          const processedCacheKey = `${cacheKey}-processed`;
          if (this.svgCacheService.hasDataUrlCache(processedCacheKey)) {
            dataUrl = this.svgCacheService.getDataUrlCache(processedCacheKey)!;
          } else {
            // Create data URL directly from processed SVG - scaling handled by CSS
            dataUrl = `data:image/svg+xml;base64,${diagram.image.svg}`;
            this.svgCacheService.setDataUrlCache(processedCacheKey, dataUrl);
          }
          this.diagramSvgDataUrls.set(diagram.id, dataUrl);
        }
      }
    });
  }

  /**
   * Check if a diagram has a valid SVG image for thumbnail display
   * @param diagram The diagram object
   * @returns True if the diagram has valid SVG data
   */
  hasSvgImage(diagram: Diagram): boolean {
    return this.diagramSvgValidation.get(diagram.id) || false;
  }

  /**
   * Get the SVG data URL for a diagram thumbnail
   * @param diagram The diagram object
   * @returns SVG data URL or empty string
   */
  getSvgDataUrl(diagram: Diagram): string {
    return this.diagramSvgDataUrls.get(diagram.id) || '';
  }

  /**
   * Handle framework change - log the change for debugging purposes
   * @param oldFramework The previous framework name
   * @param newFramework The new framework name
   */
  private handleFrameworkChange(oldFramework: string, newFramework: string): void {
    this.logger.info('Framework changed', {
      oldFramework,
      newFramework,
      threatCount: this.threatModel?.threats?.length || 0,
    });

    // Framework control should be disabled if threats exist, so this should only
    // happen when there are no existing threats, but we log it for debugging
    if (this.threatModel?.threats && this.threatModel.threats.length > 0) {
      this.logger.warn(
        'Framework change detected with existing threats - this should not be possible',
        {
          oldFramework,
          newFramework,
          threatCount: this.threatModel.threats.length,
        },
      );
    }
  }

  /**
   * Saves of single fields raise the version that the permissions are saved with. They can be
   * answered out of order; a gap that stays is a save by someone else, and keeps the held version.
   */
  private _keepVersion(saved: ThreatModel): void {
    let held = this.threatModel!.version;
    if (held === undefined || saved.version === undefined) return;
    this._ownVersions.add(saved.version);
    while (this._ownVersions.delete(held + 1)) held++;
    this.threatModel!.version = held;
  }

  /**
   * Trigger auto-save by emitting to the auto-save subject
   * This will be debounced to prevent excessive API calls
   */
  private autoSaveThreatModel(): void {
    this.logger.info('Auto-save triggered');
    this._autoSaveSubject.next();
  }

  /**
   * Perform the actual auto-save operation with enhanced error handling
   * This method is called after debouncing
   */
  private performAutoSave(): void {
    // this.logger.debugComponent('TmEdit', 'performAutoSave called', {
    //   threatModelExists: !!this.threatModel,
    //   formValid: this.threatModelForm.valid,
    //   isNewThreatModel: this.isNewThreatModel,
    //   isLoadingInitialData: this._isLoadingInitialData,
    //   threatModelId: this.threatModel?.id,
    //   canEdit: this.canEdit,
    // });

    if (
      !this.threatModel ||
      this.threatModelForm.invalid ||
      this._isLoadingInitialData ||
      !this.canEdit ||
      this._isSaving
    ) {
      this.logger.debugComponent('TmEdit', 'Auto-save skipped due to conditions', {
        threatModelExists: !!this.threatModel,
        formValid: this.threatModelForm.valid,
        isLoadingInitialData: this._isLoadingInitialData,
        canEdit: this.canEdit,
        isSaving: this._isSaving,
      });
      return;
    }

    // Get current form values and check if they've changed
    const formValues = this.threatModelForm.getRawValue() as ThreatModelFormValues;
    if (!this.hasFormChanged(formValues)) {
      this.logger.info('Auto-save skipped: no unsaved changes');
      return;
    }

    // Build a partial update containing only changed fields. The service
    // also strips authorization/owner defensively.
    const updates = this.autoSaveService.buildUpdates(formValues, this._originalFormValues!);
    const safeUpdates = updates as Record<string, unknown>;

    // Log what fields are being updated
    this.logger.info('Auto-save PATCH request', {
      threatModelId: this.threatModel.id,
      updateKeys: Object.keys(safeUpdates),
    });

    // Set saving flag to prevent concurrent saves
    this._isSaving = true;

    // Save to server with PATCH (only changed fields)
    this._subscriptions.add(
      this.threatModelService.patchThreatModel(this.threatModel.id, safeUpdates).subscribe({
        next: result => {
          this._isSaving = false;
          if (result && this.threatModel) {
            // Update the threat model with server response
            Object.keys(updates).forEach(key => {
              (this.threatModel as unknown as Record<string, unknown>)[key] = (
                result as unknown as Record<string, unknown>
              )[key];
            });
            this.threatModel.modified_at = result.modified_at;
            this._keepVersion(result);
            // Always sync status_updated with server (server manages this timestamp field)
            // This ensures the UI reflects the latest timestamp after any status change
            if ('status_updated' in result) {
              this.threatModel.status_updated = result.status_updated;
            }
            // Trigger change detection to ensure UI reflects updated timestamps
            this.cdr.detectChanges();

            // Update original form values with what we just saved
            this.updateOriginalFormValues(formValues);

            // Check if user made additional changes while save was in flight
            // If so, trigger another save cycle
            const currentFormValues = this.threatModelForm.getRawValue() as ThreatModelFormValues;
            if (this.hasFormChanged(currentFormValues)) {
              this.logger.info('Detected changes made during save, triggering follow-up save');
              this._autoSaveSubject.next();
            }

            // Reset form dirty state so save button dims/disables
            this.threatModelForm.markAsPristine();

            this.logger.info('Auto-saved threat model changes', {
              threatModelId: this.threatModel.id,
              savedFields: Object.keys(updates),
              name: this.threatModel.name,
            });
          }
        },
        error: error => {
          this._isSaving = false;
          this.notificationService.showRequestFailed(
            'save',
            'common.objectTypes.threatModel',
            'Auto-save failed for threat model',
            error,
          );
        },
      }),
    );
  }

  /**
   * Load diagrams for the threat model with pagination
   * Always uses API call for server-side pagination
   */
  private loadDiagrams(threatModelId: string): void {
    this._subscriptions.add(
      this.diagramCrud
        .loadDiagrams(threatModelId, this.diagramsPageIndex, this.diagramsPageSize)
        .subscribe({
          next: page => {
            this.diagrams = page.diagrams;
            this.totalDiagrams = page.total;

            // Update DIAGRAMS_BY_ID map with real diagram data
            page.diagrams.forEach(diagram => DIAGRAMS_BY_ID.set(diagram.id, diagram));

            // Update threat model diagrams property for consistency
            if (this.threatModel) {
              this.threatModel.diagrams = page.diagrams;
            }
          },
          error: error =>
            this.notificationService.showRequestFailed(
              'load',
              'common.objectTypes.diagrams',
              'Failed to load diagrams',
              error,
            ),
        }),
    );
  }

  /**
   * Handle diagrams page change
   */
  onDiagramsPageChange(event: { pageIndex: number; pageSize: number }): void {
    this.diagramsPageIndex = event.pageIndex;
    this.diagramsPageSize = event.pageSize;
    if (this.threatModel) {
      this.loadDiagrams(this.threatModel.id);
    }
  }

  /**
   * Load documents for the threat model using separate API call with pagination
   */
  private loadDocuments(threatModelId: string): void {
    this._subscriptions.add(
      this.documentCrud
        .loadDocuments(threatModelId, this.documentsPageIndex, this.documentsPageSize)
        .subscribe({
          next: page => {
            if (this.threatModel) {
              this.threatModel.documents = page.documents;
              this.documentsDataSource.data = page.documents;
              this.totalDocuments = page.total;
            }
          },
          error: error =>
            this.notificationService.showRequestFailed(
              'load',
              'common.objectTypes.documents',
              'Failed to load documents',
              error,
            ),
        }),
    );
  }

  /**
   * Handle documents page change
   */
  onDocumentsPageChange(event: { pageIndex: number; pageSize: number }): void {
    this.documentsPageIndex = event.pageIndex;
    this.documentsPageSize = event.pageSize;
    if (this.threatModel) {
      this.loadDocuments(this.threatModel.id);
    }
  }

  /**
   * Load repositories for the threat model using separate API call with pagination
   */
  private loadRepositories(threatModelId: string): void {
    this._subscriptions.add(
      this.repositoryCrud
        .loadRepositories(threatModelId, this.repositoriesPageIndex, this.repositoriesPageSize)
        .subscribe({
          next: page => {
            if (this.threatModel) {
              this.threatModel.repositories = page.repositories;
              this.repositoriesDataSource.data = page.repositories;
              this.totalRepositories = page.total;
            }
          },
          error: error =>
            this.notificationService.showRequestFailed(
              'load',
              'common.objectTypes.repositories',
              'Failed to load repositories',
              error,
            ),
        }),
    );
  }

  /**
   * Handle repositories page change
   */
  onRepositoriesPageChange(event: { pageIndex: number; pageSize: number }): void {
    this.repositoriesPageIndex = event.pageIndex;
    this.repositoriesPageSize = event.pageSize;
    if (this.threatModel) {
      this.loadRepositories(this.threatModel.id);
    }
  }

  /** Gets the appropriate Material icon for an asset type. */
  getAssetTypeIcon(type?: string): string {
    return this.formattingService.getAssetTypeIcon(type);
  }

  /**
   * Load assets for the threat model using separate API call with pagination
   */
  private loadAssets(threatModelId: string): void {
    // Initialize assets array to empty array to ensure it exists
    if (this.threatModel) {
      this.threatModel.assets = [];
    }

    this._subscriptions.add(
      this.assetCrud
        .loadAssets(threatModelId, this.assetsPageIndex, this.assetsPageSize)
        .subscribe({
          next: page => {
            if (this.threatModel) {
              this.threatModel.assets = page.assets;
              this.assetsDataSource.data = page.assets;
              this.totalAssets = page.total;
            }
          },
          error: error => {
            this.notificationService.showRequestFailed(
              'load',
              'common.objectTypes.assets',
              'Failed to load assets',
              error,
            );
            if (this.threatModel) {
              this.threatModel.assets = [];
              this.assetsDataSource.data = [];
              this.totalAssets = 0;
            }
          },
        }),
    );
  }

  /**
   * Handle assets page change
   */
  onAssetsPageChange(event: { pageIndex: number; pageSize: number }): void {
    this.assetsPageIndex = event.pageIndex;
    this.assetsPageSize = event.pageSize;
    if (this.threatModel) {
      this.loadAssets(this.threatModel.id);
    }
  }

  /** Snapshot the component's current threat query state (page + sort + filters). */
  private buildThreatQueryState(): ThreatQueryState {
    return {
      pageIndex: this.threatsPageIndex,
      pageSize: this.threatsPageSize,
      sortActive: this.threatSortActive,
      sortDirection: this.threatSortDirection,
      filters: this.threatFilters,
    };
  }

  /**
   * Load threats for the threat model using API with filters, sorting, and pagination
   */
  private loadThreats(threatModelId: string): void {
    this._subscriptions.add(
      this.threatCrud.loadThreats(threatModelId, this.buildThreatQueryState()).subscribe({
        next: page => {
          if (this.threatModel) {
            this.threatModel.threats = page.threats;
            this.threatsDataSource.data = page.threats;
            this.totalThreats = page.total;
          }
        },
        error: error => {
          this.notificationService.showRequestFailed(
            'load',
            'common.objectTypes.threats',
            'Failed to load threats',
            error,
          );
          if (this.threatModel) {
            this.threatModel.threats = [];
            this.threatsDataSource.data = [];
            this.totalThreats = 0;
          }
        },
      }),
    );
  }

  /** Reload threats and persist current filter state */
  private loadThreatsAndSaveState(): void {
    if (this.threatModel) {
      this.loadThreats(this.threatModel.id);
      this.saveThreatCardState();
    }
  }

  /**
   * Handle threats page change
   */
  onThreatsPageChange(event: { pageIndex: number; pageSize: number }): void {
    this.threatsPageIndex = event.pageIndex;
    this.threatsPageSize = event.pageSize;
    this.loadThreatsAndSaveState();
  }

  /** Handle threat name filter input */
  onThreatNameFilterChange(value: string): void {
    this.threatNameFilterChanged$.next(value);
  }

  /** Handle server-side filter change (dropdowns, toggles) — immediate reload */
  onThreatFilterChange(): void {
    this.threatsPageIndex = 0;
    this.loadThreatsAndSaveState();
  }

  /** Handle sort change from the threats table header */
  onThreatSortChange(sort: { active: string; direction: 'asc' | 'desc' | '' }): void {
    this.threatSortActive = sort.active;
    this.threatSortDirection = sort.direction;
    this.threatsPageIndex = 0;
    this.loadThreatsAndSaveState();
  }

  /** Clear all threat filters and reset to defaults */
  clearAllThreatFilters(): void {
    this.threatFilters = createDefaultThreatFilters();
    this.threatsPageIndex = 0;
    this.showAdvancedThreatFilters = false;
    this.loadThreatsAndSaveState();
  }

  /** Toggle the mitigated filter: null → true → false → null */
  toggleMitigatedFilter(): void {
    if (this.threatFilters.mitigated === null) {
      this.threatFilters.mitigated = true;
    } else if (this.threatFilters.mitigated === true) {
      this.threatFilters.mitigated = false;
    } else {
      this.threatFilters.mitigated = null;
    }
    this.onThreatFilterChange();
  }

  get hasActiveThreatFilters(): boolean {
    return hasAnyThreatFilters(this.threatFilters);
  }

  get hasAdvancedThreatFiltersActive(): boolean {
    return hasAdvancedThreatFilters(this.threatFilters);
  }

  /** Update threat type options from the current framework */
  private updateThreatTypeOptions(): void {
    if (!this.threatModel) return;
    const frameworkName = this.threatModel.threat_model_framework || 'STRIDE';
    const framework = this.frameworks.find(f => f.name === frameworkName);
    this.threatTypeOptions = framework?.threatTypes?.map(tt => tt.name) ?? [];
  }

  /** Save current threat card state for later restoration */
  private saveThreatCardState(): void {
    if (!this.threatModel) return;
    this.threatFilterStateService.saveState({
      threatModelId: this.threatModel.id,
      filters: { ...this.threatFilters },
      sortActive: this.threatSortActive,
      sortDirection: this.threatSortDirection,
      pageIndex: this.threatsPageIndex,
      pageSize: this.threatsPageSize,
      showAdvancedFilters: this.showAdvancedThreatFilters,
    });
  }

  /** Restore threat card state if returning to the same threat model */
  private restoreThreatCardState(threatModelId: string): void {
    const saved = this.threatFilterStateService.getState(threatModelId);
    if (saved) {
      this.threatFilters = { ...saved.filters };
      this.threatSortActive = saved.sortActive;
      this.threatSortDirection = saved.sortDirection;
      this.threatsPageIndex = saved.pageIndex;
      this.threatsPageSize = saved.pageSize;
      this.showAdvancedThreatFilters = saved.showAdvancedFilters;
    }
  }

  /**
   * Opens the dialog to create a new asset
   */
  addAsset(): void {
    if (!this.canEdit) {
      this.logger.warn('User does not have permission to create assets');
      return;
    }

    const dialogData: AssetEditorDialogData = {
      mode: 'create',
      isReadOnly: !this.canEdit,
    };

    this._subscriptions.add(
      this.dialogService.openAssetEditor(dialogData).subscribe(result => {
        if (!result || !this.threatModel) return;
        this._subscriptions.add(
          this.assetCrud.createAsset(this.threatModel.id, result).subscribe({
            next: () => {
              if (this.threatModel) {
                this.loadAssets(this.threatModel.id);
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'save',
                'common.objectTypes.asset',
                'Failed to create asset',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Loads addons from server and caches filtered lists by object type
   */
  private loadAddons(): void {
    this._subscriptions.add(
      this.addonService.list().subscribe({
        next: response => {
          const addons = response.addons ?? [];
          this.logger.debug('Addon API response', {
            count: addons.length,
            ids: addons.map(a => a.id),
          });
          this.filterAndCacheAddons(addons);
        },
        error: error => {
          this.filterAndCacheAddons([]);
          this.notificationService.showRequestFailed(
            'load',
            'common.addons',
            'Failed to load addons',
            error,
          );
        },
      }),
    );
  }

  /**
   * Filters addons by object type and caches them
   */
  private filterAndCacheAddons(addons: Addon[]): void {
    const filterByType = (type: AddonObjectType): Addon[] =>
      addons.filter(addon => addon.objects?.includes(type));

    this.addonsForThreatModel = filterByType('threat_model');
    this.addonsForAsset = filterByType('asset');
    this.addonsForThreat = filterByType('threat');
    this.addonsForDiagram = filterByType('diagram');
    this.addonsForNote = filterByType('note');
    this.addonsForDocument = filterByType('document');
    this.addonsForRepository = filterByType('repository');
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
   * Opens the dialog to edit an existing asset
   */
  editAsset(asset: Asset, event: Event): void {
    event.stopPropagation();
    (event.target as HTMLElement)?.blur();

    const dialogData: AssetEditorDialogData = {
      mode: 'edit',
      asset: { ...asset },
      isReadOnly: !this.canEdit,
    };

    this._subscriptions.add(
      this.dialogService.openAssetEditor(dialogData).subscribe(result => {
        if (!result || !this.threatModel) return;
        this._subscriptions.add(
          this.assetCrud.updateAsset(this.threatModel.id, asset, result).subscribe({
            next: updatedAsset => {
              if (this.threatModel && this.threatModel.assets) {
                const index = this.threatModel.assets.findIndex(a => a.id === asset.id);
                if (index !== -1) {
                  this.threatModel.assets[index] = updatedAsset;
                }
                this.assetsDataSource.data = this.threatModel.assets;
                this.logger.info('Updated asset via API', { asset: updatedAsset });
              }
            },
            error: error => {
              if (error instanceof LoadLatestError) this.loadAssets(this.threatModel!.id);
              this.notificationService.showRequestFailed(
                'save',
                'common.objectTypes.asset',
                'Failed to update asset',
                error,
              );
            },
          }),
        );
      }),
    );
  }

  /**
   * Deletes an asset from the threat model
   */
  deleteAsset(asset: Asset, event: Event): void {
    event.stopPropagation();
    (event.target as HTMLElement)?.blur();

    if (!this.threatModel || !this.threatModel.assets || !this.canEdit) {
      this.logger.warn('User does not have permission to delete assets');
      return;
    }

    // Show confirmation dialog
    const dialogData: DeleteConfirmationDialogData = {
      id: asset.id,
      name: asset.name,
      objectType: 'asset',
    };

    this._subscriptions.add(
      this.dialogService.openDeleteConfirmation(dialogData).subscribe(result => {
        if (!result?.confirmed || !this.threatModel || !this.threatModel.assets) return;
        this._subscriptions.add(
          this.assetCrud.deleteAsset(this.threatModel.id, asset.id).subscribe({
            next: success => {
              if (success && this.threatModel && this.threatModel.assets) {
                // Remove the asset from local state using filter (immutable)
                // and update data source for immediate UI refresh
                this.threatModel.assets = this.threatModel.assets.filter(a => a.id !== asset.id);
                this.assetsDataSource.data = this.threatModel.assets;
                this.logger.info('Deleted asset', { assetId: asset.id });
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'delete',
                'common.objectTypes.asset',
                'Failed to delete asset',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Opens the metadata dialog for a specific asset
   */
  openAssetMetadataDialog(asset: Asset, event: Event): void {
    event.stopPropagation();
    (event.target as HTMLElement)?.blur();

    const dialogData: MetadataDialogData = {
      metadata: asset.metadata || [],
      isReadOnly: !this.canEdit,
      objectType: 'Asset',
      objectName: `${this.transloco.translate('common.objectTypes.asset')}: ${asset.name} (${asset.id})`,
    };

    this._subscriptions.add(
      this.dialogService.openMetadata(dialogData).subscribe(result => {
        if (!result || !this.threatModel || !this.canEdit) return;
        this._subscriptions.add(
          this.assetCrud.updateAssetMetadata(this.threatModel.id, asset.id, result).subscribe({
            next: updatedMetadata => {
              if (updatedMetadata && this.threatModel && this.threatModel.assets) {
                const assetIndex = this.threatModel.assets.findIndex(a => a.id === asset.id);
                if (assetIndex !== -1) {
                  this.threatModel.assets[assetIndex].metadata = updatedMetadata;
                }
                this.logger.info('Updated asset metadata via API', {
                  assetId: asset.id,
                  metadata: updatedMetadata,
                });
              }
            },
            error: error =>
              this.notificationService.showRequestFailed(
                'save',
                'common.metadata',
                'Failed to update asset metadata',
                error,
              ),
          }),
        );
      }),
    );
  }

  /**
   * Load notes for the threat model using separate API call with pagination
   */
  private loadNotes(threatModelId: string): void {
    // Initialize notes array to empty array to ensure it exists
    if (this.threatModel) {
      this.threatModel.notes = [];
    }
    this._subscriptions.add(
      this.noteCrud.loadNotes(threatModelId, this.notesPageIndex, this.notesPageSize).subscribe({
        next: page => {
          if (this.threatModel) {
            this.threatModel.notes = page.notes;
            this.notesDataSource.data = page.notes;
            this.totalNotes = page.total;
          }
        },
        error: error => {
          this.notificationService.showRequestFailed(
            'load',
            'common.objectTypes.notes',
            'Failed to load notes',
            error,
          );
          if (this.threatModel) {
            this.threatModel.notes = [];
            this.notesDataSource.data = [];
            this.totalNotes = 0;
          }
        },
      }),
    );
  }

  /**
   * Handle notes page change
   */
  onNotesPageChange(event: { pageIndex: number; pageSize: number }): void {
    this.notesPageIndex = event.pageIndex;
    this.notesPageSize = event.pageSize;
    if (this.threatModel) {
      this.loadNotes(this.threatModel.id);
    }
  }

  /**
   * Handle mouse enter on diagram thumbnail to show hover preview
   * @param diagramId The ID of the diagram to preview
   */
  onThumbnailHover(diagramId: string): void {
    // Clear any existing timeout
    if (this.hoverTimeout) {
      clearTimeout(this.hoverTimeout);
    }

    // Set hover with delay
    this.hoverTimeout = setTimeout(() => {
      this.hoveredDiagramId = diagramId;
    }, 300);
  }

  /**
   * Handle mouse leave on diagram thumbnail to hide hover preview
   */
  onThumbnailLeave(): void {
    // Clear timeout if hover hasn't triggered yet
    if (this.hoverTimeout) {
      clearTimeout(this.hoverTimeout);
      this.hoverTimeout = null;
    }

    // Hide preview immediately
    this.hoveredDiagramId = null;
  }

  /**
   * Get the SVG data URL for the currently hovered diagram
   * @returns SVG data URL or empty string if no diagram is hovered
   */
  getHoveredDiagramSvgUrl(): string {
    if (!this.hoveredDiagramId) {
      return '';
    }

    const diagram = this.diagrams?.find(d => d.id === this.hoveredDiagramId);
    return diagram ? this.getSvgDataUrl(diagram) : '';
  }

  // ========== Addon Invocation Methods ==========

  /**
   * Set the addon context for row-level invocation
   * Called when a row-level addon submenu opens (by click, hover or keyboard)
   */
  setAddonRowContext(type: AddonObjectType, id: string, name: string, metadata?: Metadata[]): void {
    this.currentAddonRowContext = { type, id, name, metadata };
    // Threats from the list endpoint carry no metadata (#1076); load it for
    // addon parameters that read metadata keys.
    if (type === 'threat' && this.threatModel) {
      this._subscriptions.add(
        this.threatCrud.getThreatMetadata(this.threatModel.id, id).subscribe({
          next: loaded => {
            if (
              this.currentAddonRowContext?.type === 'threat' &&
              this.currentAddonRowContext.id === id
            ) {
              this.currentAddonRowContext = {
                ...this.currentAddonRowContext,
                metadata: loaded || [],
              };
            }
          },
          error: error =>
            this.notificationService.showRequestFailed(
              'load',
              'common.metadata',
              'Failed to fetch threat metadata for addon',
              error,
            ),
        }),
      );
    }
  }

  /**
   * Clear addon row context
   * Called when a row-level addon menu is closed
   */
  clearAddonRowContext(): void {
    this.currentAddonRowContext = null;
  }

  /**
   * Opens the invoke addon dialog
   * @param addon The addon to invoke
   * @param objectType The object type for context
   * @param isBulk True for card-level (all objects), false for row-level
   * @param objectId Optional object ID (for row-level invocations)
   * @param objectName Optional object name for display
   */
  private openInvokeAddonDialog(
    addon: Addon,
    objectType: AddonObjectType,
    isBulk: boolean,
    objectId?: string,
    objectName?: string,
    metadata?: Metadata[],
  ): void {
    if (!this.threatModel) {
      this.logger.error('Cannot invoke addon: no threat model loaded');
      return;
    }

    const dialogData: InvokeAddonDialogData = {
      addon,
      threatModelId: this.threatModel.id,
      threatModelName: this.threatModel.name,
      objectType,
      isBulk,
      objectId,
      objectName,
      metadata,
    };

    const dialogRef = this.dialog.open(InvokeAddonDialogComponent, {
      width: '550px',
      maxHeight: '90vh',
      data: dialogData,
    });

    this._subscriptions.add(
      dialogRef.afterClosed().subscribe((result: InvokeAddonDialogResult | undefined) => {
        if (result?.submitted && result.response) {
          const message = this.transloco.translate('addons.invokeDialog.invocationQueued');
          this.snackBar.open(message, '', { duration: 3000 });
          this.logger.info('Addon invocation queued', {
            addon_id: addon.id,
            invocation_id: result.response.invocation_id,
          });
        }
      }),
    );
  }

  /**
   * Invoke addon with current row context
   * Called from row-level addon menu items
   */
  invokeAddonWithRowContext(addon: Addon): void {
    if (!this.currentAddonRowContext) {
      this.logger.warn('No row context set for addon invocation');
      return;
    }
    this.openInvokeAddonDialog(
      addon,
      this.currentAddonRowContext.type,
      false,
      this.currentAddonRowContext.id,
      this.currentAddonRowContext.name,
      this.currentAddonRowContext.metadata,
    );
  }

  // Card-level addon invocation methods (bulk operations)

  /**
   * Invoke addon for the threat model (card-level)
   */
  invokeAddonForThreatModel(addon: Addon): void {
    this.openInvokeAddonDialog(
      addon,
      'threat_model',
      true,
      undefined,
      undefined,
      this.threatModel?.metadata,
    );
  }

  /**
   * Invoke addon for assets (card-level)
   */
  invokeAddonForAssets(addon: Addon): void {
    this.openInvokeAddonDialog(addon, 'asset', true);
  }

  /**
   * Invoke addon for threats (card-level)
   */
  invokeAddonForThreats(addon: Addon): void {
    this.openInvokeAddonDialog(addon, 'threat', true);
  }

  /**
   * Invoke addon for diagrams (card-level)
   */
  invokeAddonForDiagrams(addon: Addon): void {
    this.openInvokeAddonDialog(addon, 'diagram', true);
  }

  /**
   * Invoke addon for notes (card-level)
   */
  invokeAddonForNotes(addon: Addon): void {
    this.openInvokeAddonDialog(addon, 'note', true);
  }

  /**
   * Invoke addon for documents (card-level)
   */
  invokeAddonForDocuments(addon: Addon): void {
    this.openInvokeAddonDialog(addon, 'document', true);
  }

  /**
   * Invoke addon for repositories (card-level)
   */
  invokeAddonForRepositories(addon: Addon): void {
    this.openInvokeAddonDialog(addon, 'repository', true);
  }
}
