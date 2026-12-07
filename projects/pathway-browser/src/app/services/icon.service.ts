import type * as Search from '../model/search.model';
import { computed, Injectable, signal, inject } from '@angular/core';
import { filter, map, Observable, of, switchMap, take } from 'rxjs';
import { toObservable } from '@angular/core/rxjs-interop';
import {
  CONTENT_SERVICE,
  IS_CURATOR,
  RENDER_SERVICE,
  environment,
} from '../../environments/environment';
import { GeneralService } from './general.service';
import { HttpClient } from '@angular/common/http';
import { type Classed, isExactlyCellLineagePath, isRLE, textField } from './utils';
import { SchemaClasses } from '../constants/constants';

/**
 * An icon, of the entries a search answers: its type says so. The indexer
 * never deletes an icon, but a deleted entry keeps the type it had, so the
 * mark is checked too: only then is the entry the contract's icon kind.
 */
function isIcon(entry: Search.Entry): entry is Search.Entry & Search.IconEntry {
  return entry.type === 'Icon' && !entry.deleted;
}

/**
 * Where an icon's artwork comes from, given the release the site is serving:
 * null until the release is known.
 *
 * The release bucket publishes icons at <version>/icons/svg -- the same place
 * every other released file comes from, and reachable from any origin. Until
 * the release resolved, icons used to come from a hardcoded backend host
 * instead, another deployment's, which answered for a release that was not
 * necessarily this site's; now nothing is asked for until the release is
 * known. A curator deployment takes its assets from its own host, whose
 * database is not versioned.
 *
 * Exported because two IconServices build icon URLs -- this one and the
 * website's -- and they must not disagree about where icons live.
 */
export function iconArtworkBase(version: number | undefined): string | null {
  if (environment.assetsFromHost || IS_CURATOR) return `${environment.host}/icon`;
  return version ? `${environment.s3}/${version}/icons/svg` : null;
}

/**
 * An icon's PNG. The release publishes only SVG, so the render service draws
 * the PNG from it (tools/render/icon.ts), in the release it serves; a curator
 * deployment's host serves its own, beside its SVGs, as it always has.
 */
export function iconPngUrl(stId: string): string {
  return environment.assetsFromHost || IS_CURATOR
    ? `${environment.host}/icon/${stId}.png`
    : `${RENDER_SERVICE}/render/icon/${stId}.png`;
}

@Injectable({
  providedIn: 'root',
})
export class IconService {
  private http = inject(HttpClient);
  private general = inject(GeneralService);

  private readonly iconBase = computed(() => iconArtworkBase(this.general.current()));

  /**
   * The base, once it is known; false when it cannot be, the release having
   * failed to resolve: an icon is then no icon rather than a wait without end.
   */
  private readonly iconBase$ = toObservable(
    computed(() => {
      const base = this.iconBase();
      if (base !== null) return base;
      return this.general.version.status() === 'error' ? false : null;
    })
  ).pipe(
    filter((base): base is string | false => base !== null),
    take(1)
  );

  readonly currentIcon = signal<Search.IconEntry | undefined>(undefined);

  protein = { name: 'protein', tooltip: 'Protein', route: 'protein' };
  negativeRegulation = {
    name: 'negative-regulation',
    tooltip: 'Negatively regulates Reaction',
    route: 'negative-regulation',
  };
  positiveRegulation = {
    name: 'positive-regulation',
    tooltip: 'Positively regulates Reaction',
    route: 'positive-regulation',
  };

  referenceGroup = {
    name: 'reference-group',
    tooltip: 'Reference group',
    route: 'reference-group',
  };

  geneticallyModifiedResidue = {
    name: 'genetically-modified-residue',
    tooltip: 'Genetically Modified Residue',
    route: 'genetically-modified-residue',
  };

  reactions = {
    uncertain: { name: 'uncertain', tooltip: 'Uncertain reaction', route: 'uncertain' },
    binding: { name: 'binding', tooltip: 'Association/Binding reaction', route: 'binding' },
    dissociation: { name: 'dissociation', tooltip: 'Dissociation reaction', route: 'dissociation' },
    omitted: { name: 'omitted', tooltip: 'Omitted reaction', route: 'omitted' }, //BlackBoxEvent
    transition: { name: 'transition', tooltip: 'Transition reaction', route: 'transition' },
  };

  reactomeSubjectIcons: { [key: string]: { name: string; tooltip?: string; route: string } } = {
    Pathway: { name: 'pathway', tooltip: 'Pathway', route: 'pathway' },
    TopLevelPathway: { name: 'pathway', tooltip: 'Pathway', route: 'pathway' },
    BlackBoxEvent: { name: 'omitted', tooltip: 'Black Box Event', route: 'omitted' },
    EntityWithAccessionedSequence: this.protein,
    Complex: {
      name: 'complex',
      tooltip: 'Complex',
      route: 'complex',
    },
    SimpleEntity: { name: 'small-molecule', tooltip: 'Simple Entity', route: 'small-molecule' },
    ReferenceMolecule: {
      name: 'small-molecule',
      tooltip: 'Simple Entity',
      route: 'small-molecule',
    },
    Cell: { name: 'cell', tooltip: 'Cell Type', route: 'cell' },
    DefinedSet: { name: 'defined-set', tooltip: 'Defined Set', route: 'defined-set' },
    OtherEntity: { name: 'other-entity', tooltip: 'Other Entity', route: 'other-entity' },
    Polymer: { name: 'polymer', tooltip: 'Polymer', route: 'polymer' },
    CandidateSet: { name: 'candidate-set', tooltip: 'Candidate Set', route: 'candidate-set' },
    ReferenceDNASequence: { name: 'gene', tooltip: 'DNA Sequence', route: 'gene' },
    ReferenceRNASequence: { name: 'RNA', tooltip: 'RNA Sequence', route: 'RNA' },
    ReferenceGeneProduct: this.protein,
    ReferenceTherapeutic: { name: 'drug', tooltip: 'Drug', route: 'chemical-drug' },
    ReferenceIsoform: this.protein,
    Interactor: { name: 'interactor', tooltip: 'Interactor', route: 'interactor' },
    GenomeEncodedEntity: {
      name: 'genome-encoded-entity',
      tooltip: 'Genome Encoded Entity',
      route: 'genome-encoded-entity',
    },
    ProteinDrug: { name: 'protein-drug', tooltip: 'Protein Drug', route: 'protein-drug' },
    // No artwork of its own yet: the generic drug's, as reference therapeutics use.
    RNADrug: { name: 'rna-drug', tooltip: 'RNA Drug', route: 'chemical-drug' },
    ChemicalDrug: {
      name: 'chemical-drug',
      tooltip: 'A therapeutic agent that is a chemically synthesized substance',
      route: 'chemical-drug',
    },
    Polymerisation: {
      name: 'polymerisation',
      tooltip:
        'Reactions that follow the pattern: Polymer + Unit - Polymer (there may be a catalyst involved).\n' +
        'Used to describe the mechanistic detail of a polymerisation',
      route: 'binding',
    },
    Depolymerisation: {
      name: 'depolymerisation',
      tooltip:
        'Reactions that follow the pattern: Polymer + Unit - Polymer (there may be a catalyst involved).\n' +
        'Used to describe the mechanistic detail of a depolymerisation',
      route: 'dissociation',
    },
    FailedReaction: {
      name: 'failed-reaction',
      tooltip: 'Failed Reaction',
      route: 'failed-reaction',
    },

    CellLineagePath: {
      name: 'pathway',
      tooltip:
        'A collection of related Events describing development of a cell line.There events can be CellDevelopmentSteps or CellLineagePaths',
      route: 'pathway',
    },
    CatalystActivity: {
      name: 'catalyst-activity',
      tooltip: 'Catalyst activity',
      route: 'catalyst-activity',
    },
    NegativeRegulation: this.negativeRegulation,
    NegativeGeneExpressionRegulation: this.negativeRegulation,
    PositiveRegulation: this.positiveRegulation,
    PositiveGeneExpressionRegulation: this.positiveRegulation,
    Requirement: { name: 'requirement', tooltip: 'Requirement for Reaction', route: 'requirement' },
    GroupModifiedResidue: this.referenceGroup,
    ModifiedResidue: this.referenceGroup,
    InterChainCrosslinkedResidue: this.referenceGroup,
    IntraChainCrosslinkedResidue: this.referenceGroup,
    GeneticallyModifiedResidue: this.geneticallyModifiedResidue,
    TranscriptionalModification: this.geneticallyModifiedResidue,
    ModifiedNucleotide: this.geneticallyModifiedResidue,
    FragmentModification: this.geneticallyModifiedResidue,
    FragmentDeletionModification: this.geneticallyModifiedResidue,
    FragmentInsertionModification: this.geneticallyModifiedResidue,
    FragmentReplacedModification: this.geneticallyModifiedResidue,
    ReplacedResidue: this.geneticallyModifiedResidue,
    NonsenseMutation: this.geneticallyModifiedResidue,

    //Reaction type
    Reaction: this.reactions.binding, // Default reaction
    ...this.reactions,
  };

  generalIcons = [
    { name: 'logo', route: 'logo' },

    { name: 'species', route: 'species-icon' },
    { name: 'overlay', route: 'overlay-icon' },
    { name: 'arrow-down', route: 'arrow-down' },
    { name: 'arrow-right', route: 'arrow-right' },
    { name: 'pathway-ehld', route: 'pathway-ehld' },
    { name: 'home', route: 'home' },
    { name: 'expand', route: 'expand' },
    { name: 'collapse', route: 'collapse' },
    { name: 'format-quote', route: 'format-quote' },

    { name: 'details-tab', tooltip: 'Details Tab', route: 'details-tab' },
    { name: 'molecule-tab', tooltip: 'Molecules Tab', route: 'molecule-tab' },
    { name: 'results-tab', tooltip: 'Results Tab', route: 'results-tab' },
    { name: 'expression-tab', tooltip: 'Expression Tab', route: 'expression-tab' },
    { name: 'info-tab', tooltip: 'Info Tab', route: 'info-tab' },
    { name: 'download-tab', tooltip: 'Download Tab', route: 'download-tab' },
    { name: 'double-arrow-right', tooltip: 'Double Arrow Right', route: 'double-arrow-right' },
    { name: 'reference', tooltip: 'References', route: 'reference' },
    { name: 'orcid', tooltip: 'Orcid', route: 'orcid' },
    { name: 'search', tooltip: 'Search', route: 'search' },
    { name: 'intact', tooltip: 'IntAct', route: 'intact' },
    { name: 'select', tooltip: 'Select', route: 'select' },
    { name: 'local-scope', tooltip: 'Current Pathway', route: 'local-scope' },
    { name: 'global-scope', tooltip: 'All Pathways', route: 'global-scope' },
    { name: 'newt', tooltip: 'Newt SBGN editor ', route: 'newt' },
  ];

  // Not in used for now, leave here for future use
  connectors = [
    { name: 'dashed-I', route: 'dashed-I' },
    { name: 'dashed-L', route: 'dashed-L' },
    { name: 'dashed-T', route: 'dashed-T' },
    { name: 'mini-dashed-I', route: 'mini-dashed-I' },
    { name: 'mini-dashed-L', route: 'mini-dashed-L' },
    { name: 'mini-dashed-T', route: 'mini-dashed-T' },
    { name: 'solid-I', route: 'solid-I' },
    { name: 'solid-L', route: 'solid-L' },
    { name: 'solid-T', route: 'solid-T' },
  ];

  speciesIcons = [
    { name: '9913', route: 'bos-taurus' },
    { name: '6239', route: 'caenorhabditis-elegans' },
    { name: '9615', route: 'canis-familiaris' },
    { name: '7955', route: 'danio-rerio' },
    { name: '44689', route: 'dictyostelium-discoideum' },
    { name: '7227', route: 'drosophila-melanogaster' },
    { name: '9031', route: 'gallus-gallus' },
    { name: '9606', route: 'homo-sapiens' },
    { name: '10090', route: 'mus-musculus' },
    { name: '1773', route: 'mycobacterium-tuberculosis' },
    { name: '5833', route: 'plasmodium-falciparum' },
    { name: '10116', route: 'rattus-norvegicus' },
    { name: '4932', route: 'saccharomyces-cerevisiae' },
    { name: '4896', route: 'schizosaccharomyces-pombe' },
    { name: '9823', route: 'sus-scrofa' },
    { name: '8364', route: 'xenopus-tropicalis' },
  ];

  getReactomeSubjectIcons() {
    return this.reactomeSubjectIcons;
  }

  getSpeciesIcons() {
    return this.speciesIcons;
  }

  getGeneralIcons() {
    return this.generalIcons;
  }

  getConnectors() {
    return this.connectors;
  }

  /** An icon's SVG, asked for once the release it belongs to is known. */
  loadIcon(id: string): Observable<string | null> {
    return this.iconBase$.pipe(
      switchMap((base) =>
        base === false ? of(null) : this.http.get(`${base}/${id}.svg`, { responseType: 'text' })
      )
    );
  }

  fetchIcon(identifier: string): Observable<string | null> {
    return this.http
      .get<Search.IconResult>(`${CONTENT_SERVICE}/search/query?query=${identifier}&types=Icon`)
      .pipe(
        // No result group at all is no icon, not an error.
        map((response) => {
          const [group] = response.results;
          const [entry] = group?.typeName === 'Icon' ? (group.entries ?? []) : [];
          return entry && isIcon(entry) ? entry : null;
        }),
        switchMap((entry) => {
          if (entry) {
            this.currentIcon.set(entry);
            return this.loadIcon(entry.id);
          } else {
            this.currentIcon.set(undefined);
            return of(null);
          }
        })
      );
  }

  getIconDetails(obj: Classed | string): { name: string; tooltip?: string; route?: string } {
    const defaultIcon = { name: '?', tooltip: '' + obj };

    let key: string | undefined;

    if (typeof obj === 'string') {
      key = obj;
    } else {
      // A reference entity's, or a summary's; read as text from anything else.
      const referenceType = textField(obj, 'referenceType');
      if (referenceType !== undefined) {
        key = referenceType;
      } else if (isRLE(obj) && obj.category) {
        key = obj.category;
      } else if (isExactlyCellLineagePath(obj)) {
        key = obj.schemaClass;
      } else {
        key = obj.schemaClass;
      }
    }

    if (!key || !this.reactomeSubjectIcons[key]) console.warn('Failed to retrieve icon for', obj);
    let details = (key && this.reactomeSubjectIcons[key]) || defaultIcon;
    if (typeof obj !== 'string' && isRLE(obj) && obj.schemaClass === SchemaClasses.FAILED_REACTION)
      details = {
        tooltip: 'Failed ' + details.tooltip,
        name: 'failed-reaction',
        route: 'failed-reaction',
      };
    return details;
  }
}
