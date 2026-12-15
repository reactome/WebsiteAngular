import { describe, expect, it } from 'vitest';
import { alphaFoldModel } from './alphafold-model';

const model = (id: string) => ({
  summary: { model_identifier: id, model_url: `https://models.invalid/${id}.cif` },
});

// The viewer drew the summary's first model under the protein's own name; the
// summary lists other models first for some proteins now (BCL2, 15 Dec 2026).
describe("a protein's AlphaFold model", () => {
  it("is the accession's own, wherever the summary lists it", () => {
    expect(
      alphaFoldModel([model('AF-0000000210675082'), model('AF-P10415-F1'), model('AF-1')], 'P10415')
    ).toEqual({ id: 'AF-P10415-F1', url: 'https://models.invalid/AF-P10415-F1.cif' });
  });

  it("is the first listed, under its own name, when the accession's own is not there", () => {
    expect(alphaFoldModel([model('AF-0000000210675082'), model('AF-2')], 'P10415')).toEqual({
      id: 'AF-0000000210675082',
      url: 'https://models.invalid/AF-0000000210675082.cif',
    });
  });

  it('is none for a summary with no models', () => {
    expect(alphaFoldModel(undefined, 'P10415')).toBeUndefined();
    expect(alphaFoldModel([], 'P10415')).toBeUndefined();
    expect(alphaFoldModel([{}], 'P10415')).toBeUndefined();
  });
});
