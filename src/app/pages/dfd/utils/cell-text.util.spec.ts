import { describe, expect, it } from 'vitest';

import { cleanCellText } from './cell-text.util';

describe('cleanCellText', () => {
  it.each([
    ['a tab', 'a\tb', 'a b'],
    ['control characters', 'a\u0000\u0007\u007F\u0085b', 'ab'],
    ['Windows line breaks', 'a\r\nb', 'a\nb'],
    ['a zero-width space and a byte order mark', '\uFEFFa\u200Bb', 'ab'],
    ['bidirectional overrides and isolates', '\u202Ea\u202C\u2066b\u2069', 'ab'],
    ['Hangul fillers', 'a\u3164\uFFA0b', 'ab'],
    ['joiners between Latin letters', 'a\u200Cb\u200Dc', 'abc'],
    ['a joiner at the end', '\u{1F469}\u200D', '\u{1F469}'],
    ['a repeated joiner at the end', '\u{1F469}\u200D\u200D', '\u{1F469}'],
    ['space around it, and a joiner that leaves at the edge', ' \u200D\u{1F469} ', '\u{1F469}'],
    ['direction marks between Latin letters', 'a\u200Eb\u200F', 'ab'],
    ['a doubled direction mark', '\u05D0\u200F\u200F', '\u05D0\u200F'],
    ['more than three stacked marks', 'x\u0301\u0302\u0303\u0304\u0305y', 'x\u0301\u0302\u0303y'],
    [
      'marks stacked across a removed joiner',
      'x\u0301\u0302\u200D\u0303\u0304',
      'x\u0301\u0302\u0303',
    ],
  ])('cleans %s', (_, text, expected) => {
    expect(cleanCellText(text)).toBe(expected);
  });

  it.each([
    ['line breaks', 'a\nb'],
    ['a joined emoji', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
    ['an emoji with a variation selector', '\u2764\uFE0F\u200D\u{1F525}'],
    ['a Persian non-joiner', '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'],
    ['a Sinhala joiner', '\u0DC1\u0DCA\u200D\u0DBB\u0DD3'],
    ['a direction mark beside Hebrew', '\u05D0\u200F!'],
    ['full-width punctuation', '\u7528\u6237\uFF0C\u540D\u79F0\uFF1AA'],
    ['Burmese with several marks', '\u1019\u103C\u103D\u103E\u1031\u1037'],
  ])('keeps %s', (_, text) => {
    expect(cleanCellText(text)).toBe(text);
  });
});
