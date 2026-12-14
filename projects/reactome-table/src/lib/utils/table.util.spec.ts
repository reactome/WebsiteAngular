import { describe, expect, it } from 'vitest';
import { parseClipboardText } from './table.util';

// Spec 034, T032: what a paste into the table and the phone's Paste button both read.
describe('parseClipboardText', () => {
  it('reads a line a row and a tab between cells', () => {
    expect(parseClipboardText('TP53\t1.5\nBAX\t2')).toEqual([
      ['TP53', '1.5'],
      ['BAX', '2'],
    ]);
  });

  it('starts no row for the line break that ends copied text', () => {
    expect(parseClipboardText('TP53\nBAX\n')).toEqual([['TP53'], ['BAX']]);
    expect(parseClipboardText('TP53\r\nBAX\r\n')).toEqual([['TP53'], ['BAX']]);
  });

  it('keeps an empty line inside the text, and reads empty text as one empty cell', () => {
    expect(parseClipboardText('TP53\n\nBAX')).toEqual([['TP53'], [''], ['BAX']]);
    expect(parseClipboardText('')).toEqual([['']]);
  });
});
