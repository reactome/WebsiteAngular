/**
 * A page's structured description (specs/038 T019, contracts/head.md,
 * research R7): Bioschemas JSON-LD for the home page (`DataCatalog`) and each
 * pathway (`Dataset`), schema.org's for an article (`Article`) and for the
 * entity pages (a protein, a complex, a small molecule).
 *
 * Shared by the server, which writes it into the head it sends
 * (tools/site-head/head.ts), and the site, which keeps it current as a reader
 * moves around (page-head.ts), so the two never disagree. Kept here, with no
 * import, so Node loads it as it is; the site's words come in as arguments.
 */

/** A JSON-LD object. */
export type JsonLd = Record<string, unknown>;

/** All Reactome's data is CC0 (`about/license`). */
export const DATA_LICENSE = 'https://creativecommons.org/publicdomain/zero/1.0/';

/** The profiles each description follows (bioschemas.org/profiles, 12 Dec 2026). */
export const PROFILES = {
  DataCatalog: 'https://bioschemas.org/profiles/DataCatalog/0.3-RELEASE-2019_07_01',
  Dataset: 'https://bioschemas.org/profiles/Dataset/1.0-RELEASE',
  Protein: 'https://bioschemas.org/profiles/Protein/0.11-RELEASE',
  MolecularEntity: 'https://bioschemas.org/profiles/MolecularEntity/0.5-RELEASE',
} as const;

/** schema.org, with Dublin Core's terms for `dct:conformsTo`. */
const CONTEXT = ['https://schema.org', { dct: 'http://purl.org/dc/terms/' }];

/** The profile a description follows, as an address (not text). */
const conformsTo = (profile: string) => ({ 'dct:conformsTo': { '@id': profile } });

/** The shortest description the Dataset profile accepts. */
export const MIN_DESCRIPTION = 50;

/** Reactome, the organisation. */
function reactome(origin: string): JsonLd {
  return { '@type': 'Organization', name: 'Reactome', url: `${origin}/` };
}

/** The catalogue, as a part of it names it. */
function catalogue(origin: string): JsonLd {
  return { '@type': 'DataCatalog', '@id': `${origin}/`, name: 'Reactome' };
}

/** The home page: Reactome, as a catalogue of pathways. */
export function dataCatalogLd(origin: string, description: string): JsonLd {
  return {
    '@context': CONTEXT,
    '@type': 'DataCatalog',
    ...conformsTo(PROFILES.DataCatalog),
    '@id': `${origin}/`,
    name: 'Reactome',
    description,
    url: `${origin}/`,
    keywords: ['pathways', 'reactions', 'biological processes', 'systems biology'],
    license: DATA_LICENSE,
    provider: reactome(origin),
    dataset: { '@type': 'Dataset', name: 'Reactome pathways', url: `${origin}/PathwayBrowser` },
  };
}

/** A person as a description names them. */
interface PersonLd {
  '@type': 'Person';
  name: string;
  givenName?: string;
  familyName: string;
  '@id'?: string;
  identifier?: string;
}

/** Who curated an object: its authors, and those who reviewed, edited or revised it. */
export interface Curators {
  creators: PersonLd[];
  contributors: PersonLd[];
}

/** What the descriptions read of an object of the graph. */
export interface DescribedObject {
  stId?: string;
  displayName: string;
  schemaClass: string;
  speciesName?: string;
  /** The first summation, as plain text, whole. */
  summary?: string;
  /** Its literature's PubMed addresses, or the references' own links. */
  citations: readonly string[];
  /** Its curators, where the answer read names them (the flat query does not). */
  curators?: Curators;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/** An ORCID iD as its address, from the bare iD or the address itself. */
function orcidAddress(value: unknown): string | undefined {
  const id = text(value)?.replace(/^https?:\/\/orcid\.org\//i, '');
  return id && /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id) ? `https://orcid.org/${id}` : undefined;
}

/** A Person object of an answer as a description names them; undefined for anything else. */
function personOf(value: unknown): PersonLd | undefined {
  if (!isRecord(value) || value['schemaClass'] !== 'Person') return undefined;
  const familyName = text(value['surname']);
  if (!familyName) return undefined;
  const givenName = text(value['firstname']) ?? text(value['initial']);
  const person: PersonLd = {
    '@type': 'Person',
    name: givenName ? `${givenName} ${familyName}` : familyName,
    familyName,
  };
  if (givenName) person.givenName = givenName;
  const orcid = orcidAddress(value['orcidId']);
  if (orcid) {
    person['@id'] = orcid;
    person.identifier = orcid;
  }
  return person;
}

/** The people of an object's edits under `field`, each once. */
function editors(object: Record<string, unknown>, field: string): PersonLd[] {
  const edits = object[field];
  if (!Array.isArray(edits)) return [];
  const people: PersonLd[] = [];
  for (const edit of edits) {
    // A bare dbId, or an edit the answer wrote without its authors (the flat
    // query's): nobody to name.
    if (!isRecord(edit) || !Array.isArray(edit['author'])) continue;
    for (const author of edit['author']) {
      const person = personOf(author);
      if (person && !people.some((known) => samePerson(known, person))) people.push(person);
    }
  }
  return people;
}

const samePerson = (a: PersonLd, b: PersonLd) =>
  a['@id'] && b['@id'] ? a['@id'] === b['@id'] : a.name === b.name;

/**
 * An event's curators, from the content service's answer for it (decision of
 * 14 Dec): its authors (`authored`) as creators, and those who reviewed,
 * edited or revised it as contributors, each named once. Only people the
 * answer writes whole: an edit written as a bare dbId, or without its
 * `author`, as the flat query writes every edit, names nobody, and an object
 * with no creator named is Reactome's.
 */
export function curatorsOf(answer: unknown): Curators {
  if (!isRecord(answer)) return { creators: [], contributors: [] };
  const creators = editors(answer, 'authored');
  const contributors: PersonLd[] = [];
  for (const field of ['reviewed', 'edited', 'revised']) {
    for (const person of editors(answer, field)) {
      const known = [...creators, ...contributors].some((other) => samePerson(other, person));
      if (!known) contributors.push(person);
    }
  }
  return { creators, contributors };
}

/** The classes a pathway's page describes as a Dataset. */
const PATHWAY_CLASSES = new Set(['Pathway', 'TopLevelPathway']);

/** The entity pages' classes, with what each is called and described as. */
const ENTITY_CLASSES: Readonly<Record<string, { kind: string; type: string; profile?: string }>> = {
  EntityWithAccessionedSequence: {
    kind: 'protein',
    type: 'Protein',
    profile: PROFILES.Protein,
  },
  SimpleEntity: {
    kind: 'small molecule',
    type: 'MolecularEntity',
    profile: PROFILES.MolecularEntity,
  },
  // No profile describes a complex: schema.org's own type alone.
  Complex: { kind: 'complex', type: 'BioChemEntity' },
};

/**
 * An object's description, at least the profile's 50 characters: its summary,
 * and where that is shorter (or missing), the object's kind and species after
 * it ("A pathway in Homo sapiens, curated and peer-reviewed in Reactome.").
 */
export function describedAtLength(object: DescribedObject, kind: string): string {
  const summary = object.summary?.trim() || object.displayName.trim();
  if (summary.length >= MIN_DESCRIPTION) return summary;
  const article = /^[aeiou]/i.test(kind) ? 'An' : 'A';
  const species = object.speciesName ? ` in ${object.speciesName}` : '';
  const stop = /[.!?]$/.test(summary) ? '' : '.';
  return `${summary}${stop} ${article} ${kind}${species}, curated and peer-reviewed in Reactome.`;
}

/** A pathway's page: the pathway as a dataset in Reactome's catalogue. */
export function datasetLd(origin: string, object: DescribedObject, version?: string): JsonLd {
  const url = `${origin}/content/detail/${object.stId ?? ''}`;
  const creators = object.curators?.creators ?? [];
  const contributors = object.curators?.contributors ?? [];
  const ld: JsonLd = {
    '@context': CONTEXT,
    '@type': 'Dataset',
    ...conformsTo(PROFILES.Dataset),
    '@id': url,
    identifier: object.stId,
    name: object.displayName,
    description: describedAtLength(object, 'pathway'),
    url,
    keywords: object.speciesName ? ['pathway', object.speciesName] : ['pathway'],
    license: DATA_LICENSE,
    isAccessibleForFree: true,
  };
  if (version) ld['version'] = version;
  ld['isPartOf'] = catalogue(origin);
  ld['includedInDataCatalog'] = catalogue(origin);
  ld['creator'] = creators.length ? creators : { '@type': 'Organization', name: 'Reactome' };
  if (contributors.length) ld['contributor'] = contributors;
  ld['publisher'] = reactome(origin);
  if (object.citations.length) ld['citation'] = [...object.citations];
  return ld;
}

/** An entity's page: the entity, which Reactome's catalogue describes. */
export function entityLd(origin: string, object: DescribedObject): JsonLd | undefined {
  const entity = ENTITY_CLASSES[object.schemaClass];
  if (!entity || !object.stId) return undefined;
  const url = `${origin}/content/detail/${object.stId}`;
  const ld: JsonLd = {
    '@context': CONTEXT,
    '@type': entity.type,
    ...(entity.profile ? conformsTo(entity.profile) : {}),
    '@id': url,
    identifier: object.stId,
    name: object.displayName,
    description: describedAtLength(object, entity.kind),
    url,
  };
  if (object.speciesName) ld['taxonomicRange'] = object.speciesName;
  // Reactome only: an entity's page names no curator.
  ld['subjectOf'] = { ...catalogue(origin), provider: reactome(origin) };
  return ld;
}

/** An object's page's description: a pathway's or an entity's; none for anything else. */
export function objectLd(
  origin: string,
  object: DescribedObject,
  version?: string
): JsonLd | undefined {
  if (!object.stId) return undefined;
  if (PATHWAY_CLASSES.has(object.schemaClass)) return datasetLd(origin, object, version);
  return entityLd(origin, object);
}

/** Whether an object's page describes it with a release's version (a pathway's does). */
export const describesVersion = (schemaClass: string) => PATHWAY_CLASSES.has(schemaClass);

/** What an article's description reads of it. */
export interface DescribedArticle {
  title: string;
  description?: string | undefined;
  /** Its `date` frontmatter, as written. */
  date?: string | undefined;
  /** Its byline, as written. */
  author?: string | undefined;
  /** Its canonical address. */
  url: string;
  /** Its card's address. */
  image: string;
}

/** A byline that names Reactome rather than a person ("The Reactome team"). */
const REACTOME_BYLINE = /\breactome\b/i;

/** A news story's or research spotlight's page: the article, by its byline or Reactome. */
export function articleLd(origin: string, article: DescribedArticle): JsonLd {
  const byline = text(article.author);
  const ld: JsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    '@id': article.url,
    headline: article.title,
    url: article.url,
    mainEntityOfPage: article.url,
    image: article.image,
  };
  if (article.description) ld['description'] = article.description;
  const date = text(article.date);
  if (date) ld['datePublished'] = date;
  ld['author'] =
    byline && !REACTOME_BYLINE.test(byline)
      ? { '@type': 'Person', name: byline }
      : { '@type': 'Organization', name: 'Reactome', url: `${origin}/` };
  ld['publisher'] = reactome(origin);
  return ld;
}

/** Literature reference's address: its PubMed record, or its own link. */
function citationOf(reference: unknown): string | undefined {
  if (!isRecord(reference)) return undefined;
  const pubMed = reference['pubMedIdentifier'];
  if (typeof pubMed === 'number' && Number.isInteger(pubMed) && pubMed > 0)
    return `https://pubmed.ncbi.nlm.nih.gov/${pubMed}/`;
  const link = reference['url'] ?? reference['uniformResourceLocator'];
  return typeof link === 'string' && /^https?:\/\//.test(link) ? link : undefined;
}

/** An object's literature's addresses, each once, in its order. */
export function citationsOf(references: unknown): string[] {
  const citations: string[] = [];
  if (!Array.isArray(references)) return citations;
  for (const reference of references) {
    const citation = citationOf(reference);
    if (citation && !citations.includes(citation)) citations.push(citation);
  }
  return citations;
}
