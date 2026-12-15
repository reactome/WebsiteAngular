import { Component, computed, input, Signal } from '@angular/core';
import { DatabaseObject } from '../../../../model/graph/database-object.model';
import { getProperty } from '../../../../services/utils';
import { Anatomy } from '../../../../model/graph/external-ontology/anatomy.model';
import { ReviewStatus } from '../../../../model/graph/review-status.model';
import { DataKeys } from '../../../../constants/constants';
import type * as Relationship from '../../../../model/graph/relationship.model';
import { Disease } from '../../../../model/graph/external-ontology/disease.model';
import { CellType } from '../../../../model/graph/external-ontology/cell-type.model';
import { GO_BiologicalProcess } from '../../../../model/graph/go-term/go-biological-process.model';
import { TitleCasePipe } from '@angular/common';
import { OntologyTermComponent } from '../../../common/ontology-term/ontology-term.component';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
type HasCompartment = Relationship.HasCompartment;
type HasModifiedResidue = Relationship.HasModifiedResidue;

@Component({
  selector: 'cr-description-overview',
  templateUrl: './description-overview.component.html',
  imports: [TitleCasePipe, OntologyTermComponent, MatProgressSpinner],
  styleUrl: './description-overview.component.scss',
})
export class DescriptionOverviewComponent {
  readonly obj = input.required<DatabaseObject>();
  readonly showSpecies = input<boolean>(true);
  /**
   * Whether to list a protein's modifications here: in a row opened in a
   * list (#1401), where nothing else shows them; not on the object's own
   * page, which has a section of them.
   */
  readonly showModifications = input<boolean>(false);

  /** The residues it is modified at ("O4'-phospho-L-tyrosine at 317"), when asked to show them. */
  readonly modifications: Signal<HasModifiedResidue[]> = computed(() =>
    this.showModifications() ? (getProperty(this.obj(), DataKeys.MODIFIED_RESIDUES) ?? []) : []
  );

  /**
   * The stable identifier with its version (`R-HSA-1257604.6`), as the old
   * Pathway Browser and the pathway's own page show it; the bare one where an
   * object has no version.
   */
  readonly stableId: Signal<string | undefined> = computed(() => {
    const obj = this.obj();
    const versioned = 'stIdVersion' in obj ? obj.stIdVersion : undefined;
    return versioned || ('stId' in obj ? obj.stId : undefined);
  });

  readonly category: Signal<string | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.CATEGORY)
  );
  readonly className: Signal<string | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.CLASS_NAME)
  );
  readonly speciesName: Signal<string | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.SPECIES_NAME)
  );
  readonly compartment: Signal<HasCompartment[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.COMPARTMENT)
  );
  /** The object's names (declared as one string, read as the list it is), or its display name. */
  readonly name: Signal<string[]> = computed(() => {
    const names = getProperty(this.obj(), DataKeys.NAME);
    return Array.isArray(names) ? names : [this.obj().displayName];
  });
  readonly tissue: Signal<Anatomy | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.TISSUE)
  );
  readonly reviewStatus: Signal<ReviewStatus | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.REVIEW_STATUS)
  );
  readonly disease: Signal<Disease[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.DISEASE)
  );
  /**
   * "Computationally inferred", for an event that was -- and only for those.
   *
   * `isInferred` alone does not say it: 2,661 events in release 97 were
   * inferred by a curator from another species, many citing literature, and
   * calling them machine predictions would be false. The computational ones
   * carry the evidence type "inferred by electronic annotation" (IEA); the
   * others show where they were inferred from in their Inferred From section.
   */
  readonly inference = computed(() => {
    const obj = this.obj() as DatabaseObject & {
      isInferred?: boolean;
      evidenceType?: { displayName?: string; name?: string[] };
    };
    const evidence = obj['evidenceType'];
    const electronic =
      evidence?.displayName === 'inferred by electronic annotation' ||
      !!evidence?.name?.includes('IEA');
    return obj['isInferred'] === true && electronic
      ? 'Computationally inferred (inferred by electronic annotation)'
      : undefined;
  });

  /** Events carry one; the old browser showed it, and this panel had dropped it. */
  readonly goBiologicalProcess: Signal<GO_BiologicalProcess | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.GO_BIOLOGICAL_PROCESS)
  );
  readonly cellType: Signal<CellType[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.CELL_TYPE)
  );
  readonly organ: Signal<Anatomy | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.ORGAN)
  );
  readonly tissueLayer: Signal<Anatomy | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.TISSUE_LAYER)
  );

  // Keys are ReviewStatus displayName values exactly as the graph database
  // spells them -- note "one star" is singular there, which this map used to get
  // wrong, so a one-star pathway looked up undefined and threw on .percentage.
  private readonly reviewStar: Record<string, { percentage: number; score: number }> = {
    'five stars': { percentage: 100, score: 5 },
    'four stars': { percentage: 80, score: 4 },
    'three stars': { percentage: 60, score: 3 },
    'two stars': { percentage: 40, score: 2 },
    'one star': { percentage: 20, score: 1 },
  };

  /**
   * The star rating for the current review status, or undefined if it is one
   * this map does not know. Curators can add ReviewStatus values without this
   * code changing, so an unknown one has to render nothing rather than break
   * the whole overview.
   */
  readonly reviewScore = computed(() => {
    const status = this.reviewStatus()?.displayName;
    return status ? this.reviewStar[status] : undefined;
  });
}
