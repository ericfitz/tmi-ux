// This project uses vitest for all unit tests, with native vitest syntax
// This project uses playwright for all integration tests
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project
import '@angular/compiler';

import { vi, expect, beforeEach, describe, it } from 'vitest';
import { of, throwError, BehaviorSubject, Subject, Subscription } from 'rxjs';
import { FormBuilder } from '@angular/forms';

import { ThreatPageComponent } from './threat-page.component';
import { CVSSScore, ThreatModel, Threat, User } from '../../models/threat-model.model';
import {
  createTestUser,
  createTypedMockLoggerService,
  createTypedMockRouter,
  type MockLoggerService,
  type MockRouter,
} from '../../../../../testing/mocks';
import { partialMock } from '@testing/partial-mock';
import { HttpErrorResponse } from '@angular/common/http';
import type { MatSnackBar } from '@angular/material/snack-bar';
import type { TranslocoService } from '@jsverse/transloco';
import { NotificationService } from '@app/shared/services/notification.service';
import { LoadLatestError } from '@app/shared/utils/http-error.utils';

// Mock interfaces
interface MockActivatedRoute {
  snapshot: {
    paramMap: {
      get: ReturnType<typeof vi.fn>;
    };
    data: Record<string, unknown>;
  };
}

interface MockSnackBar {
  open: ReturnType<typeof vi.fn>;
}

interface MockDialog {
  open: ReturnType<typeof vi.fn>;
}

interface MockLanguageService {
  currentLanguage$: BehaviorSubject<{ code: string; rtl: boolean }>;
  direction$: BehaviorSubject<'ltr' | 'rtl'>;
}

interface MockTranslocoService {
  translate: ReturnType<typeof vi.fn>;
  getActiveLang: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
}

interface MockThreatModelService {
  getDiagramById?: ReturnType<typeof vi.fn>;
  updateThreat: ReturnType<typeof vi.fn>;
  getThreat: ReturnType<typeof vi.fn>;
  deleteThreat: ReturnType<typeof vi.fn>;
  getThreatMetadata: ReturnType<typeof vi.fn>;
  updateThreatMetadata: ReturnType<typeof vi.fn>;
}

interface MockAuthorizationService {
  canEdit$: BehaviorSubject<boolean>;
}

interface MockCellDataExtractionService {
  extractFromThreatModel: ReturnType<typeof vi.fn>;
}

interface MockFrameworkService {
  loadAllFrameworks: ReturnType<typeof vi.fn>;
}

interface MockAddonService {
  list: ReturnType<typeof vi.fn>;
}

interface MockCweService {
  loadWeaknesses: ReturnType<typeof vi.fn>;
}

type Deps = ConstructorParameters<typeof ThreatPageComponent>;

describe('ThreatPageComponent', () => {
  let component: ThreatPageComponent;
  let route: MockActivatedRoute;
  let router: MockRouter;
  let fb: FormBuilder;
  let snackBar: MockSnackBar;
  let dialog: MockDialog;
  let loggerService: MockLoggerService;
  let languageService: MockLanguageService;
  let translocoService: MockTranslocoService;
  let threatModelService: MockThreatModelService;
  let authorizationService: MockAuthorizationService;
  let cellDataExtractionService: MockCellDataExtractionService;
  let frameworkService: MockFrameworkService;
  let addonService: MockAddonService;
  let cweService: MockCweService;

  const mockThreat: Threat = {
    id: 'threat-1',
    version: 3,
    threat_model_id: 'tm-1',
    name: 'Test Threat',
    description: 'Test description',
    severity: 'high',
    threat_type: ['Spoofing'],
    created_at: '2024-01-01T00:00:00Z',
    modified_at: '2024-01-01T00:00:00Z',
    metadata: [],
    cwe_id: ['CWE-79', 'CWE-89'],
    cvss: [{ vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', score: 9.8 }],
  };

  const mockUser: User = createTestUser();

  const mockThreatModel: ThreatModel = {
    id: 'tm-1',
    name: 'Test Threat Model',
    description: 'Test description',
    threat_model_framework: 'STRIDE',
    threats: [mockThreat],
    assets: [],
    diagrams: [],
    documents: [],
    notes: [],
    repositories: [],
    authorization: [],
    owner: mockUser,
    created_by: mockUser,
    created_at: '2024-01-01T00:00:00Z',
    modified_at: '2024-01-01T00:00:00Z',
    metadata: [],
  };

  const storedMetadata = [
    { key: 'creation-agent', value: 'tmi-tf' },
    { key: 'run_id', value: 'ace18002-3d78-4ffc-804d-0c46f1419ce4' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    // The threat list endpoint returns threats with empty inline metadata (#1076)
    mockThreat.metadata = [];

    route = {
      snapshot: {
        paramMap: {
          get: vi.fn((key: string) => {
            if (key === 'id') return 'tm-1';
            if (key === 'threatId') return 'threat-1';
            return null;
          }),
        },
        data: {
          threatModel: mockThreatModel,
        },
      },
    };

    router = createTypedMockRouter();
    fb = new FormBuilder();
    snackBar = { open: vi.fn() };
    dialog = { open: vi.fn() };
    loggerService = createTypedMockLoggerService();
    languageService = {
      currentLanguage$: new BehaviorSubject<{ code: string; rtl: boolean }>({
        code: 'en-US',
        rtl: false,
      }),
      direction$: new BehaviorSubject<'ltr' | 'rtl'>('ltr'),
    };
    translocoService = {
      translate: vi.fn((key: string) => key),
      getActiveLang: vi.fn().mockReturnValue('en-US'),
      load: vi.fn().mockReturnValue(of({})),
    };
    threatModelService = {
      updateThreat: vi.fn().mockReturnValue(of(mockThreat)),
      // As stored: what the page was opened with, and the version the copy there lacks
      getThreat: vi.fn(() => {
        const model = (route.snapshot.data as { threatModel: ThreatModel }).threatModel;
        return of({ ...model.threats![0], version: 3 });
      }),
      deleteThreat: vi.fn().mockReturnValue(of(true)),
      getThreatMetadata: vi.fn().mockReturnValue(of(storedMetadata)),
      updateThreatMetadata: vi.fn((_tm: string, _id: string, md: unknown) => of(md)),
    };
    authorizationService = {
      canEdit$: new BehaviorSubject(true),
    };
    cellDataExtractionService = {
      extractFromThreatModel: vi.fn().mockReturnValue({ diagrams: [], cells: [] }),
    };
    frameworkService = {
      loadAllFrameworks: vi.fn().mockReturnValue(
        of([
          {
            name: 'STRIDE',
            threatTypes: [
              { name: 'Spoofing', appliesTo: [] },
              { name: 'Tampering', appliesTo: [] },
            ],
          },
        ]),
      ),
    };
    addonService = {
      list: vi.fn().mockReturnValue(of({ addons: [], total: 0, limit: 0, offset: 0 })),
    };
    cweService = {
      loadWeaknesses: vi.fn().mockReturnValue(of([])),
    };

    component = new ThreatPageComponent(
      partialMock<Deps[0]>(route),
      partialMock<Deps[1]>(router),
      fb,
      partialMock<Deps[3]>(snackBar),
      partialMock<Deps[4]>(dialog),
      loggerService,
      partialMock<Deps[6]>(languageService),
      partialMock<Deps[7]>(translocoService),
      partialMock<Deps[8]>(threatModelService),
      partialMock<Deps[9]>(authorizationService),
      partialMock<Deps[10]>(cellDataExtractionService),
      partialMock<Deps[11]>(frameworkService),
      partialMock<Deps[12]>(addonService),
      partialMock<Deps[13]>(cweService),
      // The real one, because which failures it leaves out is under test
      new NotificationService(
        partialMock<MatSnackBar>(snackBar),
        loggerService,
        partialMock<TranslocoService>(translocoService),
      ),
    );
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('ngOnInit', () => {
    it('should load threat model and threat from route data', () => {
      component.ngOnInit();

      expect(component.threatModelId).toBe('tm-1');
      expect(component.threatId).toBe('threat-1');
      expect(component.threatModel).toBe(mockThreatModel);
      expect(component.threat).toEqual({ ...mockThreat, metadata: storedMetadata });
    });

    it('should navigate to dashboard if threat model is not found', () => {
      route.snapshot.data = {};
      component.ngOnInit();

      expect(router.navigate).toHaveBeenCalledWith(['/dashboard']);
    });

    it('should navigate to threat model page if threat is not found', () => {
      route.snapshot.data = {
        threatModel: { ...mockThreatModel, threats: [] },
      };
      component.ngOnInit();

      expect(snackBar.open).toHaveBeenCalledTimes(1);
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });

    it('should subscribe to canEdit$ and update form editability', () => {
      component.ngOnInit();
      expect(component.canEdit).toBe(true);

      authorizationService.canEdit$.next(false);
      expect(component.canEdit).toBe(false);
    });
  });

  describe('save', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should not save if form is invalid', () => {
      component.threatForm.get('name')?.setValue('');
      component.save();
      expect(threatModelService.updateThreat).not.toHaveBeenCalled();
    });

    it('should not save if user cannot edit', () => {
      authorizationService.canEdit$.next(false);
      component.threatForm.markAsDirty();
      component.save();
      expect(threatModelService.updateThreat).not.toHaveBeenCalled();
    });

    it('should save threat and navigate back on success', () => {
      component.threatForm.markAsDirty();
      component.save();

      expect(threatModelService.updateThreat).toHaveBeenCalledWith(
        'tm-1',
        'threat-1',
        expect.objectContaining({ name: 'Test Threat' }),
        3,
      );
      expect(snackBar.open).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });
  });

  it('edits the stored threat, not the copy in the threat model, which has no version (#1157)', () => {
    const stored = new Subject<Threat>();
    threatModelService.getThreat.mockReturnValue(stored);
    component.ngOnInit();
    expect(component.threatForm.disabled).toBe(true);

    stored.next({ ...mockThreat, name: 'Stored', cwe_id: ['CWE-79'], version: 7 });
    stored.complete();
    expect(component.threatForm.enabled).toBe(true);
    component.save();

    expect(threatModelService.updateThreat).toHaveBeenCalledWith(
      'tm-1',
      'threat-1',
      expect.objectContaining({ name: 'Stored', cwe_id: ['CWE-79'] }),
      7,
    );
  });

  it('can load the stored threat again after a failure (#1171)', () => {
    threatModelService.getThreat.mockReturnValueOnce(throwError(() => new Error('offline')));
    component.ngOnInit();
    expect(component.threatLoadFailed).toBe(true);
    expect(component.threatForm.disabled).toBe(true);

    component.loadThreat();

    expect(component.threatLoadFailed).toBe(false);
    expect(component.threatForm.enabled).toBe(true);
  });

  it('fills the form again when the user wants the version that someone else saved (#1157)', () => {
    component.ngOnInit();
    threatModelService.updateThreat.mockReturnValue(throwError(() => new LoadLatestError()));
    threatModelService.getThreat.mockReturnValue(of({ ...mockThreat, name: 'Theirs', version: 4 }));
    router.navigate.mockClear();
    snackBar.open.mockClear();

    component.save();

    expect(component.threatForm.get('name')?.value).toBe('Theirs');
    expect(router.navigate).not.toHaveBeenCalled();
    expect(snackBar.open).not.toHaveBeenCalled();

    component.save();
    expect(threatModelService.updateThreat.mock.calls.at(-1)?.[3]).toBe(4);
  });

  describe('metadata (#1076)', () => {
    it('loads the threat metadata from the metadata sub-resource on init', () => {
      component.ngOnInit();

      expect(threatModelService.getThreatMetadata).toHaveBeenCalledWith('tm-1', 'threat-1');
      expect(component.threat?.metadata).toEqual(storedMetadata);
    });

    it('opens the metadata dialog with the loaded metadata', () => {
      dialog.open.mockReturnValue({ afterClosed: vi.fn().mockReturnValue(of(undefined)) });
      component.ngOnInit();

      component.openMetadataDialog();

      expect(dialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          data: expect.objectContaining({ metadata: storedMetadata, isReadOnly: false }),
        }),
      );
    });

    it('persists metadata returned by the dialog through the bulk endpoint', () => {
      const edited = [{ key: 'reviewed', value: 'yes' }];
      dialog.open.mockReturnValue({ afterClosed: vi.fn().mockReturnValue(of(edited)) });
      component.ngOnInit();

      component.openMetadataDialog();

      expect(threatModelService.updateThreatMetadata).toHaveBeenCalledWith(
        'tm-1',
        'threat-1',
        edited,
      );
      expect(component.threat?.metadata).toEqual(edited);
    });

    it('does not persist when the dialog is cancelled', () => {
      dialog.open.mockReturnValue({ afterClosed: vi.fn().mockReturnValue(of(undefined)) });
      component.ngOnInit();

      component.openMetadataDialog();

      expect(threatModelService.updateThreatMetadata).not.toHaveBeenCalled();
    });

    it('sends the stored metadata on save so the PUT does not clear it', () => {
      component.ngOnInit();
      component.threatForm.markAsDirty();

      component.save();

      expect(threatModelService.updateThreat).toHaveBeenCalledWith(
        'tm-1',
        'threat-1',
        expect.objectContaining({ metadata: storedMetadata }),
        3,
      );
    });

    it('blocks save and warns when loading the stored threat failed', () => {
      threatModelService.getThreatMetadata.mockReturnValue(throwError(() => new Error('boom')));
      component.ngOnInit();
      component.threatForm.markAsDirty();

      component.save();

      expect(threatModelService.updateThreat).not.toHaveBeenCalled();
      expect(snackBar.open).toHaveBeenCalledWith(
        'common.requestFailed.load',
        'common.close',
        expect.anything(),
      );
    });

    it('blocks save and the metadata dialog until the metadata has loaded', () => {
      const pending = new Subject<{ key: string; value: string }[]>();
      threatModelService.getThreatMetadata.mockReturnValue(pending);
      dialog.open.mockReturnValue({ afterClosed: vi.fn().mockReturnValue(of(undefined)) });
      component.ngOnInit();
      component.threatForm.markAsDirty();

      component.save();
      component.openMetadataDialog();
      expect(threatModelService.updateThreat).not.toHaveBeenCalled();
      expect(dialog.open).not.toHaveBeenCalled();

      pending.next(storedMetadata);
      pending.complete();
      component.save();
      expect(threatModelService.updateThreat).toHaveBeenCalledWith(
        'tm-1',
        'threat-1',
        expect.objectContaining({ metadata: storedMetadata }),
        3,
      );
    });
  });

  describe('saved associations that cannot be resolved (#968)', () => {
    const load = (threat: Partial<Threat>): void => {
      route.snapshot.data = {
        threatModel: {
          ...mockThreatModel,
          diagrams: [{ id: 'd1', name: 'D1' }],
          threats: [{ ...mockThreat, ...threat }],
        },
      };
      threatModelService.getDiagramById = vi.fn(() => throwError(() => new Error('boom')));
      component.ngOnInit();
    };

    it.each([
      ['a diagram that is not listed', { diagram_id: 'gone', cell_id: 'c1', asset_id: 'a9' }],
      ['a failed cell load', { diagram_id: 'd1', cell_id: 'c1' }],
      ['a cell without a diagram', { cell_id: 'c1' }],
    ])('keeps the saved ids with %s', (_case, saved: Partial<Threat>) => {
      load(saved);

      component.save();

      expect(threatModelService.updateThreat.mock.calls[0][2]).toMatchObject(saved);
      expect(component.cellOptions.map(c => c.id)).toContain('c1');
    });

    it('tells the user when the cells do not load (#1168)', () => {
      load({ diagram_id: 'd1' });

      expect(snackBar.open).toHaveBeenCalledWith(
        'common.requestFailed.load',
        'common.close',
        expect.anything(),
      );
    });

    it('clears the cell when the user picks another diagram', () => {
      load({ diagram_id: 'gone', cell_id: 'c1' });

      component.threatForm.controls['diagram_id'].setValue('d1');

      expect(component.threatForm.controls['cell_id'].value).toBe('');
    });
  });

  describe('failed requests (#1175)', () => {
    const shown = (): unknown[] => snackBar.open.mock.calls.map(call => call[0] as unknown);

    it('tells the user when frameworks or addons do not load', () => {
      frameworkService.loadAllFrameworks.mockReturnValue(throwError(() => new Error('boom')));
      component.ngOnInit();
      expect(shown()).toEqual(['common.requestFailed.load']);

      snackBar.open.mockClear();
      frameworkService.loadAllFrameworks.mockReturnValue(of([]));
      addonService.list.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      component.ngOnInit();
      expect(shown()).toEqual(['common.requestFailed.load']);
    });

    it.each([
      [400, []],
      [403, []],
      [500, ['common.requestFailed.delete', 'common.requestFailed.save']],
    ])('reports a failed delete and metadata save on a %s once', (status, messages) => {
      component.ngOnInit();
      component.canEdit = true;
      snackBar.open.mockClear();
      const fail = (): unknown => throwError(() => new HttpErrorResponse({ status }));
      threatModelService.deleteThreat.mockReturnValue(fail());
      threatModelService.updateThreatMetadata.mockReturnValue(fail());

      dialog.open.mockReturnValue({ afterClosed: () => of({ confirmed: true }) });
      component.deleteThreat();
      dialog.open.mockReturnValue({ afterClosed: () => of([]) });
      component.openMetadataDialog();

      expect(threatModelService.updateThreatMetadata).toHaveBeenCalledTimes(1);
      expect(shown()).toEqual(messages);
    });
  });

  describe('deleteThreat', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should not delete if user cannot edit', () => {
      authorizationService.canEdit$.next(false);
      component.deleteThreat();
      expect(dialog.open).not.toHaveBeenCalled();
      expect(threatModelService.deleteThreat).not.toHaveBeenCalled();
    });

    it('should delete threat and navigate back when confirmed', () => {
      const mockDialogRef = {
        afterClosed: vi.fn().mockReturnValue(of({ confirmed: true })),
      };
      dialog.open = vi.fn().mockReturnValue(mockDialogRef);

      component.deleteThreat();

      expect(dialog.open).toHaveBeenCalled();
      expect(threatModelService.deleteThreat).toHaveBeenCalledWith('tm-1', 'threat-1');
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });

    it('should not delete when user cancels confirmation', () => {
      const mockDialogRef = {
        afterClosed: vi.fn().mockReturnValue(of({ confirmed: false })),
      };
      dialog.open = vi.fn().mockReturnValue(mockDialogRef);

      component.deleteThreat();

      expect(dialog.open).toHaveBeenCalled();
      expect(threatModelService.deleteThreat).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should navigate back immediately if form is not dirty', () => {
      component.cancel();
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });

    it('should prompt for confirmation if form is dirty', () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      component.threatForm.markAsDirty();
      component.cancel();

      expect(window.confirm).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });

    it('should not navigate if user cancels confirmation', () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      component.threatForm.markAsDirty();
      component.cancel();

      expect(router.navigate).not.toHaveBeenCalled();
    });
  });

  describe('navigateBack', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should navigate to threat model page', () => {
      component.navigateBack();
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });
  });

  describe('issue URI helpers', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should validate a valid URL', () => {
      expect(component.isValidUrl('https://example.com')).toBe(true);
      expect(component.isValidUrl('http://example.com/issue/123')).toBe(true);
    });

    it('should reject invalid URLs', () => {
      expect(component.isValidUrl('')).toBe(false);
      expect(component.isValidUrl('not-a-url')).toBe(false);
      expect(component.isValidUrl('   ')).toBe(false);
    });

    it('should open valid URI in new tab', () => {
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      component.openUriInNewTab('https://example.com');
      expect(openSpy).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer');
      openSpy.mockRestore();
    });

    it('should not open invalid URI in new tab', () => {
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      component.openUriInNewTab('not-a-url');
      expect(openSpy).not.toHaveBeenCalled();
      openSpy.mockRestore();
    });
  });

  describe('CWE ID management', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should populate CWE IDs from threat data', () => {
      expect(component.threatForm.get('cwe_id')?.value).toEqual(['CWE-79', 'CWE-89']);
    });

    it('should open CWE picker dialog', () => {
      const mockAfterClosed = { subscribe: vi.fn() };
      dialog.open.mockReturnValue({ afterClosed: () => ({ pipe: () => mockAfterClosed }) });

      component.openCwePicker();

      expect(dialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          data: expect.objectContaining({
            existingCweIds: ['CWE-79', 'CWE-89'],
          }),
        }),
      );
    });

    it('should remove a CWE ID', () => {
      component.removeCweId('CWE-79');

      expect(component.threatForm.get('cwe_id')?.value).not.toContain('CWE-79');
      expect(component.threatForm.get('cwe_id')?.value).toContain('CWE-89');
    });

    it('should not remove a CWE ID that does not exist', () => {
      component.removeCweId('CWE-999');

      expect(component.threatForm.get('cwe_id')?.value).toEqual(['CWE-79', 'CWE-89']);
    });

    it('should mark form dirty when removing a CWE ID', () => {
      component.threatForm.markAsPristine();
      component.removeCweId('CWE-79');

      expect(component.threatForm.dirty).toBe(true);
    });

    it('should return CWE name from map via getCweName', () => {
      component['cweNameMap'].set('CWE-79', 'Improper Neutralization of Input');
      expect(component.getCweName('CWE-79')).toBe('Improper Neutralization of Input');
    });

    it('should return CWE ID as fallback when name not in map', () => {
      expect(component.getCweName('CWE-999')).toBe('CWE-999');
    });
  });

  describe('CVSS entry management', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should populate CVSS entries from threat data', () => {
      const cvssValues = component.threatForm.get('cvss')?.value as CVSSScore[];
      expect(cvssValues).toHaveLength(1);
      expect(cvssValues[0].vector).toBe('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H');
      expect(cvssValues[0].score).toBe(9.8);
    });

    it('should open CVSS calculator dialog with existing versions', () => {
      const mockAfterClosed = { subscribe: vi.fn() };
      dialog.open.mockReturnValue({ afterClosed: () => ({ pipe: () => mockAfterClosed }) });

      component.openCvssCalculator();

      expect(dialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          data: expect.objectContaining({
            existingVersions: ['3.1'],
          }),
        }),
      );
    });

    it('canAddCvss should be true when only one version exists', () => {
      expect(component.canAddCvss).toBe(true);
    });

    it('canAddCvss should be false when both versions exist', () => {
      const current = component.threatForm.get('cvss')?.value as CVSSScore[];
      component.threatForm.patchValue({
        cvss: [
          ...current,
          {
            vector: 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N',
            score: 9.3,
          },
        ],
      });
      expect(component.canAddCvss).toBe(false);
    });

    it('canAddCvss should re-enable after removing all entries of a version', () => {
      const current = component.threatForm.get('cvss')?.value as CVSSScore[];
      component.threatForm.patchValue({
        cvss: [
          ...current,
          {
            vector: 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N',
            score: 9.3,
          },
        ],
      });
      expect(component.canAddCvss).toBe(false);

      // Remove the 4.0 entry (index 1)
      component.removeCvssEntry(1);
      expect(component.canAddCvss).toBe(true);
    });

    it('should open CVSS calculator dialog for editing', () => {
      const mockAfterClosed = { subscribe: vi.fn() };
      dialog.open.mockReturnValue({ afterClosed: () => ({ pipe: () => mockAfterClosed }) });

      component.editCvssEntry(0);

      expect(dialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          data: expect.objectContaining({
            existingEntry: expect.objectContaining({
              vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
            }),
            existingIndex: 0,
          }),
        }),
      );
    });

    it('should not edit with invalid index', () => {
      component.editCvssEntry(5);
      expect(dialog.open).not.toHaveBeenCalled();
    });

    it('should remove a CVSS entry by index', () => {
      component.removeCvssEntry(0);

      const cvssValues = component.threatForm.get('cvss')?.value as CVSSScore[];
      expect(cvssValues).toHaveLength(0);
    });

    it('should not remove with invalid index', () => {
      component.removeCvssEntry(5);

      const cvssValues = component.threatForm.get('cvss')?.value as CVSSScore[];
      expect(cvssValues).toHaveLength(1);
    });

    it('should mark form dirty when removing a CVSS entry', () => {
      component.threatForm.markAsPristine();
      component.removeCvssEntry(0);

      expect(component.threatForm.dirty).toBe(true);
    });
  });

  describe('save with CWE and CVSS', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should include cwe_id and cvss in save payload', () => {
      component.threatForm.markAsDirty();
      component.save();

      expect(threatModelService.updateThreat).toHaveBeenCalledWith(
        'tm-1',
        'threat-1',
        expect.objectContaining({
          cwe_id: ['CWE-79', 'CWE-89'],
          cvss: [{ vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', score: 9.8 }],
        }),
        3,
      );
    });

    it('should send empty array for empty cwe_id array', () => {
      component.threatForm.patchValue({ cwe_id: [] });
      component.threatForm.markAsDirty();
      component.save();

      expect(threatModelService.updateThreat).toHaveBeenCalledWith(
        'tm-1',
        'threat-1',
        expect.objectContaining({
          cwe_id: [],
        }),
        3,
      );
    });

    it('should send empty array for empty cvss array', () => {
      component.threatForm.patchValue({ cvss: [] });
      component.threatForm.markAsDirty();
      component.save();

      expect(threatModelService.updateThreat).toHaveBeenCalledWith(
        'tm-1',
        'threat-1',
        expect.objectContaining({
          cvss: [],
        }),
        3,
      );
    });

    it('should include ssvc in save payload', () => {
      const ssvc = {
        decision: 'Immediate',
        methodology: 'CISA',
        vector: 'SSVCv2/E:A/A:S/T:T/B:S/',
      };
      component.threatForm.patchValue({ ssvc });
      component.threatForm.markAsDirty();
      component.save();

      expect(threatModelService.updateThreat).toHaveBeenCalledWith(
        'tm-1',
        'threat-1',
        expect.objectContaining({ ssvc }),
        3,
      );
    });

    it('should send null ssvc when the assessment is removed', () => {
      component.threatForm.patchValue({ ssvc: null });
      component.threatForm.markAsDirty();
      component.save();

      expect(threatModelService.updateThreat).toHaveBeenCalledWith(
        'tm-1',
        'threat-1',
        expect.objectContaining({ ssvc: null }),
        3,
      );
    });
  });

  describe('ngOnDestroy', () => {
    it('should unsubscribe from diagram change subscription', () => {
      component.ngOnInit();
      // Set up a mock subscription
      const mockSubscription = new Subscription();
      vi.spyOn(mockSubscription, 'unsubscribe');
      component['diagramChangeSubscription'] = mockSubscription;

      component.ngOnDestroy();

      expect(mockSubscription.unsubscribe).toHaveBeenCalled();
    });
  });
});
