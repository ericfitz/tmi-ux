// This project uses vitest for all unit tests, with native vitest syntax.
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project.
//
// Scope: this spec covers survey-fill's controller logic — route parsing,
// the loadSurvey response branches, navigation, project-id patching, and
// formatTime. The SurveyJS Model wiring (initializeSurvey, auto-save,
// onComplete) is integration-level and out of scope.

import '@angular/compiler';

import { vi, describe, it, expect, beforeEach, type Mock } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';

import { SurveyFillComponent } from './survey-fill.component';
import { SurveyDraftService } from '../../services/survey-draft.service';
import { SurveyThemeService } from '../../services/survey-theme.service';
import { ThemeService } from '@app/core/services/theme.service';
import {
  createTypedMockLoggerService,
  createTypedMockRouter,
  type MockLoggerService,
  type MockRouter,
} from '../../../../../testing/mocks';

describe('SurveyFillComponent', () => {
  let component: SurveyFillComponent;
  let mockRoute: { snapshot: { paramMap: { get: ReturnType<typeof vi.fn> } } };
  let mockRouter: MockRouter;
  let mockSurveyService: { getSurveyJson: ReturnType<typeof vi.fn> };
  let mockResponseService: Record<string, ReturnType<typeof vi.fn>>;
  let mockLogger: MockLoggerService;
  let mockCdr: { markForCheck: ReturnType<typeof vi.fn> };
  let injector: Injector;

  // SEM@b85956bf69d53ab4f58f72df3590bd261494d825: construct a SurveyFillComponent with injected mocks for testing (pure)
  function build(params: Record<string, string | null>): SurveyFillComponent {
    mockRoute = {
      snapshot: { paramMap: { get: vi.fn((key: string) => params[key] ?? null) } },
    };
    return runInInjectionContext(
      injector,
      () =>
        new SurveyFillComponent(
          mockRoute as never,
          mockRouter as never,
          mockSurveyService as never,
          mockResponseService as never,
          mockLogger as never,
          mockCdr as never,
        ),
    );
  }

  beforeEach(() => {
    mockRouter = createTypedMockRouter();
    mockSurveyService = { getSurveyJson: vi.fn(() => of({ title: 'T', pages: [] })) };
    mockResponseService = {
      getById: vi.fn(() => of({ id: 'r1', survey_id: 'sv1', status: 'submitted' })),
      submit: vi.fn(() => of({})),
      patchProjectId: vi.fn(() => of({ project_id: 'p1' })),
    };
    mockLogger = createTypedMockLoggerService();
    mockCdr = { markForCheck: vi.fn() };

    // The component resolves SurveyDraftService / ThemeService /
    // SurveyThemeService / TranslocoService via inject() at field-init time
    // and reads draft-service observables, so they must be real providers.
    const mockDraftService = {
      isSaving$: of(false),
      lastSaved$: of(null),
      saveError$: of(null),
      clearState: vi.fn(),
      queueSave: vi.fn(),
      setLinks: vi.fn(),
      saveNow: vi.fn(() => of(undefined)),
    };
    injector = Injector.create({
      providers: [
        { provide: SurveyDraftService, useValue: mockDraftService },
        { provide: ThemeService, useValue: { getCurrentTheme: vi.fn(() => 'light') } },
        { provide: SurveyThemeService, useValue: { getTheme: vi.fn(), theme$: of({}) } },
        { provide: TranslocoService, useValue: { translate: vi.fn((k: string) => k) } },
      ],
    });
  });

  describe('ngOnInit route parsing', () => {
    it('errors when the survey URL is missing route params', () => {
      component = build({ surveyId: null, responseId: null });

      component.ngOnInit();

      expect(component.error).toBe('Invalid survey URL');
      expect(component.loading).toBe(false);
      expect(mockResponseService['getById']).not.toHaveBeenCalled();
    });

    it('loads the response when both route params are present', () => {
      component = build({ surveyId: 'sv1', responseId: 'r1' });

      component.ngOnInit();

      expect(mockResponseService['getById']).toHaveBeenCalledWith('r1');
    });
  });

  describe('loadSurvey response branches', () => {
    it('marks a non-editable response as submitted', () => {
      mockResponseService['getById'].mockReturnValue(
        of({ id: 'r1', survey_id: 'sv1', status: 'submitted' }),
      );
      component = build({ surveyId: 'sv1', responseId: 'r1' });

      component.ngOnInit();

      expect(component.submitted).toBe(true);
      expect(component.loading).toBe(false);
    });

    it('records an error when the response fails to load', () => {
      mockResponseService['getById'].mockReturnValue(throwError(() => new Error('boom')));
      component = build({ surveyId: 'sv1', responseId: 'r1' });

      component.ngOnInit();

      expect(component.error).toBe('Failed to load response');
      expect(component.loading).toBe(false);
    });
  });

  describe('navigation', () => {
    beforeEach(() => {
      component = build({ surveyId: 'sv1', responseId: 'r1' });
      // ngOnInit captures the private responseId that viewResponse reads.
      component.ngOnInit();
    });

    it('viewResponse navigates to the response detail route', () => {
      component.viewResponse();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/intake', 'response', 'r1']);
    });

    it('startAnother navigates to the intake route', () => {
      component.startAnother();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/intake']);
    });

    it('goBack navigates to the intake route', () => {
      component.goBack();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/intake']);
    });

    it('saveAndExit navigates straight to intake when there is no survey model', () => {
      // The beforeEach loads a 'submitted' response, so loadSurvey returns
      // early and initializeSurvey never builds surveyModel — exercising the
      // null-guard path of saveAndExit.
      component.saveAndExit();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/intake']);
    });
  });

  describe('draft saves need the response survey_id', () => {
    type Internals = {
      surveyModel: unknown;
      response: unknown;
      responseId: string;
      queueAutoSave: () => void;
      handleComplete: () => void;
    };
    let draft: { queueSave: ReturnType<typeof vi.fn>; saveNow: ReturnType<typeof vi.fn> };
    let internals: Internals;

    beforeEach(() => {
      draft = injector.get(SurveyDraftService) as unknown as typeof draft;
      component = build({ surveyId: 'sv1', responseId: 'r1' });
      internals = component as unknown as Internals;
      internals.responseId = 'r1';
      internals.surveyModel = { data: { q: 'a' }, currentPageNo: 0 };
      internals.response = null;
    });

    it('does not queue an auto-save before the response is loaded', () => {
      internals.queueAutoSave();
      expect(draft.queueSave).not.toHaveBeenCalled();
      expect(mockLogger.warn).toHaveBeenCalled();
    });

    it('queues an auto-save with the survey_id once the response is loaded', () => {
      internals.response = { id: 'r1', survey_id: 'sv1' };
      internals.queueAutoSave();
      expect(draft.queueSave).toHaveBeenCalledWith(
        'r1',
        { q: 'a' },
        { currentPageNo: 0, isCompleted: false },
        'sv1',
      );
    });

    it('does not save on complete before the response is loaded', () => {
      internals.handleComplete();
      expect(draft.saveNow).not.toHaveBeenCalled();
      expect(component.submitting).toBe(false);
    });

    it('saveAndExit navigates without saving when the response is not loaded', () => {
      component.saveAndExit();
      expect(draft.saveNow).not.toHaveBeenCalled();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/intake']);
    });
  });

  describe('onProjectChange', () => {
    it('does nothing when there is no loaded response', () => {
      component = build({ surveyId: 'sv1', responseId: 'r1' });
      // response is null until loadSurvey runs.
      component.onProjectChange('p1');

      expect(mockResponseService['patchProjectId']).not.toHaveBeenCalled();
    });

    it('patches the project id on the loaded response', () => {
      mockResponseService['getById'].mockReturnValue(
        of({ id: 'r1', survey_id: 'sv1', status: 'submitted', project_id: null }),
      );
      component = build({ surveyId: 'sv1', responseId: 'r1' });
      component.ngOnInit();

      component.onProjectChange('p1');

      expect(mockResponseService['patchProjectId']).toHaveBeenCalledWith('r1', 'p1');
      expect(component.response?.project_id).toBe('p1');
    });

    it('keeps the draft service links current so the next autosave carries the new project', () => {
      mockResponseService['getById'].mockReturnValue(
        of({
          id: 'r1',
          survey_id: 'sv1',
          status: 'submitted',
          project_id: null,
          linked_threat_model_id: 'tm1',
        }),
      );
      mockResponseService['patchProjectId'].mockReturnValue(of({ id: 'r1', project_id: 'p1' }));
      component = build({ surveyId: 'sv1', responseId: 'r1' });
      component.ngOnInit();
      const setLinks = (component as unknown as { draftService: { setLinks: Mock } }).draftService
        .setLinks;
      expect(setLinks).toHaveBeenLastCalledWith('r1', {
        projectId: null,
        linkedThreatModelId: 'tm1',
      });

      component.onProjectChange('p1');

      expect(setLinks).toHaveBeenLastCalledWith('r1', {
        projectId: 'p1',
        linkedThreatModelId: 'tm1',
      });
    });

    it('does not give the draft service the new project before the PATCH confirms, and reverts on failure', () => {
      mockResponseService['getById'].mockReturnValue(
        of({ id: 'r1', survey_id: 'sv1', status: 'submitted', project_id: 'old' }),
      );
      const patch$ = new Subject<{ project_id: string }>();
      mockResponseService['patchProjectId'].mockReturnValue(patch$);
      component = build({ surveyId: 'sv1', responseId: 'r1' });
      component.ngOnInit();
      const setLinks = (component as unknown as { draftService: { setLinks: Mock } }).draftService
        .setLinks;
      setLinks.mockClear();

      component.onProjectChange('p1');
      expect(setLinks).not.toHaveBeenCalled();

      patch$.error(new Error('boom'));

      expect(component.response?.project_id).toBe('old');
      expect(setLinks).toHaveBeenLastCalledWith('r1', {
        projectId: 'old',
        linkedThreatModelId: undefined,
      });
    });
  });

  describe('formatTime', () => {
    it('returns an empty string for a null date', () => {
      component = build({ surveyId: 'sv1', responseId: 'r1' });

      expect(component.formatTime(null)).toBe('');
    });

    it('returns a formatted time string for a real date', () => {
      component = build({ surveyId: 'sv1', responseId: 'r1' });

      const result = component.formatTime(new Date('2024-01-01T14:30:00Z'));

      // hh:mm — locale/timezone vary, but a real time is always present.
      expect(result).toMatch(/\d{1,2}:\d{2}/);
    });
  });
});
