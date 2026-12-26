import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable, filter, finalize, map, take } from 'rxjs';

/**
 * Diagram saves that have not finished. Root-level, because a save outlives the editor
 * that sent it: an editor that opens the same diagram must wait, or it would load the
 * older diagram and the late save could overwrite its edits.
 */
@Injectable({ providedIn: 'root' })
export class AppPendingSavesService {
  private readonly _saves$ = new BehaviorSubject<ReadonlyMap<Observable<unknown>, string>>(
    new Map(),
  );

  /** Count a save as unfinished until its result completes or fails. */
  track(diagramId: string, result$: Observable<unknown>): void {
    if (this._saves$.value.has(result$)) {
      return;
    }
    this._saves$.next(new Map(this._saves$.value).set(result$, diagramId));
    result$
      .pipe(
        finalize(() => {
          const saves = new Map(this._saves$.value);
          saves.delete(result$);
          this._saves$.next(saves);
        }),
      )
      // Whoever asked for the save handles its failure
      .subscribe({ error: () => {} });
  }

  /** Emits once, when no save of the diagram is unfinished. */
  whenSaved(diagramId: string): Observable<void> {
    return this._saves$.pipe(
      filter(saves => ![...saves.values()].includes(diagramId)),
      take(1),
      map(() => undefined),
    );
  }
}
