/**
 * Removes the characters the API refuses from text the user typed or pasted into a cell.
 * Mirrors `internal/unicodecheck` in the tmi server; one refused character makes every
 * later save of the diagram fail.
 */

const REFUSED_ANYWHERE =
  // Control characters except line breaks, zero-width space, byte order mark, bidirectional
  // embeddings, overrides and isolates, Hangul fillers
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B\uFEFF\u202A-\u202E\u2066-\u2069\u3164\uFFA0]/g;

// The server's own ranges: \p{M} would also cut ordinary Burmese and Tibetan text
const COMBINING_MARK =
  // eslint-disable-next-line no-misleading-character-class -- matches single code points on purpose
  /[\u0300-\u036F\u0483-\u0489\u0591-\u05BD\u0610-\u061A\u064B-\u065F\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962\u0963\u0981-\u0983\u09BC\u09BE-\u09CD\u0A01-\u0A03\u0A3C-\u0A4D\u0A81-\u0A83\u0ABC-\u0ACD\u0B01-\u0B03\u0B3C-\u0B4D\u0B82\u0B83\u0BBE-\u0BCD\u0C00-\u0C03\u0C3E-\u0C4D\u0C81-\u0C83\u0CBC-\u0CCD\u0D00-\u0D03\u0D3B-\u0D4D\u0D81-\u0D83\u0DCA-\u0DDF\u0E31-\u0E3A\u0E47-\u0E4E]/;
const MAX_STACKED_MARKS = 3;

const INHERITED_MARK = /(?=\p{M})\p{Script=Inherited}/u;
const INDIC =
  /(?=[\p{L}\p{M}])[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Myanmar}\p{Script=Khmer}]/u;
const ARABIC = /(?=[\p{L}\p{M}])\p{Script=Arabic}/u;
const HEBREW = /(?=[\p{L}\p{M}])\p{Script=Hebrew}/u;
const EMOJI =
  // eslint-disable-next-line no-misleading-character-class -- matches single code points on purpose
  /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FAFF}\u2600-\u27BF\uFE00-\uFE0F\u{E0020}-\u{E007F}]/u;

const ZWNJ = '\u200C';
const ZWJ = '\u200D';
const DIRECTION_MARK = /[\u200E\u200F]/;

/**
 * Clean the text of a label or a metadata entry. Line breaks inside it stay, a tab
 * becomes a space, and space around it goes.
 * Joiners and direction marks stay where Indic, Arabic, Hebrew and emoji text needs them.
 */
export function cleanCellText(text: string): string {
  const input = [
    ...text
      .normalize('NFC')
      .replace(/\r\n?/g, '\n')
      .replace(/\t/g, ' ')
      .replace(REFUSED_ANYWHERE, '')
      .trim(),
  ];
  const kept: string[] = [];
  let stackedMarks = 0;

  input.forEach((char, i) => {
    if (COMBINING_MARK.test(char)) {
      if (stackedMarks === MAX_STACKED_MARKS) return;
      stackedMarks++;
    } else {
      if (!isAllowedInContext(char, kept, input[i + 1] ?? '')) return;
      stackedMarks = 0;
    }
    kept.push(char);
  });
  const cleaned = kept.join('');
  // Removing a character gives the ones beside it new neighbors
  return cleaned === text ? cleaned : cleanCellText(cleaned);
}

/** Whether a joiner or a direction mark is allowed between these neighbors; true for other characters. */
function isAllowedInContext(char: string, before: string[], next: string): boolean {
  // Vowel signs shared between scripts are passed over to reach their letter
  const letterBefore = [...before].reverse().find(c => !INHERITED_MARK.test(c)) ?? '';
  const between = (script: RegExp): boolean => script.test(letterBefore) && script.test(next);
  const beside = (script: RegExp): boolean => script.test(letterBefore) || script.test(next);
  const previous = before.at(-1) ?? '';

  if (char === ZWNJ) return between(INDIC) || between(ARABIC);
  if (char === ZWJ) {
    return (
      previous !== '' && next !== '' && (between(INDIC) || EMOJI.test(previous) || EMOJI.test(next))
    );
  }
  if (DIRECTION_MARK.test(char)) {
    return (
      !DIRECTION_MARK.test(previous) &&
      !DIRECTION_MARK.test(next) &&
      (beside(HEBREW) || beside(ARABIC))
    );
  }
  return true;
}
