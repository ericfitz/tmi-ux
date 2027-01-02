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
  /** Value of `saves` when the answers were given */
  order: number;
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
   * The response being edited, as stored. The draft PUT replaces its project and threat model
   * links, so every save carries them; they are read when the save fires, not when it is queued.
   */
  private draft: Readonly<SurveyResponse> | null = null;

  /** Counts the saves asked for, to tell which answers are newer. */
  private saves = 0;

  /** Per response, the last save whose answers are out of date: stored, or replaced by a load. */
  private settled = new Map<string, number>();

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
    this.draft = { ...response };
  }

  /** Change the project of a response, in turn with the draft saves. */
  public saveProject(responseId: string, projectId: string | null): Observable<SurveyResponse> {
    return this.inTurn(() =>
      this.responseService.patchProjectId(responseId, projectId).pipe(
        tap(response => {
          // Sent without a version check, so someone else may have saved the answers before it
          const version = versionAfterSave(this.draft?.version, response.version);
          this.recordSaved({ ...response, version });
        }),
      ),
    );
  }

  private recordSaved(response: SurveyResponse): void {
    if (this.draft?.id === response.id) this.draft = response;
  }

  /** Send a request once the earlier ones are done; it is sent even if nobody waits for it. */
  private inTurn<T>(request: () => Observable<T>): Observable<T> {
    return defer(() => {
      const result$ = new ReplaySubject<T>(1);
      this.requests$.next(
        defer(request).pipe(
          // Not tap(result$): that also subscribes to it, without handling its error
          tap({
            next: value => result$.next(value),
            error: error => result$.error(error),
            complete: () => result$.complete(),
          }),
          catchError(() => EMPTY),
        ),
      );
      return result$;
    });
  }

  /** Save the answers; completes without a value if newer ones were stored or loaded. */
  private save(payload: SavePayload): Observable<SurveyResponse> {
    const { responseId, answers, uiState, surveyId } = payload;
    return this.inTurn(() => {
      if (payload.order <= (this.settled.get(responseId) ?? 0)) return EMPTY;
      this.isSavingSubject$.next(true);
      this.saveErrorSubject$.next(null);
      const draft = this.draft?.id === responseId ? this.draft : null;
      const links: DraftLinks = draft
        ? { projectId: draft.project_id, linkedThreatModelId: draft.linked_threat_model_id }
        : {};
      return this.responseService
        .updateDraft(responseId, answers, uiState, surveyId, links, draft?.version)
        .pipe(
          tap(response => {
            this.recordSaved(response);
            this.settled.set(responseId, payload.order);
            this.isSavingSubject$.next(false);
            this.lastSavedSubject$.next(new Date());
            this.hasUnsavedChangesSubject$.next(false);
          }),
          catchError((error: unknown) => {
            if (error instanceof LoadLatestError) {
              this.settled.set(responseId, this.saves);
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
    this.saveSubject$.next({ responseId, answers, uiState, surveyId, order: ++this.saves });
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
    return this.save({ responseId, answers, uiState, surveyId, order: ++this.saves });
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
