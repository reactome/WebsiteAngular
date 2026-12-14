import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { firstValueFrom } from 'rxjs';
import { cell, TableStore } from './table.store';

/**
 * The grid always carries a trailing blank row and column -- that is how the
 * store finds the end of the user's data -- so the fixtures include them.
 */
function grid(columnName: string) {
  return [
    [cell(''), cell(columnName), cell('')],
    [cell('1'), cell('TP53'), cell('')],
    [cell('2'), cell('BAX'), cell('')],
    [cell('3'), cell(''), cell('')],
  ];
}

function storeWith(columnName: string) {
  const store = TestBed.inject(TableStore);
  store.setState((state) => ({
    ...state,
    dataset: grid(columnName),
    numberOfRows: 4,
    numberOfColumns: 3,
    settings: { ...state.settings, renameCols: true, renameRows: false },
  }));
  return store;
}

describe('TableStore.cleanData$', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [TableStore] }));

  it('keeps the data when the column has been given a name', async () => {
    expect(await firstValueFrom(storeWith('Genes').cleanData$)).toEqual([
      ['Genes'],
      ['TP53'],
      ['BAX'],
    ]);
  });

  // The reported bug: an unnamed column made the header row look like the first
  // empty row, so the whole table was sliced away and an empty dataset was
  // submitted -- which the analysis service rejected with nothing to show.
  it('keeps the data when the column has been left unnamed', async () => {
    expect(await firstValueFrom(storeWith('').cleanData$)).toEqual([[''], ['TP53'], ['BAX']]);
  });
});

// Spec 034, T032: a phone's data step shows the first rows of a long list and
// "N more rows", and has a Paste button that pastes from outside the table.
describe('TableStore.dataRowCount$', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [TableStore] }));

  it('counts the rows of data, not the column names', async () => {
    expect(await firstValueFrom(storeWith('Genes').dataRowCount$)).toBe(2);
  });

  it('counts none in an empty table', async () => {
    const store = storeWith('Genes');
    store.clear();
    expect(await firstValueFrom(store.dataRowCount$)).toBe(0);
  });
});

/** An empty table as the analysis form makes one: generated, its columns named. */
function emptyTable() {
  const store = TestBed.inject(TableStore);
  store.settings({ settings: { renameCols: true, renameRows: false, importMapHeaders: false } });
  store.init({ numberOfRows: 10, numberOfColumns: 3 });
  return store;
}

describe('TableStore.pasteIntoData', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [TableStore] }));

  it('pastes at the first cell of data when nothing is selected', async () => {
    const store = emptyTable();
    store.pasteIntoData({ table: [['EGFR'], ['KRAS'], ['MYC']] });
    expect(await firstValueFrom(store.cleanData$)).toEqual([['A'], ['EGFR'], ['KRAS'], ['MYC']]);
    expect(await firstValueFrom(store.dataRowCount$)).toBe(3);
  });

  it('pastes at the selection, as a paste into the table does', async () => {
    const store = emptyTable();
    store.pasteIntoData({ table: [['TP53'], ['BAX']] });
    store.selectCell({ coords: { x: 1, y: 2 }, shift: false });
    store.pasteIntoData({ table: [['EGFR'], ['KRAS']] });
    expect(await firstValueFrom(store.cleanData$)).toEqual([['A'], ['TP53'], ['EGFR'], ['KRAS']]);
  });
});
