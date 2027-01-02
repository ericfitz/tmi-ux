// This project uses vitest for all unit tests, with native vitest syntax
// This project uses playwright for all integration tests
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project
// Execute all tests using: "pnpm run test"
// Execute this test only using:  "pnpm run test" followed by the relative path to this test file from the project root.
// Do not disable or skip failing tests, ask the user what to do

import '@angular/compiler';

import { vi, expect, beforeEach, afterEach, describe, it } from 'vitest';
import { Observable, Subject, of, throwError } from 'rxjs';
import { SurveyDraftService } from './survey-draft.service';
import { SurveyResponseService } from './survey-response.service';
import { LoggerService } from '@app/core/services/logger.service';
import { SurveyResponse } from '@app/types/survey.types';
import { LoadLatestError } from '@app/shared/utils/http-error.utils';
import { User } from '@app/pages/tm/models/threat-model.model';

describe('SurveyDraftService', () => {
  let service: SurveyDraftService;
  let mockResponseService: {
    updateDraft: ReturnType<typeof vi.fn>;
    patchProjectId: ReturnType<typeof vi.fn>;
  };
  let mockLoggerService: {
    debug: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };

  // Test data
  const mockOwner: User = {
    principal_type: 'user',
    provider: 'test',
    provider_id: 'user-1',
    email: 'user1@example.com',
    display_name: 'Test User',
  };

  const mockResponse: SurveyResponse = {
    id: 'response-123',
    survey_id: 'template-456',
    survey_version: '2024-Q1',
    status: 'draft',
    is_confidential: false,
    answers: { question1: 'answer1' },
    ui_state: { currentPageNo: 1, isCompleted: false },
    owner: mockOwner,
    created_at: '2024-01-01T00:00:00Z',
    modified_at: '2024-01-15T00:00:00Z',
  };

  const testAnswers = { question1: 'answer1', question2: 'answer2' };
  const testUiState = { currentPageNo: 1, isCompleted: false };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    mockResponseService = {
      updateDraft: vi.fn().mockReturnValue(of(mockResponse)),
      patchProjectId: vi.fn(),
    };

    mockLoggerService = {
      debug: vi.fn(),
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
    };

    service = new SurveyDraftService(
      mockResponseService as unknown as SurveyResponseService,
      mockLoggerService as unknown as LoggerService,
    );
  });

  afterEach(() => {
    service.ngOnDestroy();
    vi.useRealTimers();
  });

  describe('Service Initialization', () => {
    it('should be created', () => {
      expect(service).toBeTruthy();
    });

    it('should initialize with isSaving as false', () => {
      expect(service.isSaving).toBe(false);
    });

    it('should initialize with lastSaved as null', () => {
      expect(service.lastSaved).toBeNull();
    });

    it('should initialize with saveError as null', () => {
      expect(service.saveError).toBeNull();
    });

    it('should initialize with hasUnsavedChanges as false', () => {
      expect(service.hasUnsavedChanges).toBe(false);
    });
  });

  describe('queueSave()', () => {
    it('should mark hasUnsavedChanges as true immediately', () => {
      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');

      expect(service.hasUnsavedChanges).toBe(true);
    });

    it('should not call updateDraft before debounce time', () => {
      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');

      vi.advanceTimersByTime(1999);

      expect(mockResponseService.updateDraft).not.toHaveBeenCalled();
    });

    it('should call updateDraft after debounce time', () => {
      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');

      vi.advanceTimersByTime(2000);

      expect(mockResponseService.updateDraft).toHaveBeenCalledWith(
        'response-123',
        testAnswers,
        testUiState,
        'survey-1',
        {},
        undefined,
      );
    });

    it('should forward surveyId to updateDraft', () => {
      service.queueSave('response-123', testAnswers, testUiState, 'template-456');

      vi.advanceTimersByTime(2000);

      expect(mockResponseService.updateDraft).toHaveBeenCalledWith(
        'response-123',
        testAnswers,
        testUiState,
        'template-456',
        {},
        undefined,
      );
    });

    it('should debounce multiple rapid calls', () => {
      service.queueSave('response-123', { q1: 'a' }, testUiState, 'survey-1');
      vi.advanceTimersByTime(500);
      service.queueSave('response-123', { q1: 'ab' }, testUiState, 'survey-1');
      vi.advanceTimersByTime(500);
      service.queueSave('response-123', { q1: 'abc' }, testUiState, 'survey-1');

      vi.advanceTimersByTime(2000);

      expect(mockResponseService.updateDraft).toHaveBeenCalledTimes(1);
      expect(mockResponseService.updateDraft).toHaveBeenCalledWith(
        'response-123',
        { q1: 'abc' },
        testUiState,
        'survey-1',
        {},
        undefined,
      );
    });

    it('should update state on successful auto-save', () => {
      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');

      vi.advanceTimersByTime(2000);

      expect(service.isSaving).toBe(false);
      expect(service.lastSaved).not.toBeNull();
      expect(service.hasUnsavedChanges).toBe(false);
      expect(service.saveError).toBeNull();
    });

    it('should set saveError on failed auto-save', () => {
      mockResponseService.updateDraft.mockReturnValue(throwError(() => new Error('Network error')));

      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');

      vi.advanceTimersByTime(2000);

      expect(service.isSaving).toBe(false);
      expect(service.saveError).toBe('Failed to save draft');
    });
  });

  describe('saveNow()', () => {
    it('should call updateDraft immediately', () => {
      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe();

      expect(mockResponseService.updateDraft).toHaveBeenCalledWith(
        'response-123',
        testAnswers,
        testUiState,
        'survey-1',
        {},
        undefined,
      );
    });

    it('should forward surveyId to updateDraft', () => {
      service.saveNow('response-123', testAnswers, testUiState, 'template-456').subscribe();

      expect(mockResponseService.updateDraft).toHaveBeenCalledWith(
        'response-123',
        testAnswers,
        testUiState,
        'template-456',
        {},
        undefined,
      );
    });

    it('should set isSaving to true during save', () => {
      // Verify isSaving was set to true before the response resolves
      let savingDuringSave = false;
      mockResponseService.updateDraft.mockImplementation(() => {
        savingDuringSave = service.isSaving;
        return of(mockResponse);
      });

      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe();

      expect(savingDuringSave).toBe(true);
    });

    it('should update state on success', () => {
      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe();

      expect(service.isSaving).toBe(false);
      expect(service.lastSaved).not.toBeNull();
      expect(service.hasUnsavedChanges).toBe(false);
    });

    it('should clear saveError on save start', () => {
      // First, set an error
      mockResponseService.updateDraft.mockReturnValue(throwError(() => new Error('First failure')));
      service
        .saveNow('response-123', testAnswers, testUiState, 'survey-1')
        .subscribe({ error: () => {} });
      expect(service.saveError).toBe('Failed to save draft');

      // Now save again successfully
      mockResponseService.updateDraft.mockReturnValue(of(mockResponse));
      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe();

      expect(service.saveError).toBeNull();
    });

    it('should set saveError on failure', () => {
      mockResponseService.updateDraft.mockReturnValue(throwError(() => new Error('Save failed')));

      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe({
        error: err => {
          expect(err.message).toBe('Save failed');
        },
      });

      expect(service.saveError).toBe('Failed to save draft');
      expect(service.isSaving).toBe(false);
    });

    it('should log on failure', () => {
      const error = new Error('Save failed');
      mockResponseService.updateDraft.mockReturnValue(throwError(() => error));

      service
        .saveNow('response-123', testAnswers, testUiState, 'survey-1')
        .subscribe({ error: () => {} });

      expect(mockLoggerService.error).toHaveBeenCalledWith('Failed to save draft', error);
    });
  });

  describe('draft links', () => {
    const loadDraft = (project_id: string | null, id = 'response-123'): void =>
      service.setDraft({
        ...mockResponse,
        id,
        project_id,
        linked_threat_model_id: 'tm1',
        version: 3,
      });

    it('sends the links current at fire time, not at queue time', () => {
      loadDraft('p1');
      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');
      loadDraft('p2');

      vi.advanceTimersByTime(2000);

      expect(mockResponseService.updateDraft).toHaveBeenCalledWith(
        'response-123',
        testAnswers,
        testUiState,
        'survey-1',
        { projectId: 'p2', linkedThreatModelId: 'tm1' },
        3,
      );
    });

    it('includes the links on an immediate save', () => {
      loadDraft(null);
      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe();

      expect(mockResponseService.updateDraft).toHaveBeenCalledWith(
        'response-123',
        testAnswers,
        testUiState,
        'survey-1',
        { projectId: null, linkedThreatModelId: 'tm1' },
        3,
      );
    });

    it('still carries the links on a save queued before clearState (component teardown)', () => {
      loadDraft('p1');
      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');
      service.clearState();

      vi.advanceTimersByTime(2000);

      expect(mockResponseService.updateDraft).toHaveBeenCalledWith(
        'response-123',
        testAnswers,
        testUiState,
        'survey-1',
        { projectId: 'p1', linkedThreatModelId: 'tm1' },
        3,
      );
    });

    it('does not apply links recorded for another response', () => {
      loadDraft('p1', 'other-response');
      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe();

      expect(mockResponseService.updateDraft).toHaveBeenCalledWith(
        'response-123',
        testAnswers,
        testUiState,
        'survey-1',
        {},
        undefined,
      );
    });
  });

  describe('version check (#1157)', () => {
    const save = (): Observable<SurveyResponse> =>
      service.saveNow('response-123', testAnswers, testUiState, 'survey-1');
    const sentVersions = (): unknown[] =>
      mockResponseService.updateDraft.mock.calls.map(call => call[5]);

    beforeEach(() => service.setDraft({ ...mockResponse, version: 3 }));

    it('sends a save only once the earlier one has answered, with the version it returned', () => {
      const first$ = new Subject<SurveyResponse>();
      mockResponseService.updateDraft.mockReturnValueOnce(first$);

      save().subscribe();
      save().subscribe();
      expect(sentVersions()).toEqual([3]);

      first$.next({ ...mockResponse, version: 4 });
      first$.complete();
      expect(sentVersions()).toEqual([3, 4]);
    });

    it('goes on from the version of an overwrite', () => {
      // Held 3, stored 4: the user chose to overwrite it
      mockResponseService.updateDraft.mockReturnValueOnce(of({ ...mockResponse, version: 5 }));

      save().subscribe();
      save().subscribe();

      expect(sentVersions()).toEqual([3, 5]);
    });

    it('still checks the answers after a project change that followed a save by someone else', () => {
      mockResponseService.patchProjectId.mockReturnValue(of({ ...mockResponse, version: 5 }));

      service.saveProject('response-123', 'p2').subscribe();
      save().subscribe();

      expect(sentVersions()).toEqual([3]);
    });

    it('counts the version and project of a project change', () => {
      mockResponseService.patchProjectId.mockReturnValue(
        of({ ...mockResponse, project_id: 'p2', version: 4 }),
      );

      service.saveProject('response-123', 'p2').subscribe();
      save().subscribe();

      expect(sentVersions()).toEqual([4]);
      expect(mockResponseService.updateDraft.mock.calls[0][4].projectId).toBe('p2');
    });

    it('goes on after a failed save', () => {
      mockResponseService.updateDraft.mockReturnValueOnce(throwError(() => new Error('boom')));

      save().subscribe({ error: () => {} });
      save().subscribe();

      expect(sentVersions()).toEqual([3, 3]);
      expect(service.saveError).toBeNull();
    });

    it('drops a waiting autosave once newer answers are stored (#1171)', () => {
      service.queueSave('response-123', { q1: 'old' }, testUiState, 'survey-1');
      save().subscribe();
      vi.advanceTimersByTime(2000);

      expect(mockResponseService.updateDraft).toHaveBeenCalledTimes(1);
    });

    it('still sends a waiting autosave when the save after it failed (#1171)', () => {
      mockResponseService.updateDraft.mockReturnValueOnce(throwError(() => new Error('boom')));
      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');
      save().subscribe({ error: () => {} });
      vi.advanceTimersByTime(2000);

      expect(mockResponseService.updateDraft).toHaveBeenCalledTimes(2);
    });

    it('asks for a reload, and drops the saves queued before it, when the user wants the newer version', () => {
      const first$ = new Subject<SurveyResponse>();
      mockResponseService.updateDraft.mockReturnValueOnce(first$);
      const loadLatest = vi.fn();
      service.loadLatest$.subscribe(loadLatest);
      const saved = vi.fn();
      const failed = vi.fn();

      save().subscribe({ next: saved, error: failed });
      save().subscribe({ next: saved, error: failed });
      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');
      first$.error(new LoadLatestError());
      vi.advanceTimersByTime(2000);

      expect(loadLatest).toHaveBeenCalledExactlyOnceWith('response-123');
      expect(mockResponseService.updateDraft).toHaveBeenCalledTimes(1);
      expect(saved).not.toHaveBeenCalled();
      expect(failed).not.toHaveBeenCalled();
      expect(service.isSaving).toBe(false);
      expect(service.saveError).toBeNull();
    });
  });

  describe('clearState()', () => {
    it('should reset all state subjects', () => {
      // First, put service into a non-default state
      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe();

      expect(service.lastSaved).not.toBeNull();

      // Clear state
      service.clearState();

      expect(service.isSaving).toBe(false);
      expect(service.lastSaved).toBeNull();
      expect(service.saveError).toBeNull();
      expect(service.hasUnsavedChanges).toBe(false);
    });

    it('should reset after error state', () => {
      mockResponseService.updateDraft.mockReturnValue(throwError(() => new Error('Error')));
      service
        .saveNow('response-123', testAnswers, testUiState, 'survey-1')
        .subscribe({ error: () => {} });

      expect(service.saveError).toBe('Failed to save draft');

      service.clearState();

      expect(service.saveError).toBeNull();
    });
  });

  describe('state observables', () => {
    it('should emit isSaving changes via isSaving$', () => {
      const values: boolean[] = [];
      service.isSaving$.subscribe(v => values.push(v));

      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe();

      // Initial false, then true (on save start), then false (on save complete)
      expect(values).toContain(false);
    });

    it('should emit lastSaved changes via lastSaved$', () => {
      const values: (Date | null)[] = [];
      service.lastSaved$.subscribe(v => values.push(v));

      service.saveNow('response-123', testAnswers, testUiState, 'survey-1').subscribe();

      expect(values[0]).toBeNull();
      expect(values[values.length - 1]).toBeInstanceOf(Date);
    });

    it('should emit saveError changes via saveError$', () => {
      const values: (string | null)[] = [];
      service.saveError$.subscribe(v => values.push(v));

      mockResponseService.updateDraft.mockReturnValue(throwError(() => new Error('Error')));
      service
        .saveNow('response-123', testAnswers, testUiState, 'survey-1')
        .subscribe({ error: () => {} });

      expect(values).toContain('Failed to save draft');
    });

    it('should emit hasUnsavedChanges changes via hasUnsavedChanges$', () => {
      const values: boolean[] = [];
      service.hasUnsavedChanges$.subscribe(v => values.push(v));

      service.queueSave('response-123', testAnswers, testUiState, 'survey-1');

      expect(values).toContain(true);
    });
  });

  describe('ngOnDestroy()', () => {
    it('should clean up without errors', () => {
      expect(() => service.ngOnDestroy()).not.toThrow();
    });
  });
});
