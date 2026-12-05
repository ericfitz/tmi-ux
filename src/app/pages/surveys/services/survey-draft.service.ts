import { Injectable, OnDestroy } from '@angular/core';
import { BehaviorSubject, Subject, Observable, Subscription, EMPTY } from 'rxjs';
import { debounceTime, switchMap, catchError } from 'rxjs/operators';
import { LoggerService } from '@app/core/services/logger.service';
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
}

/**
 * Service for handling auto-save of survey drafts
 * Provides debounced saving to prevent excessive API calls
 */
@Injectable({
  providedIn: 'root',
})
// SEM@460788d1a27cc01214df67533d368460b11f3568: manage auto-save and immediate persistence of survey draft responses
export class SurveyDraftService implements OnDestroy {
  /** Debounce time in milliseconds */
  private readonly autoSaveDebounceMs = 2000;

  /** Subject for queuing save operations */
  private saveSubject$ = new Subject<SavePayload>();

  /**
   * project_id / linked_threat_model_id of the response being edited. The draft
   * PUT replaces them, so every save carries the current values; they are read
   * when the save fires, not when it is queued.
   */
  private links: { responseId: string; links: DraftLinks } | null = null;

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

  // SEM@feaf765d0e4f372d17e38da0bcda6854583b55f8: inject dependencies and initialize the auto-save pipeline (mutates shared state)
  constructor(
    private responseService: SurveyResponseService,
    private logger: LoggerService,
  ) {
    this.initAutoSave();
  }

  // SEM@47259dcc3bd1f66f245714931e1330a50558a80a: unsubscribe from auto-save and complete the save subject on teardown
  ngOnDestroy(): void {
    this.saveSubscription?.unsubscribe();
    this.saveSubject$.complete();
  }

  /**
   * Record the response's current project and threat model links so every
   * draft save carries them. Call after loading and after each PATCH of either.
   */
  public setLinks(responseId: string, links: DraftLinks): void {
    this.links = { responseId, links };
  }

  /**
   * Links for a save of this response. Deliberately not cleared by clearState:
   * a save queued just before the component is destroyed still fires and must
   * carry them; the next response's setLinks replaces them.
   */
  private linksFor(responseId: string): DraftLinks {
    return this.links?.responseId === responseId ? this.links.links : {};
  }

  /**
   * Queue a save operation (debounced)
   * Multiple calls within the debounce window will only result in one save
   */
  // SEM@460788d1a27cc01214df67533d368460b11f3568: enqueue a debounced draft save, marking unsaved changes immediately (mutates shared state)
  public queueSave(
    responseId: string,
    answers: Record<string, unknown>,
    uiState: SurveyUIState,
    surveyId: string,
  ): void {
    this.hasUnsavedChangesSubject$.next(true);
    this.saveSubject$.next({ responseId, answers, uiState, surveyId });
  }

  /**
   * Force an immediate save (bypasses debounce)
   * Use this when the user explicitly saves or before navigation
   */
  // SEM@460788d1a27cc01214df67533d368460b11f3568: immediately persist a draft response, bypassing the debounce queue (reads DB)
  public saveNow(
    responseId: string,
    answers: Record<string, unknown>,
    uiState: SurveyUIState,
    surveyId: string,
  ): Observable<SurveyResponse> {
    this.isSavingSubject$.next(true);
    this.saveErrorSubject$.next(null);

    return this.responseService
      .updateDraft(responseId, answers, uiState, surveyId, this.linksFor(responseId))
      .pipe(
        switchMap(response => {
          this.isSavingSubject$.next(false);
          this.lastSavedSubject$.next(new Date());
          this.hasUnsavedChangesSubject$.next(false);
          this.logger.debug('Draft saved immediately', { responseId });
          return [response];
        }),
        catchError(error => {
          this.isSavingSubject$.next(false);
          this.saveErrorSubject$.next('Failed to save draft');
          this.logger.error('Failed to save draft immediately', error);
          throw error;
        }),
      );
  }

  /**
   * Clear the save state (call when starting a new survey or leaving)
   */
  // SEM@47259dcc3bd1f66f245714931e1330a50558a80a: reset all save state observables to their initial idle values (mutates shared state)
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
  // SEM@460788d1a27cc01214df67533d368460b11f3568: subscribe to the save queue with debounce to persist drafts automatically (mutates shared state)
  private initAutoSave(): void {
    this.saveSubscription = this.saveSubject$
      .pipe(
        debounceTime(this.autoSaveDebounceMs),
        switchMap(({ responseId, answers, uiState, surveyId }) => {
          this.isSavingSubject$.next(true);
          this.saveErrorSubject$.next(null);
          return this.responseService
            .updateDraft(responseId, answers, uiState, surveyId, this.linksFor(responseId))
            .pipe(
              catchError(error => {
                this.isSavingSubject$.next(false);
                this.saveErrorSubject$.next('Failed to save draft');
                this.logger.error('Auto-save failed', error);
                return EMPTY;
              }),
            );
        }),
      )
      .subscribe({
        next: () => {
          this.isSavingSubject$.next(false);
          this.saveErrorSubject$.next(null);
          this.lastSavedSubject$.next(new Date());
          this.hasUnsavedChangesSubject$.next(false);
          this.logger.debug('Draft auto-saved');
        },
        error: error => {
          this.isSavingSubject$.next(false);
          this.saveErrorSubject$.next('Failed to save draft');
          this.logger.error('Auto-save subscription error', error);
        },
      });
  }
}
