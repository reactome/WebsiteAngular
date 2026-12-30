// The analysis service's answers (spec 016, T027; every JSON answer of its 39
// operations, spec 040 T026): an analysis's result, its pathways, the
// identifiers it found in one and those it found nowhere, the mappings, the
// stored result and the errors. The AnalysisService (Java today; spec 040's
// Node service writes through these) writes them; the pathway browser and
// pdf-export read them, and tools/analysis-types compiles every recorded
// answer as the type `AnalysisRoutes` gives it. Measured from the end-to-end
// recordings and tools/analysis-types/recorded.

/** A resource an identifier can be mapped from, and a result summarised by. */
export type AnalysisResource =
  | 'TOTAL'
  | 'UNIPROT'
  | 'ENSEMBL'
  | 'CHEBI'
  | 'IUPHAR'
  | 'MIRBASE'
  | 'NCBI_PROTEIN'
  | 'EMBL'
  | 'COMPOUND'
  | 'PUBCHEM_COMPOUND';

/**
 * Every analysis type the service can return: its own enum,
 * `AnalysisSummary.type` in its description. The pathway browser keeps the
 * list as data too (`ANALYSIS_TYPES`), checked against this union, so a test
 * can walk it.
 */
export type AnalysisType =
  | 'OVERREPRESENTATION'
  | 'EXPRESSION'
  | 'GSA_REGULATION'
  | 'GSA_STATISTICS'
  | 'GSVA'
  | 'SPECIES_COMPARISON';

/**
 * What an analysis found of a pathway's entities, in one resource.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisEntityStatistics {
  resource: AnalysisResource;
  total: number;
  found: number;
  ratio: number;
  pValue: number;
  fdr: number;
  exp: number[];
  curatedFound?: number;
  curatedTotal?: number;
  interactorsFound?: number;
  interactorsTotal?: number;
}

/**
 * What an analysis found of a pathway's reactions, in one resource.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisReactionStatistics {
  resource: AnalysisResource;
  total: number;
  found: number;
  ratio: number;
}

/** A pathway of a result: what the analysis found in it, by entities and by reactions. */
export interface AnalysisPathway {
  dbId: number;
  stId: string;
  name: string;
  /**
   * Lower Level Pathway
   */
  llp: boolean;
  inDisease: boolean;
  entities: AnalysisEntityStatistics;
  reactions: AnalysisReactionStatistics;
  species: {
    dbId: number;
    taxId: string;
    name: string;
  };
}

/**
 * How many pathways of a resource a result has, and how many its filters keep.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisResourceSummary {
  resource: AnalysisResource;
  pathways: number;
  filtered: number;
}

/**
 * What an analysis was: its token and how it ran. An import's whole answer
 * (`/import/`), and the head of a result.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisSummary {
  token: string;
  type: AnalysisType | string;
  /** Absent from a species comparison, which has no sample. */
  sampleName?: string;
  text: boolean;
  projection: boolean;
  interactors: boolean;
  includeDisease: boolean;

  species?: number;
  fileName?: string;
  gsaMethod?: string;
  gsaToken?: string;
}

/** An analysis's result: its summary, and a page of its pathways. */
export interface AnalysisResult {
  /** An overrepresentation analysis has no values: no min or max, no columns. */
  expression: {
    columnNames: string[];
    min?: number;
    max?: number;
  };
  identifiersNotFound: number;
  pathwaysFound: number;
  warnings?: string[];
  pathways: AnalysisPathway[];

  resourceSummary: AnalysisResourceSummary[];

  speciesSummary: {
    dbId: number;
    taxId: string;
    name: string;
    pathways: number;
    filtered: number;
  }[];

  summary: AnalysisSummary;
}

/**
 * A pathway of a result filtered by species: its statistics without its names.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisPathwayBase {
  stId: string;
  dbId: number;
  entities: AnalysisEntityStatistics;
  disease: boolean;
}

/**
 * A result's pathways in one species (`/token/{token}/filter/species/{species}`).
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisSpeciesFilteredResult {
  type: AnalysisType | string;
  expressionSummary: AnalysisResult['expression'];
  pathways: AnalysisPathwayBase[];
}

/**
 * How many pathways have a size in one bin (`/token/{token}/pathways/binned`).
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisBin {
  key: number;
  value: number;
}

/**
 * Identifiers of one resource.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface MappedIdentifiers {
  ids: string[];
  resource: AnalysisResource;
}

/** What an analysis found in one pathway: its entities, and its interactors (none where it ran without them). */
export interface FoundEntities {
  pathway: string;
  foundEntities: number;
  foundInteractors: number;

  expNames: string[];
  resources: AnalysisResource[];
  entities: FoundEntity[];
  interactors: FoundInteractor[];
}

/**
 * An identifier found, and what it maps to.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface FoundEntity {
  id: string;
  mapsTo: MappedIdentifiers[];
  exp: number[];
}

/**
 * An identifier found as an interactor: what it interacts with, and the entities it stands for.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface FoundInteractor {
  id: string;
  interactsWith: MappedIdentifiers;
  mapsTo: string[];
  exp: number[];
}

/**
 * The identifiers found in a pathway's entities (`/token/{token}/found/entities/{pathway}`).
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisFoundIdentifiers {
  identifiers: FoundEntity[];
  resources: AnalysisResource[];
  expNames: string[];
  found: number;
  totalEntitiesCount: number;
  /** Each resource's count, by its name. */
  resourceToMappedEntitiesCount: Partial<Record<AnalysisResource, number>>;
}

/**
 * The identifiers found as a pathway's interactors (`/token/{token}/found/interactors/{pathway}`).
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisFoundInteractors {
  identifiers: FoundInteractor[];
  resources: AnalysisResource[];
  expNames: string[];
  found: number;
}

/**
 * A submitted identifier and what it maps to (`/mapping/`), as the analysis
 * service's mapping family writes it (spec 040 T031).
 */
export interface AnalysisMappedEntity {
  identifier: string;
  mapsTo: AnalysisMappedIdentifier[];
}

/**
 * An identifier of one resource; with interactors, those it interacts with.
 * The resource is not only an {@link AnalysisResource}: an entity's is its
 * main resource, `NCBI_NUCLEOTIDE` among them, and an interactor's the
 * resource of the key it was found by, `INTACT` among them (measured on
 * release 99's data, spec 040 T031).
 */
export interface AnalysisMappedIdentifier {
  resource: string;
  identifier: string;
  interactsWith?: { resource: string; identifier: string }[];
}

/**
 * An analysis's whole result, as `/download/{token}/result.json` gives it and
 * `/import/` takes it back: every pathway, with what was found in it.
 */
export interface AnalysisStoredResult {
  summary: AnalysisStoredSummary;
  expressionSummary: AnalysisResult['expression'];
  pathways: AnalysisStoredPathway[];
  notFound: AnalysisStoredNotFound[];
  warnings: string[];
}

/**
 * A stored result's head: no `text`, but the release and the server it ran on.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisStoredSummary {
  token: string;
  version: number;
  projection: boolean;
  interactors: boolean;
  type: AnalysisType | string;
  sampleName: string;
  /**
   * The server the analysis ran on. The recordings hold the public site's
   * address in its place (tools/analysis-types/record.ts).
   */
  server: string;
  includeDisease: boolean;
  /** Java's description has them, for a GSA result; no stored GSA result is recorded. */
  gsaMethod?: string;
  gsaToken?: string;
}

/**
 * A pathway of a stored result.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisStoredPathway {
  stId: string;
  dbId: number;
  name: string;
  species: { speciesID: number; taxID: string; name: string };
  llp: boolean;
  inDisease: boolean;
  data: {
    entities: AnalysisStoredEntity[];
    interactors: AnalysisStoredInteractor[];
    reactions: { resources: AnalysisResource[]; dbId: number; stId: string }[];
    statistics: AnalysisStoredStatistics[];
  };
}

/**
 * A submitted identifier found in a stored pathway, with its values and what it maps to.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisStoredEntity {
  id: string;
  exp: number[];
  mapsTo: { resource: AnalysisResource; id: string }[];
}

/**
 * A submitted identifier a stored result found nowhere, with its values.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisStoredNotFound {
  id: string;
  exp: number[];
}

/**
 * An identifier of a stored result found as an interactor.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisStoredInteractor {
  id: string;
  exp: number[];
  mapsTo: { id: string; interactsWith: { resource: AnalysisResource; id: string }[] }[];
}

/**
 * A stored pathway's statistics in one resource.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisStoredStatistics {
  resource: AnalysisResource;
  entitiesCount: number;
  entitiesFound: number;
  entitiesRatio: number;
  entitiesPValue: number;
  entitiesFDR: number;
  interactorsCount: number;
  interactorsFound: number;
  interactorsRatio: number;
  entitiesAndInteractorsCount: number;
  entitiesAndInteractorsFound: number;
  reactionsCount: number;
  reactionsFound: number;
  reactionsRatio: number;
  exp: number[];
}

/**
 * Java's error answer: its status, the status's name, and what went wrong.
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisError {
  code: number;
  reason: string;
  messages: string[];
}

/**
 * Spring's own error answer, where Java's handlers never see the request (a
 * body it requires left out).
 *
 * @public Kept for the service's writers to come (spec 040, T033 on).
 */
export interface AnalysisSpringError {
  timestamp: string;
  status: number;
  error: string;
  path: string;
}

/** An identifier the analysis found nowhere, with its values. */
export interface NotFoundIdentifier {
  id: string;
  exp: number[];
}

/**
 * How many of an analysis's submitted identifiers it found, and how many it
 * found nowhere: the analysis gateway's answer at
 * `/AnalysisService/token/{token}/counts/{resource}` (spec 034), counted from
 * the service's own files on the server, so a phone never downloads them. Not
 * Java's: the AnalysisService has no such operation.
 */
export interface AnalysisIdentifierCounts {
  /**
   * Distinct submitted identifiers found in the resource asked for: through
   * an interactor too, where the analysis ran with interactors.
   */
  found: number;
  /**
   * Submitted identifiers found in no resource: the result's
   * `identifiersNotFound`, the same whatever resource is asked for. With
   * TOTAL, `found + notFound` is every distinct identifier submitted.
   */
  notFound: number;
}

/**
 * Every JSON operation of the AnalysisService, by "METHOD /path" as its
 * description writes it (specs/040 contracts/operations.md), to the answer it
 * writes with a 200. An error is `AnalysisError`, or `AnalysisSpringError`.
 * Not here, as they answer no JSON: `/database/name` and `/database/version`
 * (text), the downloads' `.csv` and `result.json.gz`, and the report's PDF
 * (its 202 while made is `AnalysisReportAccepted`, analysis-report.ts).
 */
export interface AnalysisRoutes {
  'GET /AnalysisService/identifier/{id}': AnalysisResult;
  'GET /AnalysisService/identifier/{id}/projection': AnalysisResult;
  'POST /AnalysisService/identifiers/': AnalysisResult;
  'POST /AnalysisService/identifiers/projection': AnalysisResult;
  'POST /AnalysisService/identifiers/form': AnalysisResult;
  'POST /AnalysisService/identifiers/form/projection': AnalysisResult;
  'POST /AnalysisService/identifiers/url': AnalysisResult;
  'POST /AnalysisService/identifiers/url/projection': AnalysisResult;
  'POST /AnalysisService/mapping/': AnalysisMappedEntity[];
  'POST /AnalysisService/mapping/projection': AnalysisMappedEntity[];
  'POST /AnalysisService/mapping/form': AnalysisMappedEntity[];
  'POST /AnalysisService/mapping/form/projection': AnalysisMappedEntity[];
  'POST /AnalysisService/mapping/url': AnalysisMappedEntity[];
  'POST /AnalysisService/mapping/url/projection': AnalysisMappedEntity[];
  'POST /AnalysisService/import/': AnalysisSummary;
  'POST /AnalysisService/import/form': AnalysisSummary;
  'POST /AnalysisService/import/url': AnalysisSummary;
  'GET /AnalysisService/species/homoSapiens/{species}': AnalysisResult;
  'GET /AnalysisService/token/{token}': AnalysisResult;
  'GET /AnalysisService/token/{token}/filter/species/{species}': AnalysisSpeciesFilteredResult;
  'POST /AnalysisService/token/{token}/filter/pathways': AnalysisPathway[];
  'GET /AnalysisService/token/{token}/resources': AnalysisResourceSummary[];
  'GET /AnalysisService/token/{token}/notFound': NotFoundIdentifier[];
  /** The page of the result, at the page size asked for, that the pathway is on. */
  'GET /AnalysisService/token/{token}/page/{pathway}': number;
  'GET /AnalysisService/token/{token}/pathways/binned': AnalysisBin[];
  'POST /AnalysisService/token/{token}/found/all': FoundEntities[];
  'GET /AnalysisService/token/{token}/found/all/{pathway}': FoundEntities;
  'GET /AnalysisService/token/{token}/found/entities/{pathway}': AnalysisFoundIdentifiers;
  'GET /AnalysisService/token/{token}/found/interactors/{pathway}': AnalysisFoundInteractors;
  /** The dbIds of the reactions found. */
  'GET /AnalysisService/token/{token}/reactions/{pathway}': number[];
  'POST /AnalysisService/token/{token}/reactions/pathways': number[];
  'GET /AnalysisService/download/{token}/result.json': AnalysisStoredResult;
  /** The analysis gateway's, not Java's (spec 034): counted from the service's files. */
  'GET /AnalysisService/token/{token}/counts/{resource}': AnalysisIdentifierCounts;
}
