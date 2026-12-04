import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

import type { components } from '@app/generated/api-types';
import { calculateOffset } from '@app/shared/utils/pagination.util';
import { NoteFormResult } from '@app/shared/components/note-editor-dialog/note-editor-dialog.component';
import { ThreatModelService } from './threat-model.service';
import { Note, Metadata } from '../models/threat-model.model';

type ApiNoteInput = components['schemas']['NoteInput'];

/**
 * Writable NoteInput fields. Exhaustive: a field added to NoteInput fails
 * compilation here until it is listed.
 */
const NOTE_INPUT_FIELD_SET = {
  name: true,
  content: true,
  description: true,
  include_in_report: true,
  timmy_enabled: true,
} as const satisfies Record<keyof ApiNoteInput, true>;

const NOTE_INPUT_FIELDS = Object.keys(NOTE_INPUT_FIELD_SET) as (keyof ApiNoteInput)[];

/**
 * Build a threat model note POST/PUT body from the note editor result, keeping
 * only NoteInput keys (the editor result can carry others, such as `sharable`).
 */
function buildNoteBody(formValue: NoteFormResult): Partial<ApiNoteInput> {
  const body: Record<string, unknown> = {};
  for (const field of NOTE_INPUT_FIELDS) {
    if (formValue[field] !== undefined) {
      body[field] = formValue[field];
    }
  }
  return body;
}

/** Notes loaded for one page of the notes sub-table. */
export interface NotesPage {
  notes: Note[];
  total: number;
}

/**
 * Note CRUD orchestration extracted from TmEditComponent. The two-phase
 * addNote flow (saveEvent + afterClosed) stays in the component because it
 * must touch the dialog's componentInstance; this service only owns the
 * API calls. Does NOT touch notesDataSource or pagination view state.
 */
@Injectable({ providedIn: 'root' })
// SEM@139bebbae2731b16f251536df55fbd29ea901c42: orchestrate note CRUD API calls for a threat model
export class TmNoteCrudService {
  // SEM@139bebbae2731b16f251536df55fbd29ea901c42: inject ThreatModelService dependency
  constructor(private threatModelService: ThreatModelService) {}

  /** Load one page of notes for a threat model. */
  // SEM@139bebbae2731b16f251536df55fbd29ea901c42: fetch one page of notes for a threat model (reads DB)
  loadNotes(threatModelId: string, pageIndex: number, pageSize: number): Observable<NotesPage> {
    const offset = calculateOffset(pageIndex, pageSize);
    return this.threatModelService.getNotesForThreatModel(threatModelId, pageSize, offset).pipe(
      map(response => ({
        notes: response.notes ?? [],
        total: response.total ?? 0,
      })),
    );
  }

  /** Create a note from the note editor form value. */
  // SEM@139bebbae2731b16f251536df55fbd29ea901c42: store a new note for a threat model from form values (reads DB)
  createNote(threatModelId: string, formValue: NoteFormResult): Observable<Note> {
    return this.threatModelService.createNote(threatModelId, buildNoteBody(formValue));
  }

  /** Update a note from the note editor form value; emits the updated note. */
  // SEM@139bebbae2731b16f251536df55fbd29ea901c42: update an existing note for a threat model from form values (reads DB)
  updateNote(threatModelId: string, noteId: string, formValue: NoteFormResult): Observable<Note> {
    return this.threatModelService.updateNote(threatModelId, noteId, buildNoteBody(formValue));
  }

  /** Delete a note; emits the success boolean. */
  // SEM@139bebbae2731b16f251536df55fbd29ea901c42: delete a note from a threat model by ID (reads DB)
  deleteNote(threatModelId: string, noteId: string): Observable<boolean> {
    return this.threatModelService.deleteNote(threatModelId, noteId);
  }

  /** Update a note's metadata; emits the updated metadata array. */
  // SEM@139bebbae2731b16f251536df55fbd29ea901c42: update metadata on a note for a threat model (reads DB)
  updateNoteMetadata(
    threatModelId: string,
    noteId: string,
    metadata: Metadata[],
  ): Observable<Metadata[]> {
    return this.threatModelService.updateNoteMetadata(threatModelId, noteId, metadata);
  }
}
