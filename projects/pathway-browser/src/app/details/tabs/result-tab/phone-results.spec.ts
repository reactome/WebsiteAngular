import { describe, expect, it } from 'vitest';
import { counted, identifiersFound, rankOf } from './phone-results';

describe('identifiersFound', () => {
  it('counts each submitted identifier once, however many it maps to', () => {
    // The head of the mapping the analysis service wrote for a 20-gene list.
    const csv = [
      'Submitted identifier,Found identifier,Resource',
      'RB1,P06400,UNIPROT',
      'CDKN1A,ENST00000244741,ENSEMBL',
      'CDKN1A,ENSG00000124762,ENSEMBL',
      'CDKN1A,P38936,UNIPROT',
      '',
    ].join('\n');
    expect(identifiersFound(csv)).toBe(2);
  });

  it('reads Windows line ends and a last line without one', () => {
    const csv =
      'Submitted identifier,Found identifier,Resource\r\nTP53,P04637,UNIPROT\r\nMDM2,Q00987,UNIPROT';
    expect(identifiersFound(csv)).toBe(2);
  });

  it('is 0 for a mapping with nothing found', () => {
    expect(identifiersFound('Submitted identifier,Found identifier,Resource\n')).toBe(0);
  });

  it('is null for an answer that is not the mapping', () => {
    expect(identifiersFound('')).toBeNull();
    expect(identifiersFound('<html>Not found</html>')).toBeNull();
  });
});

describe('counted', () => {
  it('says one without a plural, and groups thousands', () => {
    expect(counted(1, 'pathway')).toBe('1 pathway');
    expect(counted(0, 'identifier')).toBe('0 identifiers');
    expect(counted(1323, 'pathway')).toBe('1,323 pathways');
  });
});

describe('rankOf', () => {
  it('ranks a row by its page and its place on it', () => {
    expect(rankOf(0, 20, 0)).toBe(1);
    expect(rankOf(0, 20, 19)).toBe(20);
    expect(rankOf(2, 20, 4)).toBe(45);
  });
});
