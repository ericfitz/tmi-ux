import { Injectable, OnDestroy } from '@angular/core';
import {
  BehaviorSubject,
  EMPTY,
  Observable,
  ReplaySubject,
  Subject,
  Subscription,
  defer,
} from 'rxjs';
import { catchError, concatMap, debounceTime, mergeMap, tap } from 'rxjs/operators';
import { versionAfterSave } from '@app/core/services/api.service';
import { LoggerService } from '@app/core/services/logger.service';
import { LoadLatestError } from '@app/shared/utils/http-error.utils';
import { SurveyResponseService } from './survey-response.service';
import { DraftLinks, SurveyResponse, SurveyUIState } from '@app/types/survey.types';

/**
 * Payload for queued save operations
 */
interface SavePayload {
  responseId: string;
  answers: Record<string, unknown>;
  uiState: SurveyUIState;
  surveyId: string;
  /** Value of `loads` when the answers were given */
  loads: number;
}

/**
 * Service for handling auto-save of survey drafts
 * Provides debounced saving to prevent excessive API calls
 */
@Injectable({
  providedIn: 'root',
})
export class SurveyDraftService implements OnDestroy {
  /** Debounce time in milliseconds */
  private readonly autoSaveDebounceMs = 2000;

  /** Subject for queuing save operations */
  private saveSubject$ = new Subject<SavePayload>();

  /**
   * Requests run one at a time: a second save sent before the first one answers
   * would carry the old version, and conflict with this client's own save.
   */
  private requests$ = new Subject<Observable<unknown>>();

  /**
   * project_id / linked_threat_model_id and version of the response being edited. The
   * draft PUT replaces the links, so every save carries the current values; they are
   * read when the save fires, not when it is queued.
   */
  private draft: { responseId: string; links: DraftLinks; version: number | undefined } | null =
    null;

  /** Times the latest version replaced the answers; a save queued before that is dropped. */
  private loads = 0;

  private loadLatestSubject$ = new Subject<string>();
  /** Emits the response ID when the user chose the version that someone else saved. */
  public loadLatest$: Observable<string> = this.loadLatestSubject$.asObservable();

  /** Subscription for auto-save */
  private saveSubscription: Subscription | null = null;

  /** Whether a save operation is in progress */
  private isSavingSubject$ = new BehaviorSubject<boolean>(false);
  public isSaving$: Observable<boolean> = this.isSavingSubject$.asObservable();

  /** Timestamp of last successful save */
  private lastSavedSubject$ = new BehaviorSubject<Date | null>(null);
  public lastSaved$: Observable<Date | null> = this.lastSavedSubject$.asObservable();

  /** Error message from last failed save */
  private saveErrorSubject$ = new BehaviorSubject<string | null>(null);
  public saveError$: Observable<string | null> = this.saveErrorSubject$.asObservable();

  /** Whether there are unsaved changes */
  private hasUnsavedChangesSubject$ = new BehaviorSubject<boolean>(false);
  public hasUnsavedChanges$: Observable<boolean> = this.hasUnsavedChangesSubject$.asObservable();

  constructor(
    private responseService: SurveyResponseService,
    private logger: LoggerService,
  ) {
    this.initAutoSave();
  }

  ngOnDestroy(): void {
    this.saveSubscription?.unsubscribe();
    this.saveSubject$.complete();
  }

  /**
   * Record the response as loaded, so every draft save carries its links and version.
   * Deliberately not cleared by clearState: a save queued just before the component is
   * destroyed still fires and must carry them; the next response replaces them.
   */
  public setDraft(response: SurveyResponse): void {
    this.draft = {
      responseId: response.id,
      links: this.linksOf(response),
      version: response.version,
    };
  }

  /** Change the project of a response, in turn with the draft saves. */
  public saveProject(responseId: string, projectId: string | null): Observable<SurveyResponse> {
    return this.inTurn(() =>
      this.responseService
        .patchProjectId(responseId, projectId)
        .pipe(tap(response => this.recordSaved(response))),
    );
  }

  private linksOf(response: SurveyResponse): DraftLinks {
    return {
      projectId: response.project_id,
      linkedThreatModelId: response.linked_threat_model_id,
    };
  }

  private recordSaved(response: SurveyResponse): void {
    if (this.draft?.responseId !== response.id) return;
    this.draft = {
      ...this.draft,
      links: this.linksOf(response),
      version: versionAfterSave(this.draft.version, response.version),
    };
  }

  /** Send a request once the earlier ones are done; it is sent even if nobody waits for it. */
  private inTurn<T>(request: () => Observable<T>): Observable<T> {
    return defer(() => {
      const result$ = new ReplaySubject<T>(1);
      this.requests$.next(
        defer(request).pipe(
          tap(result$),
          catchError(() => EMPTY),
        ),
      );
      return result$;
    });
  }

  /** Save the answers; completes without a value if the latest version replaced them. */
  private save(payload: SavePayload): Observable<SurveyResponse> {
    const { responseId, answers, uiState, surveyId } = payload;
    return this.inTurn(() => {
      if (payload.loads !== this.loads) return EMPTY;
      this.isSavingSubject$.next(true);
      this.saveErrorSubject$.next(null);
      const draft = this.draft?.responseId === responseId ? this.draft : null;
      return this.responseService
        .updateDraft(responseId, answers, uiState, surveyId, draft?.links ?? {}, draft?.version)
        .pipe(
          tap(response => {
            this.recordSaved(response);
            this.isSavingSubject$.next(false);
            this.lastSavedSubject$.next(new Date());
            this.hasUnsavedChangesSubject$.next(false);
          }),
          catchError((error: unknown) => {
            if (error instanceof LoadLatestError) {
              this.loads++;
              this.clearState();
              this.loadLatestSubject$.next(responseId);
              return EMPTY;
            }
            this.isSavingSubject$.next(false);
            this.saveErrorSubject$.next('Failed to save draft');
            this.logger.error('Failed to save draft', error);
            throw error;
          }),
        );
    });
  }

  /**
   * Queue a save operation (debounced)
   * Multiple calls within the debounce window will only result in one save
   */
  public queueSave(
    responseId: string,
    answers: Record<string, unknown>,
    uiState: SurveyUIState,
    surveyId: string,
  ): void {
    this.hasUnsavedChangesSubject$.next(true);
    this.saveSubject$.next({ responseId, answers, uiState, surveyId, loads: this.loads });
  }

  /**
   * Force an immediate save (bypasses debounce)
   * Use this when the user explicitly saves or before navigation
   */
  public saveNow(
    responseId: string,
    answers: Record<string, unknown>,
    uiState: SurveyUIState,
    surveyId: string,
  ): Observable<SurveyResponse> {
    return this.save({ responseId, answers, uiState, surveyId, loads: this.loads });
  }

  /**
   * Clear the save state (call when starting a new survey or leaving)
   */
  public clearState(): void {
    this.isSavingSubject$.next(false);
    this.lastSavedSubject$.next(null);
    this.saveErrorSubject$.next(null);
    this.hasUnsavedChangesSubject$.next(false);
  }

  /**
   * Get the current saving state
   */
  public get isSaving(): boolean {
    return this.isSavingSubject$.getValue();
  }

  /**
   * Get the last saved timestamp
   */
  public get lastSaved(): Date | null {
    return this.lastSavedSubject$.getValue();
  }

  /**
   * Get the current error state
   */
  public get saveError(): string | null {
    return this.saveErrorSubject$.getValue();
  }

  /**
   * Check if there are unsaved changes
   */
  public get hasUnsavedChanges(): boolean {
    return this.hasUnsavedChangesSubject$.getValue();
  }

  /**
   * Initialize the auto-save subscription
   */
  private initAutoSave(): void {
    this.saveSubscription = this.requests$.pipe(concatMap(request => request)).subscribe();
    this.saveSubscription.add(
      this.saveSubject$
        .pipe(
          debounceTime(this.autoSaveDebounceMs),
          mergeMap(payload => this.save(payload).pipe(catchError(() => EMPTY))),
        )
        .subscribe(),
    );
  }
}
