// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DATA_LICENSE,
  MIN_DESCRIPTION,
  PROFILES,
  articleLd,
  citationsOf,
  curatorsOf,
  dataCatalogLd,
  datasetLd,
  describedAtLength,
  entityLd,
  objectLd,
  type DescribedObject,
  type JsonLd,
} from './structured-data';

const ORIGIN = 'https://test.example.org';
const DESCRIPTION = 'A sentence about the site, long enough for any profile to accept.';

const PATHWAY: DescribedObject = {
  stId: 'R-HSA-109581',
  displayName: 'Apoptosis',
  schemaClass: 'Pathway',
  speciesName: 'Homo sapiens',
  summary:
    'Apoptosis is a distinct form of cell death that is functionally and morphologically different from necrosis.',
  citations: ['https://pubmed.ncbi.nlm.nih.gov/123/', 'https://doi.org/10.1000/xyz'],
};

/** The fields a description lacks of those named: what a validator would say is missing. */
const missing = (ld: JsonLd, fields: readonly string[]) =>
  fields.filter((field) => {
    const value = ld[field];
    return value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
  });

/** Each profile's minimum and recommended properties (bioschemas.org/profiles, research R7). */
const DATA_CATALOG = {
  minimum: ['description', 'keywords', 'name', 'provider', 'url'],
  // Of the recommended: what Reactome has. Not citation, identifier or publication.
  recommended: ['dataset', 'license'],
};
const DATASET = {
  minimum: ['description', 'identifier', 'keywords', 'license', 'name', 'url'],
  // Of the recommended: what a pathway has. Not distribution, measurementTechnique.
  recommended: [
    'citation',
    'creator',
    'includedInDataCatalog',
    'isAccessibleForFree',
    'isPartOf',
    'version',
  ],
};

describe("the home page's description: Bioschemas DataCatalog", () => {
  const ld = dataCatalogLd(ORIGIN, DESCRIPTION);

  it("has the profile's minimum and the recommended Reactome can fill", () => {
    expect(missing(ld, [...DATA_CATALOG.minimum, ...DATA_CATALOG.recommended])).toEqual([]);
  });

  it('names the profile it follows, Reactome, its licence and its pathways', () => {
    expect(ld).toMatchObject({
      '@context': ['https://schema.org', { dct: 'http://purl.org/dc/terms/' }],
      '@type': 'DataCatalog',
      'dct:conformsTo': { '@id': PROFILES.DataCatalog },
      '@id': `${ORIGIN}/`,
      name: 'Reactome',
      description: DESCRIPTION,
      license: DATA_LICENSE,
      provider: { '@type': 'Organization', name: 'Reactome', url: `${ORIGIN}/` },
      dataset: { '@type': 'Dataset', url: `${ORIGIN}/PathwayBrowser` },
    });
  });
});

describe("a pathway's description: Bioschemas Dataset", () => {
  const ld = datasetLd(ORIGIN, PATHWAY, '98');

  it("has the profile's minimum and the recommended a pathway can fill", () => {
    expect(missing(ld, [...DATASET.minimum, ...DATASET.recommended])).toEqual([]);
  });

  it('is the pathway in Reactome, at its detail page, in the release', () => {
    expect(ld).toEqual({
      '@context': ['https://schema.org', { dct: 'http://purl.org/dc/terms/' }],
      '@type': 'Dataset',
      'dct:conformsTo': { '@id': PROFILES.Dataset },
      '@id': `${ORIGIN}/content/detail/R-HSA-109581`,
      identifier: 'R-HSA-109581',
      name: 'Apoptosis',
      description: PATHWAY.summary,
      url: `${ORIGIN}/content/detail/R-HSA-109581`,
      keywords: ['pathway', 'Homo sapiens'],
      license: DATA_LICENSE,
      isAccessibleForFree: true,
      version: '98',
      isPartOf: { '@type': 'DataCatalog', '@id': `${ORIGIN}/`, name: 'Reactome' },
      includedInDataCatalog: { '@type': 'DataCatalog', '@id': `${ORIGIN}/`, name: 'Reactome' },
      creator: { '@type': 'Organization', name: 'Reactome' },
      publisher: { '@type': 'Organization', name: 'Reactome', url: `${ORIGIN}/` },
      citation: PATHWAY.citations,
    });
  });

  it('leaves out what it does not know: the release, the literature', () => {
    const bare = datasetLd(ORIGIN, { ...PATHWAY, citations: [] });
    expect(bare).not.toHaveProperty('version');
    expect(bare).not.toHaveProperty('citation');
    expect(missing(bare, DATASET.minimum)).toEqual([]);
  });

  it('is described in at least 50 characters, its kind and species after a short summary', () => {
    expect(describedAtLength({ ...PATHWAY, summary: 'Cells die.' }, 'pathway')).toBe(
      'Cells die. A pathway in Homo sapiens, curated and peer-reviewed in Reactome.'
    );
    const { summary: _none, ...unsummarised } = PATHWAY;
    expect(describedAtLength(unsummarised, 'pathway')).toBe(
      'Apoptosis. A pathway in Homo sapiens, curated and peer-reviewed in Reactome.'
    );
    const { speciesName: _no, ...nowhere } = unsummarised;
    const shortest = describedAtLength({ ...nowhere, displayName: 'X' }, 'pathway');
    expect(shortest.length).toBeGreaterThanOrEqual(MIN_DESCRIPTION);
    expect(describedAtLength(PATHWAY, 'pathway')).toBe(PATHWAY.summary);
  });
});

describe("a pathway's curators (decision of 14 Dec)", () => {
  // Placeholder people only: never a real one in a fixture.
  const person = (dbId: number, firstname: string, orcidId?: string) => ({
    dbId,
    schemaClass: 'Person',
    surname: 'Person',
    firstname,
    initial: firstname[0],
    ...(orcidId && { orcidId }),
  });
  const edit = (...author: unknown[]) => ({ schemaClass: 'InstanceEdit', author });

  it('names the authors as creators and the rest as contributors, each once', () => {
    const answer = {
      authored: [edit(person(1, 'Test', '0000-0000-0000-0000'))],
      reviewed: [edit(person(2, 'Other'), person(1, 'Test', '0000-0000-0000-0000'))],
      edited: [edit(person(2, 'Other'))],
      revised: [edit({ schemaClass: 'Person', initial: 'N' })],
    };
    const curators = curatorsOf(answer);
    expect(curators).toEqual({
      creators: [
        {
          '@type': 'Person',
          name: 'Test Person',
          givenName: 'Test',
          familyName: 'Person',
          '@id': 'https://orcid.org/0000-0000-0000-0000',
          identifier: 'https://orcid.org/0000-0000-0000-0000',
        },
      ],
      contributors: [
        { '@type': 'Person', name: 'Other Person', givenName: 'Other', familyName: 'Person' },
      ],
    });
    const ld = datasetLd(ORIGIN, { ...PATHWAY, curators });
    expect(ld['creator']).toEqual(curators.creators);
    expect(ld['contributor']).toEqual(curators.contributors);
    expect(ld['publisher']).toEqual({
      '@type': 'Organization',
      name: 'Reactome',
      url: `${ORIGIN}/`,
    });
  });

  it('names nobody from edits written without their authors, and takes an iD only in its own form', () => {
    expect(curatorsOf({ authored: [12, { schemaClass: 'InstanceEdit' }] })).toEqual({
      creators: [],
      contributors: [],
    });
    expect(curatorsOf(null)).toEqual({ creators: [], contributors: [] });
    const [named] = curatorsOf({ authored: [edit(person(1, 'Test', 'not-an-orcid'))] }).creators;
    expect(named).not.toHaveProperty('@id');
    const [linked] = curatorsOf({
      authored: [edit(person(1, 'Test', 'https://orcid.org/0000-0000-0000-000X'))],
    }).creators;
    expect(linked?.['@id']).toBe('https://orcid.org/0000-0000-0000-000X');
  });
});

describe("an entity's description: Reactome's alone", () => {
  const entity = (schemaClass: string): DescribedObject => ({
    stId: 'R-HSA-7',
    displayName: 'TP53 [nucleoplasm]',
    schemaClass,
    speciesName: 'Homo sapiens',
    citations: [],
  });

  it("describes a protein by the Protein profile's minimum, and its species", () => {
    const ld = entityLd(ORIGIN, entity('EntityWithAccessionedSequence'));
    expect(ld).toMatchObject({
      '@type': 'Protein',
      'dct:conformsTo': { '@id': PROFILES.Protein },
      identifier: 'R-HSA-7',
      name: 'TP53 [nucleoplasm]',
      url: `${ORIGIN}/content/detail/R-HSA-7`,
      taxonomicRange: 'Homo sapiens',
      description:
        'TP53 [nucleoplasm]. A protein in Homo sapiens, curated and peer-reviewed in Reactome.',
    });
    expect(ld).not.toHaveProperty('creator');
  });

  it("describes a small molecule by the MolecularEntity profile's minimum, and a complex by schema.org's type", () => {
    const molecule = entityLd(ORIGIN, entity('SimpleEntity')) ?? {};
    expect(molecule['@type']).toBe('MolecularEntity');
    expect(missing(molecule, ['identifier', 'name', 'url'])).toEqual([]);
    const complex = entityLd(ORIGIN, entity('Complex')) ?? {};
    expect(complex['@type']).toBe('BioChemEntity');
    expect(complex).not.toHaveProperty('dct:conformsTo');
  });

  it('describes nothing else of the graph, nor an object without a stable id', () => {
    expect(objectLd(ORIGIN, entity('Reaction'))).toBeUndefined();
    const { stId: _id, ...unidentified } = PATHWAY;
    expect(objectLd(ORIGIN, unidentified)).toBeUndefined();
    expect(objectLd(ORIGIN, entity('Complex'))?.['@type']).toBe('BioChemEntity');
    expect(objectLd(ORIGIN, PATHWAY)?.['@type']).toBe('Dataset');
  });
});

describe("an article's description", () => {
  const ARTICLE = {
    title: 'A story',
    description: 'Something happened.',
    date: '2026-12-01',
    url: `${ORIGIN}/about/news/42-a-story`,
    image: `${ORIGIN}/card.png`,
  };

  it("has an article's headline, picture, date and author: its byline's person", () => {
    const ld = articleLd(ORIGIN, { ...ARTICLE, author: 'Test Person' });
    expect(missing(ld, ['headline', 'image', 'datePublished', 'author', 'publisher'])).toEqual([]);
    expect(ld['author']).toEqual({ '@type': 'Person', name: 'Test Person' });
  });

  it('is by Reactome without a byline, or with one naming Reactome', () => {
    const reactome = { '@type': 'Organization', name: 'Reactome', url: `${ORIGIN}/` };
    expect(articleLd(ORIGIN, ARTICLE)['author']).toEqual(reactome);
    expect(articleLd(ORIGIN, { ...ARTICLE, author: '  ' })['author']).toEqual(reactome);
    expect(articleLd(ORIGIN, { ...ARTICLE, author: 'The Reactome Team' })['author']).toEqual(
      reactome
    );
  });
});

describe("an object's literature", () => {
  it('is its PubMed records, or its references own links, each once', () => {
    expect(
      citationsOf([
        { pubMedIdentifier: 123 },
        { url: 'https://doi.org/10.1000/xyz' },
        { uniformResourceLocator: 'https://example.org/c' },
        { pubMedIdentifier: 123 },
        { url: 'javascript:alert(1)' },
        { pubMedIdentifier: -1 },
        6,
      ])
    ).toEqual([
      'https://pubmed.ncbi.nlm.nih.gov/123/',
      'https://doi.org/10.1000/xyz',
      'https://example.org/c',
    ]);
    expect(citationsOf(undefined)).toEqual([]);
  });
});
