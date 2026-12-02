// The content service's interactors (spec 016, T023): an entity's interactors as the
// pathway browser draws them, the enhanced interactions of the interactor tables, the
// PSICQUIC services, and an interaction with the Reactome entities its partner is.
//
// Interactors come from four places: Reactome's own (static), DisGeNET, PSICQUIC
// registries and custom uploads. Measured from the static set (388 interactors of four
// entities, #344); the others are not served where they can be measured, so a field
// only the static set always sends stays optional.

/**
 * Reactome's own (static) interactors of the accessions asked about:
 * /interactors/static/molecule/{id}/details for one, and
 * /interactors/static/molecules/details for many, one entry each.
 */
export interface Interactors {
  resource: 'static';
  entities: InteractorEntity[];
}

export interface InteractorEntity {
  acc: string;
  count: number;
  /** Left out when there are none. */
  interactors?: Interactor[] | null;
}

export interface Interactor {
  acc: string;
  accURL: string;
  /** Left out for some (5 of 388 static). */
  alias?: string;
  evidences: number;
  evidencesURL: string;
  id: number;
  score?: number;
  /** Not sent by the static set at all. */
  type?: string;
}

/**
 * One interaction of /interactors/static/molecule/enhanced/{id}/details, with more
 * about the partner. The identifier, URLs, database and display name are written as
 * the text "null" when the graph has none, as Java writes them.
 */
export interface CustomInteraction {
  dbId: number;
  identifier: string;
  score: number;
  evidenceCount: number;
  /** The partner's own page; the text "null" when the graph has none, as Java writes it. */
  url: string;
  evidenceURL: string;
  geneName?: string[];
  databaseName: string;
  entitiesCount: number;
  /**
   * The partner's species; absent when the graph has none for it: 7 of 445
   * recorded (2026-11-11), such as SV40's large T antigen (P03070) among TP53's.
   */
  speciesName?: string;
  displayName: string;
  /** An isoform's or a chain's own identifier, such as Q99IB8-PRO_0000045603. */
  variantIdentifier?: string;
}

/**
 * A PSICQUIC service as /interactors/psicquic/resources writes it: a URL the
 * registry does not give is left out (non_empty), so either may be absent.
 */
export interface PsicquicResource {
  name: string;
  soapURL?: string;
  restURL?: string;
  active: boolean;
}

/**
 * A resource's interactors of the accessions asked about, for every source but
 * Reactome's own (spec 033): a PSICQUIC service's, from
 * /interactors/psicquic/molecule(s)/…, and a custom set's, from
 * /interactors/token/{token}. Measured on the Java service (T002's recordings,
 * tools/content-node/fixtures/interactors-java).
 */
export interface ResourceInteractors {
  /**
   * A PSICQUIC service's name as the request's path gave it (`MINT`, `BioGrid`),
   * or the custom set's token.
   */
  resource: string;
  /**
   * Left out when no accession has an interactor above the score filter: Java
   * writes non-empty fields only, so an empty answer is `{"resource":"MINT"}`.
   */
  entities?: ResourceInteractorEntity[];
}

/** An accession's interactors from a resource: its count, and for details the interactors. */
interface ResourceInteractorEntity extends Omit<InteractorEntity, 'interactors'> {
  interactors?: ResourceInteractor[];
}

/**
 * One of a resource's interactors. Java leaves out a field it has no value
 * for, which a resource's client often lacks: measured over the site's
 * recordings, ChEMBL's have no URLs, IMEx's and HPIDB's some no partner URL,
 * VirHostNet's no evidence URL, and Reactome FIs' no evidences at all.
 */
interface ResourceInteractor extends Omit<Interactor, 'accURL' | 'evidences' | 'evidencesURL'> {
  accURL?: string;
  evidences?: number;
  evidencesURL?: string;
}

/**
 * The summary an upload and a custom PSICQUIC registration return. A field
 * Java leaves null is left out: a registration has no counts, and only an
 * upload of a file or from an address has a file's name.
 */
interface UploadSummary {
  token: string;
  name: string;
  interactors?: number;
  interactions?: number;
  fileName?: string;
}

/**
 * What an upload of custom interactors returns, from
 * /interactors/upload/tuple/{content,form,url}. The parsed pairs are kept on
 * the server, under the token, and not written.
 */
export interface TupleResult {
  summary: UploadSummary;
  /** What the parser wants the reader to know, when it accepted the data anyway. */
  warningMessages?: string[];
}

/**
 * What a custom PSICQUIC registration returns, from
 * /interactors/upload/psicquic/url: its summary, the token and the name
 * given. The address is kept on the server, under the token, and not
 * written.
 */
export interface CustomPsicquicResource {
  summary: Pick<UploadSummary, 'token' | 'name'>;
}

/**
 * One interaction of /interactors/static/molecule/{id}/withEntities: the partner with
 * its Reactome physical entities joined in.
 */
export interface InteractionWithEntities {
  score: number;
  accession: string;
  accessionURL: string;
  /** Never empty: the endpoint returns only the interactors that have entities. */
  physicalEntity: { dbId: number; stId: string; displayName: string; schemaClass: string }[];
  evidences: number;
  url: string;
}
