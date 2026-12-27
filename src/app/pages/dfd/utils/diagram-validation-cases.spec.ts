/**
 * Runs the cases tmi uses to test its diagram validation against the client's filter.
 * The file is a copy of tmi's api-schema/diagram-validation-cases.json; CI fails when
 * it differs from tmi main (`pnpm run check:diagram-cases`).
 */
import { describe, expect, it } from 'vitest';

import { Cell } from '../../../core/types/websocket-message.types';
import cases from '../../../../testing/fixtures/diagram-validation-cases.json';
import { sanitizeCellsForApi } from './cell-property-filter.util';
import { cleanCellText } from './cell-text.util';

const UNKNOWN_MEMBER = /^unknown member/;
const REFUSED_CHARACTER = /in a label$|in label$/;

const named = (pattern: RegExp): [string, Cell[]][] =>
  cases
    .filter(c => !c.valid && pattern.test(c.name))
    .map(c => [c.name, c.cells as unknown as Cell[]]);

/** The text of every label in the cells. */
function labelTexts(cells: Cell[]): string[] {
  const texts: string[] = [];
  JSON.stringify(cells, (key, value: unknown) => {
    if (key === 'text' && typeof value === 'string') texts.push(value);
    return value;
  });
  return texts;
}

describe('diagram validation cases shared with tmi', () => {
  it('still finds the cases that are picked by name', () => {
    expect(named(UNKNOWN_MEMBER)).not.toHaveLength(0);
    expect(named(REFUSED_CHARACTER)).not.toHaveLength(0);
  });

  it.each(cases.filter(c => c.valid).map(c => [c.name, c.cells as unknown as Cell[]] as const))(
    'sends a valid diagram unchanged: %s',
    (_name, cells) => {
      expect(sanitizeCellsForApi(cells)).toEqual(cells);
      expect(labelTexts(cells).map(cleanCellText)).toEqual(labelTexts(cells));
    },
  );

  it.each(named(UNKNOWN_MEMBER))('removes an %s', (_name, cells) => {
    expect(JSON.stringify(cells)).toContain('bogus');
    expect(JSON.stringify(sanitizeCellsForApi(cells))).not.toContain('bogus');
  });

  it.each(named(REFUSED_CHARACTER))('cleans a %s', (_name, cells) => {
    const texts = labelTexts(cells);
    expect(texts.map(cleanCellText)).not.toEqual(texts);
  });
});
