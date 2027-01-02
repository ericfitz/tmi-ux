// This project uses vitest for all unit tests, with native vitest syntax
// This project uses playwright for all integration tests
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project
import '@angular/compiler';

import { vi, expect, beforeEach, describe, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import type { NotificationService } from '@app/shared/services/notification.service';
import { of, throwError, BehaviorSubject } from 'rxjs';
import { FormBuilder } from '@angular/forms';

import { NotePageComponent } from './note-page.component';
import { ThreatModel, Note, User } from '../../models/threat-model.model';
import {
  createTestUser,
  createTypedMockLoggerService,
  createTypedMockRouter,
  type MockLoggerService,
  type MockRouter,
} from '../../../../../testing/mocks';
import { partialMock } from '@testing/partial-mock';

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
  getNoteById: ReturnType<typeof vi.fn>;
  updateNote: ReturnType<typeof vi.fn>;
  deleteNote: ReturnType<typeof vi.fn>;
  updateNoteMetadata: ReturnType<typeof vi.fn>;
}

interface MockAuthorizationService {
  canEdit$: BehaviorSubject<boolean>;
}

interface MockAddonService {
  list: ReturnType<typeof vi.fn>;
}

type Deps = ConstructorParameters<typeof NotePageComponent>;

describe('NotePageComponent', () => {
  let component: NotePageComponent;
  let route: MockActivatedRoute;
  let router: MockRouter;
  let fb: FormBuilder;
  let snackBar: MockSnackBar;
  let showRequestFailed: ReturnType<typeof vi.fn<NotificationService['showRequestFailed']>>;
  let dialog: MockDialog;
  let loggerService: MockLoggerService;
  let languageService: MockLanguageService;
  let translocoService: MockTranslocoService;
  let threatModelService: MockThreatModelService;
  let authorizationService: MockAuthorizationService;
  let addonService: MockAddonService;
  let mermaidViewerService: { initialize: ReturnType<typeof vi.fn> };

  const mockNote: Note = {
    id: 'note-1',
    name: 'Test Note',
    content: '# Test Content\n\nSome markdown content.',
    description: 'Test description',
    created_at: '2024-01-01T00:00:00Z',
    modified_at: '2024-01-01T00:00:00Z',
    metadata: [],
  };

  const mockUser: User = createTestUser();

  const mockThreatModel: ThreatModel = {
    id: 'tm-1',
    name: 'Test Threat Model',
    description: 'Test description',
    threat_model_framework: 'STRIDE',
    threats: [],
    assets: [],
    diagrams: [],
    documents: [],
    notes: [mockNote],
    repositories: [],
    authorization: [],
    owner: mockUser,
    created_by: mockUser,
    created_at: '2024-01-01T00:00:00Z',
    modified_at: '2024-01-01T00:00:00Z',
    metadata: [],
  };

  beforeEach(() => {
    vi.clearAllMocks();

    route = {
      snapshot: {
        paramMap: {
          get: vi.fn((key: string) => {
            if (key === 'id') return 'tm-1';
            if (key === 'noteId') return 'note-1';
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
    showRequestFailed = vi.fn();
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
      getNoteById: vi.fn().mockReturnValue(of(mockNote)),
      updateNote: vi.fn().mockReturnValue(of(mockNote)),
      deleteNote: vi.fn().mockReturnValue(of(true)),
      updateNoteMetadata: vi.fn((_tm: string, _id: string, md: unknown) => of(md)),
    };
    authorizationService = {
      canEdit$: new BehaviorSubject(true),
    };
    addonService = {
      list: vi.fn().mockReturnValue(of({ addons: [], total: 0, limit: 0, offset: 0 })),
    };
    mermaidViewerService = { initialize: vi.fn().mockReturnValue(() => {}) };

    component = new NotePageComponent(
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
      partialMock<Deps[10]>(addonService),
      partialMock<Deps[11]>({ showRequestFailed }),
      undefined,
      partialMock<NonNullable<Deps[13]>>(mermaidViewerService),
    );
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('ngOnInit', () => {
    it('should load threat model and note from route data', () => {
      component.ngOnInit();

      expect(component.threatModelId).toBe('tm-1');
      expect(component.noteId).toBe('note-1');
      expect(component.threatModel).toBe(mockThreatModel);
      expect(component.note).toEqual(mockNote);
    });

    it('should navigate to dashboard if threat model is not found', () => {
      route.snapshot.data = {};
      component.ngOnInit();

      expect(router.navigate).toHaveBeenCalledWith(['/dashboard']);
    });

    it('goes back to the threat model, with a message, when the note does not load', () => {
      threatModelService.getNoteById.mockReturnValue(throwError(() => new Error('not found')));
      // A cached list item has no content: editing it would erase the note
      route.snapshot.data = { threatModel: { ...mockThreatModel, notes: [mockNote] } };
      component.ngOnInit();

      expect(component.note).toBeNull();
      expect(showRequestFailed).toHaveBeenCalledTimes(1);
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });

    it('stays on the page that ApiService opens when the note is forbidden', () => {
      threatModelService.getNoteById.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 403 })),
      );
      component.ngOnInit();

      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('should use cached note timestamps when API response omits them', () => {
      const noteWithoutTimestamps = {
        id: 'note-1',
        name: 'Test Note',
        content: '# Test Content\n\nSome markdown content.',
        description: 'Test description',
        created_at: '',
        modified_at: '',
        metadata: [],
      };
      threatModelService.getNoteById.mockReturnValue(of(noteWithoutTimestamps));

      component.ngOnInit();

      expect(component.note?.created_at).toBe('2024-01-01T00:00:00Z');
      expect(component.note?.modified_at).toBe('2024-01-01T00:00:00Z');
    });

    it('should prefer API timestamps over cached timestamps', () => {
      const noteWithTimestamps = {
        ...mockNote,
        created_at: '2025-06-01T12:00:00Z',
        modified_at: '2025-06-02T12:00:00Z',
      };
      threatModelService.getNoteById.mockReturnValue(of(noteWithTimestamps));

      component.ngOnInit();

      expect(component.note?.created_at).toBe('2025-06-01T12:00:00Z');
      expect(component.note?.modified_at).toBe('2025-06-02T12:00:00Z');
    });

    it('should subscribe to canEdit$ and update form editability', () => {
      component.ngOnInit();
      expect(component.canEdit).toBe(true);

      authorizationService.canEdit$.next(false);
      expect(component.canEdit).toBe(false);
    });

    it('should populate form with note data', () => {
      component.ngOnInit();

      expect(component.noteForm.get('name')?.value).toBe('Test Note');
      expect(component.noteForm.get('content')?.value).toBe(
        '# Test Content\n\nSome markdown content.',
      );
      expect(component.noteForm.get('description')?.value).toBe('Test description');
    });

    it('should start in preview mode when content exists', () => {
      component.ngOnInit();
      expect(component.previewMode).toBe(true);
    });
  });

  describe('save', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should not save if form is invalid', () => {
      component.noteForm.get('name')?.setValue('');
      component.save();
      expect(threatModelService.updateNote).not.toHaveBeenCalled();
    });

    it('should not save if user cannot edit', () => {
      authorizationService.canEdit$.next(false);
      component.noteForm.markAsDirty();
      component.save();
      expect(threatModelService.updateNote).not.toHaveBeenCalled();
    });

    it('should save note and navigate back on success', () => {
      component.noteForm.markAsDirty();
      component.save();

      expect(threatModelService.updateNote).toHaveBeenCalledWith(
        'tm-1',
        'note-1',
        expect.objectContaining({ name: 'Test Note' }),
      );
      expect(snackBar.open).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });
  });

  describe('openMetadataDialog', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('persists metadata returned by the dialog through the bulk endpoint', () => {
      const edited = [{ key: 'reviewed', value: 'yes' }];
      dialog.open = vi.fn().mockReturnValue({ afterClosed: vi.fn().mockReturnValue(of(edited)) });

      component.openMetadataDialog();

      expect(threatModelService.updateNoteMetadata).toHaveBeenCalledWith('tm-1', 'note-1', edited);
      expect(component.note?.metadata).toEqual(edited);
    });

    it('does not persist when the dialog is cancelled', () => {
      dialog.open = vi
        .fn()
        .mockReturnValue({ afterClosed: vi.fn().mockReturnValue(of(undefined)) });

      component.openMetadataDialog();

      expect(threatModelService.updateNoteMetadata).not.toHaveBeenCalled();
    });
  });

  describe('deleteNote', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should not delete if user cannot edit', () => {
      authorizationService.canEdit$.next(false);
      component.deleteNote();
      expect(dialog.open).not.toHaveBeenCalled();
      expect(threatModelService.deleteNote).not.toHaveBeenCalled();
    });

    it('should delete note and navigate back when confirmed', () => {
      const mockDialogRef = {
        afterClosed: vi.fn().mockReturnValue(of({ confirmed: true })),
      };
      dialog.open = vi.fn().mockReturnValue(mockDialogRef);

      component.deleteNote();

      expect(dialog.open).toHaveBeenCalled();
      expect(threatModelService.deleteNote).toHaveBeenCalledWith('tm-1', 'note-1');
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });

    it('should not delete when user cancels confirmation', () => {
      const mockDialogRef = {
        afterClosed: vi.fn().mockReturnValue(of({ confirmed: false })),
      };
      dialog.open = vi.fn().mockReturnValue(mockDialogRef);

      component.deleteNote();

      expect(dialog.open).toHaveBeenCalled();
      expect(threatModelService.deleteNote).not.toHaveBeenCalled();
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
      component.noteForm.markAsDirty();
      component.cancel();

      expect(window.confirm).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/tm', 'tm-1']);
    });

    it('should not navigate if user cancels confirmation', () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      component.noteForm.markAsDirty();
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

  describe('markdown features', () => {
    beforeEach(() => {
      component.ngOnInit();
    });

    it('should toggle preview mode', () => {
      component.previewMode = false;
      component.togglePreview();
      expect(component.previewMode).toBe(true);

      component.togglePreview();
      expect(component.previewMode).toBe(false);
    });

    it('should return current content length', () => {
      component.noteForm.get('content')?.setValue('Hello World');
      expect(component.currentContentLength).toBe(11);
    });

    it('should return markdown content', () => {
      component.noteForm.get('content')?.setValue('# Heading');
      expect(component.markdownContent).toBe('# Heading');
    });

    it('should track text selection', () => {
      const mockEvent = {
        target: {
          selectionStart: 0,
          selectionEnd: 5,
        },
      } as unknown as Event; // partial event: only target.selection* is read

      component.onTextareaSelect(mockEvent);
      expect(component.hasSelection).toBe(true);

      const noSelectionEvent = {
        target: {
          selectionStart: 0,
          selectionEnd: 0,
        },
      } as unknown as Event; // partial event: only target.selection* is read

      component.onTextareaSelect(noSelectionEvent);
      expect(component.hasSelection).toBe(false);
    });
  });

  describe('ngOnDestroy', () => {
    it('should clean up anchor click handler', () => {
      component.ngOnInit();
      // Just verify it doesn't throw
      expect(() => component.ngOnDestroy()).not.toThrow();
    });
  });

  it('reports failed requests through the notification service (#1178)', () => {
    const error = new Error('boom');
    const fail = (): unknown => throwError(() => error);
    addonService.list.mockReturnValue(fail());
    component.ngOnInit();
    component.canEdit = true;
    threatModelService.deleteNote = vi.fn(fail);
    threatModelService.updateNoteMetadata = vi.fn(fail);

    dialog.open.mockReturnValue({ afterClosed: () => of({ confirmed: true }) });
    component.deleteNote();
    dialog.open.mockReturnValue({ afterClosed: () => of([]) });
    component.openMetadataDialog();

    expect(showRequestFailed.mock.calls.map(call => [call[0], call[1], call[3]])).toEqual([
      ['load', 'common.addons', error],
      ['delete', 'common.objectTypes.note', error],
      ['save', 'common.metadata', error],
    ]);
  });
});
