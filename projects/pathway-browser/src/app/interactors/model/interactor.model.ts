import cytoscape from 'cytoscape';

import type {
  Interactor,
  InteractorEntity,
  ResourceInteractors,
  TupleResult,
} from '../../../../../contract/interactors.ts';

export type { CustomInteraction, PsicquicResource } from '../../../../../contract/interactors.ts';

/**
 * An interactor as the pathway browser draws it: the answer's, with the diagram's
 * nodes it is drawn on. A custom upload's interactors are built here from pairs of
 * accessions, with no evidence, so the evidence the service always sends is optional.
 */
export interface DrawnInteractor extends Omit<Interactor, 'evidences' | 'evidencesURL'> {
  evidences?: number;
  evidencesURL?: string;
  existingNodes?: cytoscape.NodeCollection;
}

/** An entity's interactors as the pathway browser draws them. */
export interface DrawnInteractorEntity extends Omit<InteractorEntity, 'interactors'> {
  interactors?: DrawnInteractor[] | null;
}

/**
 * Interactors as the pathway browser draws them, from any source: Reactome's own
 * (the contract's `Interactors`), DisGeNET, a PSICQUIC registry, or a custom upload.
 */
export interface DrawnInteractors extends Omit<ResourceInteractors, 'entities'> {
  entities?: DrawnInteractorEntity[];
}

/**
 * What an upload returns: the contract's `TupleResult` (spec 033). Its
 * `warningMessages` is plural and an array, as the service returns it, so a
 * "Missing header. Using a default one." -- the reader's first line taken as
 * data, not as a header -- is shown to the reader.
 */
export type InteractorToken = TupleResult;

/** Where a custom resource is sent, and what is sent (nothing when its field is empty). */
export interface InputCategory {
  /** Where under the content service's `/interactors/upload/` it goes: `tuple/{source}` or `psicquic/url`. */
  upload: string;
  content: string | FormData | undefined;
}

export enum ResourceType {
  STATIC = 'IntAct',
  DISGENET = 'DisGeNet',
  PSICQUIC = 'PSICQUIC',
  CUSTOM = 'custom',
}

export type ResourceAndType = { name: string | null; type: ResourceType | null };
