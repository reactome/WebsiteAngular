// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dataFile } from './spec-support.ts';
import { speciesList } from './species-list.ts';

/**
 * `getSpeciesList` and graph-core's `SpeciesService.getSpecies` (species-list.ts)
 * on a data file built for the case: what the fixture cannot show.
 */
const data = dataFile({
  resources: [['UNIPROT', 1]],
  // The first species' taxonomy id is the second's database id.
  species: [100, 9606],
  speciesTaxIds: ['9606', '555'],
  speciesNames: ['ǅx species', 'Other species'],
  pathways: [],
  entities: [],
  keys: {},
  interactorKeys: {},
  interactors: [],
});

describe('speciesList', () => {
  it('reads digits as a taxonomy id first, then as a database id', () => {
    expect(speciesList(data, '9606')).toEqual([{ dbId: 100, taxId: '9606' }]);
    expect(speciesList(data, '100')).toEqual([{ dbId: 100, taxId: '9606' }]);
  });

  it('capitalises a name as StringUtils.capitalize does, a digraph in title case', () => {
    // Lower-cased to ǆx, then Character.toTitleCase: ǅ, not the upper case Ǆ.
    expect(speciesList(data, 'ǄX_SPECIES')).toEqual([{ dbId: 100, taxId: '9606' }]);
    expect(speciesList(data, 'Other_species')).toEqual([{ dbId: 9606, taxId: '555' }]);
  });
});
