# ADR 0012: Defaults chosen during development, ratified

- **Status:** Accepted
- **Date:** 2027-01-02
- **Decision by:** Eric Fitzgerald (human decision)
- **Related:** [ADR 0009](0009-rejected-edit-reloads-diagram.md),
  [ADR 0011](0011-version-check-on-whole-saves.md), #1130, #1152, #1157, #1168, #1171

## Context

Small questions that came up while building were settled with a conservative default instead of a
question to Eric, and listed for a later ruling.

## Decision

Eric confirmed all of them on 2027-01-02. The date after each one is the day it was chosen.

- Readers keep cell selection in read-only mode: they need it for metadata and threats (2026-12-25)
- Opening a diagram never re-fits a container that holds nodes: it could reorder hand-placed nodes (2026-12-25)
- A node's own parent wins over a stored children list; a list still places a node that has no parent, because other clients may write only lists (2026-12-25)
- If ending a session fails, the host leaves it locally and is told it may still be active (2026-12-25)
- A waiting save that is replaced passes its thumbnail on if the newer save has none (2026-12-25)
- An autosave retry is dropped, not postponed, during a drag or a session: the next edit or leaving saves (2026-12-25). Replaced for drags by [ADR 0014](0014-ratified-development-defaults-2.md)
- One rejection limit, more than 3 in any 60 s, replaces 3 reloads / 5 rejections: every rejection now reloads (2026-12-25)
- Repeated rejected edits over a second apart can delay the reload; accepted and noted on #1130 (2026-12-25)
- If the reload at the limit fails, the user stays in the session: leaving could save the rejected edit (2026-12-25)
- The message after leaving for rejected edits shows for 6 s, like the "disconnected" one (2026-12-25)
- Undo restores only properties that differ, and re-adds a cell that is gone: keeps others' edits (2026-12-25)
- A remote update for a missing cell is rejected: it may be partial (2026-12-25)
- Deleting a container moves its contents to its parent, without re-running auto-layout (2026-12-25)
- Log redaction of a bare `code`: 16+ characters with a digit, no spaces (2026-12-25)
- The threat editor stays closed if assets fail to load (2026-12-25)
- The partial-import warning shows for 8 s (2026-12-25)
- Moved held @oxc-project/runtime to 0.164 with vite 8.4.6: its hold rule says they move together (2026-12-24)
- On load, stored attributes of the wrong type, unknown marker names and stored router/connector args are dropped; only the client's own ports are kept (2026-12-26)
- A cell that does not load, a duplicate cell id or an edge without its node opens the diagram read-only (2026-12-26)
- Failed saves: no shared message for 400/403, shown 5 s; a failed auto-save keeps the typed text (2026-12-26). Since #1168 there is none for a 401 either, unless it is a step-up challenge: the sign-out already tells the user
- After leaving, a disconnect or an error, editing locks until a check (every 15 s, visible tab) finds no session; readers also get the banner and Rejoin; Rejoin never creates a session (2026-12-26)
- The thumbnail on leaving is given up after 5 s (2026-12-26)
- Auto-layout: rows by top or center; edges between nodes sort them only on a first fit; unlocking keeps the user's order (2026-12-26)
- The Control-click guard is macOS only; leaving the window can split a drag into two undo steps (2026-12-26)
- Labels are limited to 256 characters, as in the API (2026-12-26)
- The first participant list of a connection is not announced (2026-12-26)
- #1152: name, description and checkbox edits never open the conflict dialog; the last one wins, as before (2026-12-26)
- #1152: a save stored without its answer arriving is reported as someone else's change (2026-12-26)
- #1152: after ending a session yourself, the "session elsewhere" banner shows for 1-2 s while reloading (2026-12-26)
- #1130: a load problem names at most three cells, then an ellipsis (2026-12-26)
- #1130: a removed participant reads as having left, until the server says which it was (2026-12-26)
- #1130: the label length limit applies before refused characters are removed, so a long paste can lose a little more (2026-12-26)
- Took glob 15.0.20 and minimatch 11.0.31, not the newest: those were hours old (2026-12-31)
- #1130: the fallback load is forced and discards anything drawn while waiting for the session: it could not be saved (2026-12-31)
- #1130: overlapping loads are left as follow-ups (#1157), not fixed in that change: rare, and no review blocked on them (2026-12-31)
- If the version of an object is not known, its save goes through unchecked (`If-Match: *`): the server does not require one yet (2027-01-01)
- Team, project and add-on dialogs close on "Load latest version" and the list reloads, instead of refilling the dialog (2027-01-01)
- Add-on edits check the version too, though they send only the changed fields (2027-01-01)
- Every PUT gives up after 45 s, as PATCH did: later draft saves wait for the one before (2027-01-01)
- A failed load of the threat model list keeps the old list on the dashboard; a failed load of a note returns to the threat model (2027-01-01)
- The diagram editor no longer clears the clipboard when a session ends early: pasting is the user's choice (2027-01-01)
- `LoggerService.error` logs a LoadLatestError as info, instead of a check at each call site: one place to keep right (2027-01-01)
- `_resyncPending` stays: without it a session's diagram could trigger a late "edit refused" message (2027-01-01)
- "Overwrite" during a session reuses the "could not be saved" text, which does not name the session: no new string in 16 languages (2027-01-01)
- The admin guard shows the existing "no permission" message; its unread `?error=` parameter is gone (2027-01-01)
- A list with more than 100 pages (10,000 entries) makes an export fail instead of leaving entries out (2027-01-01)
- A failed first load of the dashboard shows "Could not load" with Retry, also briefly during a sign-out (2027-01-01)
- After a token refresh, only a 401 of the repeated request signs the user out; before, any error did (2027-01-01)

## Consequences

- These are decisions, not open questions: changing one needs Eric's approval.
- New defaults are collected in `docs/DECISIONS-UNRATIFIED.md` until the next ruling.
