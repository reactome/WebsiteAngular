import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  linkedSignal,
  OnDestroy,
  signal,
  Signal,
  TemplateRef,
  untracked,
  viewChild,
} from '@angular/core';
import type * as Analysis from '../../../model/analysis.model';
import { IconService } from '../../../services/icon.service';
import {
  fieldByName,
  getProperty,
  groupAndSortBy,
  isDefined,
  isDefinedAndNotEmpty,
  isEvent,
  isPhysicalEntity,
  isReferenceSequence,
  isReferenceSummary,
  isRLE,
  observeSections,
  firstName,
} from '../../../services/utils';
import { DatabaseObject } from '../../../model/graph/database-object.model';
import { ReferenceEntity } from '../../../model/graph/reference-entity/reference-entity.model';
import { rxResource } from '@angular/core/rxjs-interop';
import { InstanceEdit } from '../../../model/graph/instance-edit.model';
import { Publication } from '../../../model/graph/publication/publication.model';
import { SelectableObject } from '../../../services/event.service';
import { forkJoin, of, catchError } from 'rxjs';
import { PhysicalEntity } from '../../../model/graph/physical-entity/physical-entity.model';
import { InteractorService } from '../../../interactors/services/interactor.service';
import { EntityService } from '../../../services/entity.service';
import { DataKeys, Labels } from '../../../constants/constants';
import { CatalystActivity } from '../../../model/graph/catalyst-activity.model';
import { CatalystActivityReference } from '../../../model/graph/control-reference/catalyst-activity-reference.model';
import { Regulation } from '../../../model/graph/Regulation/regulation.model';
import { RegulationReference } from '../../../model/graph/control-reference/regulation-reference.model';
import type * as Relationship from '../../../model/graph/relationship.model';
import { DatabaseIdentifier } from '../../../model/graph/database-identifier.model';
import { EntityWithAccessionedSequence } from '../../../model/graph/physical-entity/entity-with-accessioned-sequence.model';
import { MarkerReference } from '../../../model/graph/control-reference/marker-reference.model';
import { camelCase } from 'lodash';
import { UrlStateService } from '../../../services/url-state.service';
import {
  CONTENT_DETAIL,
  CONTENT_DETAIL_PATH,
  PERSON_BASE,
  environment,
} from '../../../../environments/environment';
import { SpeciesService } from '../../../services/species.service';
import { personPage } from './person-page';
import { Summation } from '../../../model/graph/summation.model';
import { FigureService } from './figure/figure.service';
import { PhoneService } from '../../../shared/phone/phone';
type HasModifiedResidue = Relationship.HasModifiedResidue;

/** What the controller tree takes: graph objects or relationship entries, one or a list. */
type TreeNode = DatabaseObject | Relationship.Has<DatabaseObject>;
type TreeData = TreeNode | TreeNode[];

/** A graph object (it has a dbId) or a relationship entry (it has an element). */
const isTreeNode = (value: unknown): value is TreeNode =>
  typeof value === 'object' && value !== null && ('dbId' in value || 'element' in value);
import { KeyValuePipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SortByTextPipe } from '../../../pipes/sort-by-text.pipe';
import { IncludeRefPipe } from '../../../pipes/include-ref.pipe';
import { AuthorshipDateFormatPipe } from '../../../pipes/authorship-date-format.pipe';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { FormsModule } from '@angular/forms';
import { MatAnchor } from '@angular/material/button';
import { DescriptionOverviewComponent } from './description-overview/description-overview.component';
import { RefsTreeComponent } from '../../common/refs-tree/refs-tree.component';
import { PublicationComponent } from '../../common/publication/publication.component';
import { CrossReferencesComponent } from '../../common/cross-references/cross-references.component';
import { ExternalReferenceComponent } from '../../common/external-reference/external-reference.component';
import { ControllerTreeComponent } from '../../common/controller-tree/controller-tree.component';
import { MolecularProcessComponent } from '../../common/molecular-process/molecular-process.component';
import { CellMarkerComponent } from '../../common/cell-marker/cell-marker.component';
import { IconComponent } from './icon/icon.component';
import { RheaComponent } from '../../common/rhea/rhea.component';
import { crossReferenceSections } from './cross-references';
import { InteractorsTableComponent } from '../../common/interactors-table/interactors-table.component';
import { LocationsTreeComponent } from '../../../../../../website-angular/src/app/content/detail/locations-tree/locations-tree.component';
import { LocationsService } from '../../../../../../website-angular/src/app/content/detail/locations-tree/locations.service';
import { FilterChipsComponent } from '../../common/phone-list/filter-chips.component';
import { ShowMoreComponent } from '../../common/phone-list/show-more.component';
import {
  type Chip,
  FIRST_IN_GROUP,
  FIRST_ROWS,
  groupByTopLevel,
  type PathwayGroup,
} from '../../common/phone-list/phone-list';
import { ReactionDiagramComponent } from '../../common/reaction-diagram/reaction-diagram.component';
import { Pathway } from '../../../model/graph/event/pathway.model';
import { FirstScreenComponent, type Tile } from './first-screen/first-screen.component';
import { summaryOf } from './summary';
import type { Event as ReactomeEvent } from '../../../model/graph/event/event.model';

@Component({
  selector: 'cr-description-tab',
  templateUrl: './description-tab.component.html',
  styleUrls: ['../../common/phone-list/cards.scss', './description-tab.component.scss'],
  standalone: true,
  imports: [
    NgTemplateOutlet,
    KeyValuePipe,
    RouterLink,
    SortByTextPipe,
    IncludeRefPipe,
    AuthorshipDateFormatPipe,
    MatDivider,
    MatIcon,
    MatTooltip,
    MatSlideToggle,
    FormsModule,
    MatAnchor,
    DescriptionOverviewComponent,
    RefsTreeComponent,
    PublicationComponent,
    CrossReferencesComponent,
    ExternalReferenceComponent,
    ControllerTreeComponent,
    MolecularProcessComponent,
    CellMarkerComponent,
    IconComponent,
    RheaComponent,
    InteractorsTableComponent,
    LocationsTreeComponent,
    ReactionDiagramComponent,
    FirstScreenComponent,
    FilterChipsComponent,
    ShowMoreComponent,
  ],
})
export class DescriptionTabComponent implements OnDestroy {
  private iconService: IconService = inject(IconService);
  private entity: EntityService = inject(EntityService);
  public figure: FigureService = inject(FigureService);
  private interactorService: InteractorService = inject(InteractorService);
  public state: UrlStateService = inject(UrlStateService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private species: SpeciesService = inject(SpeciesService);
  private locations = inject(LocationsService);
  /**
   * At phone width the panel opens with its first screen (spec 034, FR-014,
   * FR-015), and every section, the overview too, is a closed header that
   * opens on a tap (FR-016).
   */
  readonly isPhone = inject(PhoneService).isPhone;
  icon = rxResource({
    params: () => this.referenceEntity()?.identifier,
    stream: (param) => (param.params ? this.iconService.fetchIcon(param.params) : of(null)),
  });

  readonly figures = computed(() =>
    (this.obj().figure || []).filter((f) => !f.url.includes('ehld'))
  );
  readonly hasIllustration = computed(() => this.figures().length > 0 || this.icon.hasValue());
  currentIcon = this.iconService.currentIcon;

  _otherForms = rxResource({
    params: () =>
      isPhysicalEntity(this.obj()) &&
      !isReferenceSummary(this.obj()) &&
      this.referenceEntity() &&
      this.obj().stId,
    stream: (param) => (param.params ? this.entity.getOtherForms(param.params) : of(null)),
  });

  /**
   * Pathways this entity participates in, beyond the one on screen. Only
   * meaningful for a physical entity -- for an event the hierarchy already
   * answers it.
   */
  _otherPathways = rxResource({
    params: () => {
      const obj = this.obj();
      if (!isPhysicalEntity(obj) || isReferenceSummary(obj) || !obj.stId) return undefined;
      return { stId: obj.stId, taxId: this.species.currentSpecies().taxId };
    },
    // Not called without params: the resource stays idle.
    stream: ({ params }) => this.entity.getParticipatingPathways(params.stId, params.taxId),
  });

  /**
   * A disease event's functional statuses, each read for its entity and its
   * status terms, which the event's own answer names only (#1397).
   */
  private readonly _functionalStatuses = rxResource({
    params: () => {
      const statuses = getProperty(this.obj(), DataKeys.ENTITY_FUNCTIONAL_STATUS);
      return statuses?.length ? statuses.map((status) => status.dbId) : undefined;
    },
    // Each on its own: one that cannot be read leaves the others shown. A
    // reaction has two at most (release 98).
    stream: ({ params }) =>
      forkJoin(
        params.map((dbId) => this.entity.getFunctionalStatus(dbId).pipe(catchError(() => of(null))))
      ),
  });

  readonly functionalStatuses = computed(() =>
    this._functionalStatuses.hasValue() ? this._functionalStatuses.value().filter(isDefined) : []
  );

  /** Everything except the pathway already open, which is not "other". */
  /**
   * Open one of the participating pathways.
   *
   * Through navigateTo rather than a routerLink: an absolute ['/', stId] is
   * resolved against the host and drops the /PathwayBrowser prefix, which is
   * what broke the comparison menu.
   */
  openPathway(stId: string) {
    void this.state.navigateTo(stId, {
      queryParams: { select: null },
      queryParamsHandling: 'merge',
    });
  }

  readonly otherPathways = computed<Pathway[]>(() => {
    const current = this.state.pathwayId();
    // value() throws while the resource is in error.
    const pathways = this._otherPathways.hasValue() ? this._otherPathways.value() : [];
    return pathways.filter((pathway) => pathway.stId !== current);
  });

  /** The list could not be loaded: not the same as an entity in no other pathway. */
  readonly otherPathwaysFailed = computed(() => this._otherPathways.status() === 'error');

  /**
   * The trees the Locations section draws, for grouping "Other Pathways" by
   * top-level pathway on a phone (spec 034, FR-016): asked for when that
   * section is first opened, through the cache the locations tree reads, so
   * one request for both. The desktop asks for it with the page; a phone,
   * whose sections are made when opened, asks when Locations or Other
   * Pathways is first opened: an operation the page already uses (FR-018).
   */
  private readonly pathwayTrees = rxResource({
    params: () =>
      this.isPhone() && this.isMade('otherPathways') && this.otherPathways().length > 0
        ? this.obj().stId
        : undefined,
    stream: ({ params }) => this.locations.trees(params),
  });

  /**
   * "Other Pathways" on a phone: grouped by top-level pathway, each group a
   * card list. One group with no root while the trees are loading, or if
   * they failed.
   */
  readonly otherPathwayGroups = computed<PathwayGroup<Pathway>[]>(() =>
    groupByTopLevel(
      this.otherPathways(),
      this.pathwayTrees.hasValue() ? this.pathwayTrees.value() : []
    )
  );

  /**
   * How many cards each group shows, by its root's id ('' for none): the first
   * few until more are asked for. Kept for the object, not reset as the groups
   * are made again (the trees arriving after a tap on the ungrouped list).
   */
  readonly pathwaysShown = linkedSignal<SelectableObject, ReadonlyMap<string, number>>({
    // A function: the input is declared further down.
    source: () => this.obj(),
    computation: () => new Map<string, number>(),
  });

  shownInGroup(group: PathwayGroup<Pathway>): number {
    return this.pathwaysShown().get(group.root?.stId ?? '') ?? FIRST_IN_GROUP;
  }

  showInGroup(group: PathwayGroup<Pathway>, shown: number): void {
    this.pathwaysShown.update((all) => new Map(all).set(group.root?.stId ?? '', shown));
  }

  _interactors = rxResource({
    params: () => isPhysicalEntity(this.obj()) && this.referenceEntity()?.identifier,
    stream: (param) =>
      param.params ? this.interactorService.getCustomInteractorsByAcc(param.params) : of(null),
  });

  readonly obj = input.required<SelectableObject>();
  readonly analysisResult = input<Analysis.Result>();
  readonly showLocations = input(false);
  /** Open a short Locations tree for the reader: content pages do, the browser's details do not. */
  readonly openLocations = input(false);
  readonly showReactionDiagram = input(true);
  /**
   * The name's heading level, where it heads the page: a content page's object
   * page had no heading at all, so a screen reader's list of headings was empty
   * (axe's page-has-heading-one; spec 038, T012). A role rather than an <h1>, so
   * the name looks as it did. None in the browser's details panel.
   */
  readonly titleLevel = input<number | null>(null);

  static referenceTypeToNameSuffix = new Map<string, string>([
    ['ReferenceMolecule', ''],
    ['ReferenceGeneProduct', ''],
    ['ReferenceDNASequence', ' Gene'],
    ['ReferenceRNASequence', ' mRNA'],
    ['ReferenceTherapeutic', ' Drug'],
  ]);

  readonly isReferenceSummary = computed(() => isReferenceSummary(this.obj()));

  readonly name = computed(() => {
    const obj = this.obj();

    // An empty list of names, or a reference type with no suffix below, used to
    // put the word "undefined" into the name.
    let name = firstName(obj) ?? obj.displayName;

    if (isReferenceSummary(obj)) {
      const suffix = DescriptionTabComponent.referenceTypeToNameSuffix.get(
        obj.referenceEntity.schemaClass
      );
      if (
        isReferenceSequence(obj.referenceEntity) &&
        isDefinedAndNotEmpty(obj.referenceEntity.geneName)
      )
        name = obj.referenceEntity.geneName[0] ?? name;
      return obj.referenceEntity.schemaClass === 'ReferenceIsoform'
        ? `${name} Isoform ${obj.variantIdentifier} `
        : name + (suffix ?? '');
    }

    return name;
  });

  readonly symbol = computed(() => this.getSymbol(this.obj()));
  readonly literatureRefs: Signal<Publication[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.LITERATURE_REFERENCE)
  );
  readonly groupedReferences = computed(() =>
    groupAndSortBy(
      this.literatureRefs() ?? [],
      // A web page has no year: its key is undefined, and compares as NaN, as it always did.
      (ref) => ('year' in ref ? ref.year : undefined),
      (key1, key2) => (key2 ?? NaN) - (key1 ?? NaN)
    )
  );

  readonly summations: Signal<Summation[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.SUMMATION)
  );
  readonly allRefs = computed(() => {
    const literatureRefs = this.literatureRefs();
    const summation = getProperty(this.obj(), DataKeys.SUMMATION);
    return [
      ...(literatureRefs || []),
      ...(summation ?? []).flatMap((s) => s.literatureReference).filter(isDefined),
    ];
  });

  /** A sequence entity's start or end coordinate; none for an entity of another class. */
  coordinate(entity: PhysicalEntity, key: 'startCoordinate' | 'endCoordinate') {
    return getProperty(entity, key);
  }

  /** The selected object's field of that name, whichever kind of object it is; undefined if it has none. */
  fieldOf(key: string): unknown {
    return fieldByName(this.obj(), key);
  }

  /**
   * The selected object's field of that name, as the controller tree takes it:
   * graph objects or relationship entries, one or a list; undefined for
   * anything else, which no configured key holds.
   */
  treeData(key: string): TreeData | undefined {
    const value = fieldByName(this.obj(), key);
    if (Array.isArray(value)) return value.every(isTreeNode) ? value : undefined;
    return isTreeNode(value) ? value : undefined;
  }

  readonly referenceEntity: Signal<ReferenceEntity | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.REFERENCE_ENTITY)
  );

  readonly authorship: Signal<{ label: string; data: InstanceEdit[] }[]> = computed(() => {
    const arrayWrap = <E>(a: E[] | E) => (Array.isArray(a) ? a : [a]);

    const obj = this.obj();
    // Ensure it's an array, either returning the existing array or wrapping it in one, it complains without this line.
    const authored = arrayWrap(getProperty(obj, DataKeys.AUTHORED) || []);
    const reviewed = getProperty(obj, DataKeys.REVIEWED) || [];
    const edited = getProperty(obj, DataKeys.EDITED) || [];
    const revised = getProperty(obj, DataKeys.REVISED) || [];
    const created = arrayWrap(getProperty(obj, DataKeys.CREATED) || []);

    return [
      ...(authored.length > 0 ? [{ label: Labels.AUTHOR, data: authored }] : []),
      ...(reviewed.length > 0 ? [{ label: Labels.REVIEWER, data: reviewed }] : []),
      ...(edited.length > 0 ? [{ label: Labels.EDITOR, data: edited }] : []),
      ...(revised.length > 0 ? [{ label: Labels.REVISER, data: revised }] : []),
      ...(created.length > 0 ? [{ label: 'Created', data: created }] : []),
    ];
  });

  readonly inferences = computed(() => {
    const inferences: PhysicalEntity[] | undefined = getProperty(this.obj(), DataKeys.INFERRED_TO);
    if (!inferences) return new Map<string, PhysicalEntity[]>();
    return this.getGroupedInferences(inferences);
  });

  /**
   * The events Reactome predicted from this one in other species, by species.
   *
   * Events carry them as `orthologousEvent`. The Inferences section above keys
   * on `inferredTo`, which only physical entities have, so no event ever showed
   * its predictions -- the old browser listed them as "computationally
   * predicted events".
   */
  readonly orthologousEvents = computed(() => {
    const events: ReactomeEvent[] | undefined = getProperty(this.obj(), DataKeys.ORTHOLOGOUS_EVENT);
    if (!events?.length) return new Map<string, ReactomeEvent[]>();
    return this.entity.getGroupedData(events, (event) => event.speciesName ?? '');
  });

  readonly otherForms = computed(() => {
    const value = this._otherForms.value();
    if (!value) return new Map<string, PhysicalEntity[]>();
    return this.getGroupedOtherForms(value);
  });

  readonly selectedOtherFormsCategory = signal<OtherFormsCategory>('all');
  readonly selectedOtherFormsCompartment = signal<string>('all');
  readonly selectedOtherFormsDisease = signal<OtherFormsDisease>('all');

  // Flat list of all other forms (compartment + entity pairs) used as the
  // source for both the row list and facet count computations.
  private readonly otherFormsRows = computed<OtherFormsRow[]>(() => {
    const rows: OtherFormsRow[] = [];
    for (const [compartment, entities] of this.otherForms()) {
      for (const entity of entities) rows.push({ entity, compartment });
    }
    return rows;
  });

  // Facet counts cross-reflect the OTHER selected facets so that picking
  // "cytosol" updates the modification chip counts to the cytosol subset
  // (and so on). Each chip computes its own count by excluding only the
  // facet it lives on -- otherwise toggling a chip would zero its own count.

  readonly otherFormsCategories = computed<OtherFormsFacet<OtherFormsCategory>[]>(() => {
    const crossRows = this.rowsFiltered({ excludeCategory: true });
    const crossCounts = new Map<OtherFormsCategory, number>();
    for (const r of crossRows) {
      const cat = categorizeOtherForm(r.entity);
      crossCounts.set(cat, (crossCounts.get(cat) || 0) + 1);
    }
    // Show every category that exists in the full dataset, even when the
    // cross-filtered count for it has dropped to 0. Otherwise the chip row
    // would collapse and users would lose orientation.
    const allKeys = new Set<OtherFormsCategory>();
    for (const r of this.otherFormsRows()) allKeys.add(categorizeOtherForm(r.entity));
    const cats: OtherFormsFacet<OtherFormsCategory>[] = [
      { key: 'all', label: 'All', count: crossRows.length },
    ];
    for (const [key, label] of OTHER_FORMS_CATEGORY_ORDER) {
      if (!allKeys.has(key)) continue;
      cats.push({ key, label, count: crossCounts.get(key) || 0 });
    }
    return cats;
  });

  readonly otherFormsCompartmentFacets = computed<OtherFormsFacet<string>[]>(() => {
    const crossRows = this.rowsFiltered({ excludeCompartment: true });
    const crossCounts = new Map<string, number>();
    for (const r of crossRows)
      crossCounts.set(r.compartment, (crossCounts.get(r.compartment) || 0) + 1);
    // Preserve every compartment present in the full dataset, sorted by its
    // unfiltered size (so the row order stays stable across selections).
    const stableOrder = new Map<string, number>();
    for (const r of this.otherFormsRows()) {
      stableOrder.set(r.compartment, (stableOrder.get(r.compartment) || 0) + 1);
    }
    const sorted = [...stableOrder.entries()].sort((a, b) => b[1] - a[1]);
    return [
      { key: 'all', label: 'All compartments', count: crossRows.length },
      ...sorted.map(([key]) => ({ key, label: key, count: crossCounts.get(key) || 0 })),
    ];
  });

  readonly otherFormsDiseaseFacets = computed<OtherFormsFacet<OtherFormsDisease>[]>(() => {
    const rows = this.rowsFiltered({ excludeDisease: true });
    let disease = 0;
    for (const r of rows) if (r.entity.inDisease) disease++;
    const reference = rows.length - disease;
    return [
      { key: 'all', label: 'All', count: rows.length },
      { key: 'disease', label: 'Disease variants', count: disease },
      { key: 'reference', label: 'Reference', count: reference },
    ];
  });

  // Whether the disease facet is meaningful at all for this entity:
  // it only matters when the *full* dataset contains both kinds. Computed
  // off the unfiltered rows so the facet doesn't blink off when a single
  // selection (e.g. cytosol) happens to contain only one kind.
  readonly hasMixedDiseaseStatus = computed(() => {
    let hasD = false,
      hasR = false;
    for (const r of this.otherFormsRows()) {
      if (r.entity.inDisease) hasD = true;
      else hasR = true;
      if (hasD && hasR) return true;
    }
    return false;
  });

  readonly filteredOtherFormsList = computed<OtherFormsRow[]>(() => this.rowsFiltered({}));

  /** The phone's chips over the other forms (spec 034, FR-016): all, reference, disease variants. */
  readonly otherFormsPhoneChips = computed<Chip<OtherFormsDisease>[]>(() => {
    const facets = this.otherFormsDiseaseFacets();
    return (['all', 'reference', 'disease'] as const).flatMap((key) =>
      facets.filter((facet) => facet.key === key)
    );
  });

  /** How many other forms the phone shows: the first few again for each filter. */
  readonly otherFormsShown = linkedSignal<OtherFormsRow[], number>({
    source: this.filteredOtherFormsList,
    computation: () => FIRST_ROWS,
  });

  private rowsFiltered(opts: {
    excludeCategory?: boolean;
    excludeCompartment?: boolean;
    excludeDisease?: boolean;
  }): OtherFormsRow[] {
    const cat = this.selectedOtherFormsCategory();
    const comp = this.selectedOtherFormsCompartment();
    const disease = this.selectedOtherFormsDisease();
    return this.otherFormsRows().filter((r) => {
      if (!opts.excludeCategory && cat !== 'all' && categorizeOtherForm(r.entity) !== cat)
        return false;
      if (!opts.excludeCompartment && comp !== 'all' && r.compartment !== comp) return false;
      if (!opts.excludeDisease && disease !== 'all') {
        if (disease === 'disease' && !r.entity.inDisease) return false;
        if (disease === 'reference' && r.entity.inDisease) return false;
      }
      return true;
    });
  }

  /**
   * The few lines the phone's first screen shows (spec 034, FR-014): an
   * event's own summation; for an entity, the function of the reference entity
   * the panel shows, as UniProt states it.
   */
  readonly summary = computed(() => {
    const obj = this.obj();
    return summaryOf(isEvent(obj) ? obj : (this.referenceEntity() ?? obj));
  });

  /**
   * The counts the phone's first screen shows as tiles (spec 034, FR-015,
   * research R8), each from what the panel has already loaded, each opening its
   * section; one with nothing to count is left out.
   */
  readonly tiles = computed<Tile[]>(() => {
    const pathways = this.otherPathways().length;
    const forms = this.otherFormsRows().length;
    const pathwaysLabel = pathways === 1 ? 'Pathway' : 'Pathways';
    const tiles: Tile[] = [
      {
        key: 'otherPathways',
        // In the Pathway Browser the pathway on screen is not counted.
        label: this.state.pathwayId() ? `Other ${pathwaysLabel.toLowerCase()}` : pathwaysLabel,
        count: pathways,
      },
      { key: DataKeys.OTHER_FORMS, label: `Other form${forms === 1 ? '' : 's'}`, count: forms },
      { key: DataKeys.INFERRED_TO, label: 'Species inferred', count: this.inferences().size },
      {
        key: DataKeys.ORTHOLOGOUS_EVENT,
        label: 'Species inferred',
        count: this.orthologousEvents().size,
      },
    ];
    return tiles.filter((tile) => tile.count > 0);
  });

  readonly interactors = computed(() => this._interactors.value() || []);
  readonly interactorsLength = computed(() => this._interactors.value()?.length || 0);

  readonly catalystActivity: Signal<CatalystActivity[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.CATALYST_ACTIVITY)
  );
  readonly catalystActivities: Signal<CatalystActivity[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.CATALYST_ACTIVITIES)
  );
  readonly catalystRef: Signal<CatalystActivityReference | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.CATALYST_ACTIVITY_REFERENCE)
  );

  readonly regulations: Signal<Regulation[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.REGULATED_BY)
  );
  readonly regulationRefs: Signal<RegulationReference[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.REGULATION_REFERENCE)
  );

  readonly regulates: Signal<Regulation[]> = computed(() => [
    ...(getProperty(this.obj(), DataKeys.POSITIVELY_REGULATES) || []),
    ...(getProperty(this.obj(), DataKeys.NEGATIVELY_REGULATES) || []),
  ]);

  readonly modifications: Signal<HasModifiedResidue[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.MODIFIED_RESIDUES)
  );

  readonly crossReferences = computed(() => {
    const own: DatabaseIdentifier[] | undefined = getProperty(this.obj(), DataKeys.CROSS_REFERENCE);
    return crossReferenceSections(own, this.referenceEntity()?.crossReference);
  });

  readonly proteinMarkers: Signal<EntityWithAccessionedSequence[]> = computed(
    () => getProperty(this.obj(), DataKeys.PROTEIN_MARKER) || []
  );
  readonly rnaMarkers: Signal<EntityWithAccessionedSequence[]> = computed(
    () => getProperty(this.obj(), DataKeys.RNA_MARKERS) || []
  );
  readonly markerReference: Signal<MarkerReference[] | undefined> = computed(() =>
    getProperty(this.obj(), DataKeys.MARKER_REFERENCE)
  );

  readonly repeatedUnits = computed(() => getProperty(this.obj(), DataKeys.REPEATED_UNIT));

  readonly hasRhea = computed(() => this.crossReferences().rhea.length > 0);

  // Disable the navigation control for inferred event when there is no associated pathway
  // https://reactome.org/beta/PathwayBrowser/R-HSA-9931510?select=R-HSA-9909400&path=R-HSA-9909396#inferredFrom
  readonly inferenceNavigationVisibility = computed(() => {
    const isHuman = this.species.currentSpecies().taxId === this.species.defaultSpecies.taxId;
    const obj = this.obj();
    return isHuman && isRLE(obj) && obj.isInferred === true;
  });

  readonly overviewText$ = viewChild<unknown, ElementRef<HTMLElement>>('overviewText', {
    read: ElementRef,
  });
  /**
   * The overview text's height, for the icon beside it (--icon-height), measured
   * as it changes. The text alone, not the whole overview: the overview holds
   * the icon (and a caller's figure), so sizing the icon from it grew both
   * without end once anything put the icon under the text.
   * Read in the template as clientHeight, it changed after
   * Angular had checked it whenever the icon arrived (NG0100 in development,
   * a height a step behind in production).
   */
  readonly overviewHeight = signal<number | null>(null);
  private overviewResize?: ResizeObserver;

  readonly overviewTemplate$ = viewChild.required<TemplateRef<unknown>>('overviewTemplate');
  readonly referenceTemplate$ = viewChild.required<TemplateRef<unknown>>('referenceTemplate');
  readonly modificationsTemplate$ =
    viewChild.required<TemplateRef<unknown>>('modificationsTemplate');
  readonly crossReferencesTemplate$ =
    viewChild.required<TemplateRef<unknown>>('crossReferencesTemplate');
  readonly markerTemplate$ = viewChild.required<TemplateRef<unknown>>('markerTemplate');
  readonly otherPathwaysTemplate$ =
    viewChild.required<TemplateRef<unknown>>('otherPathwaysTemplate');
  readonly regulationTemplate$ = viewChild.required<TemplateRef<unknown>>('regulationTemplate');
  readonly regulatesTemplate$ = viewChild.required<TemplateRef<unknown>>('regulatesTemplate');
  readonly catalystActivityTemplate$ = viewChild.required<TemplateRef<unknown>>(
    'catalystActivityTemplate'
  );
  readonly catalystActivitiesTemplate$ = viewChild.required<TemplateRef<unknown>>(
    'catalystActivitiesTemplate'
  );
  readonly inferencesTemplate$ = viewChild.required<TemplateRef<unknown>>('inferencesTemplate');
  readonly functionalStatusTemplate$ = viewChild.required<TemplateRef<unknown>>(
    'functionalStatusTemplate'
  );
  readonly orthologousEventsTemplate$ = viewChild.required<TemplateRef<unknown>>(
    'orthologousEventsTemplate'
  );
  readonly otherFormsTemplate$ = viewChild.required<TemplateRef<unknown>>('otherFormsTemplate');
  readonly literatureRefsTemplate$ =
    viewChild.required<TemplateRef<unknown>>('literatureRefsTemplate');
  readonly authorsTemplate$ = viewChild.required<TemplateRef<unknown>>('authorsTemplate');
  readonly interactorsTemplate$ = viewChild.required<TemplateRef<unknown>>('interactorsTemplate');
  readonly rheaTemplate$ = viewChild.required<TemplateRef<unknown>>('rheaTemplate');
  readonly locationsTemplate$ = viewChild<TemplateRef<unknown>>('locationsTemplate');
  readonly reactionDiagramTemplate$ = viewChild<TemplateRef<unknown>>('reactionDiagramTemplate');

  readonly isReaction = computed(() => isRLE(this.obj()));

  protected readonly Labels = Labels;
  protected readonly DataKeys = DataKeys;

  readonly selectedKey = signal<string>(DataKeys.OVERVIEW);
  private manualSelection = false;
  private observer?: () => void;

  //todo get divider label from here
  elements: {
    key: string;
    label: string;
    hasDepthControl?: boolean;
    manual?: boolean;
    scope?: 'entity' | 'event';
    template?: Signal<TemplateRef<unknown> | undefined>;
    isPresent?: Signal<boolean>;
    disableNavigation?: Signal<boolean>;
  }[] = [
    {
      key: DataKeys.OVERVIEW,
      label: Labels.OVERVIEW,
      manual: true,
      template: this.overviewTemplate$,
      isPresent: signal(true),
    },
    {
      key: 'locationsInPWB',
      label: 'Locations',
      manual: true,
      template: this.locationsTemplate$,
      isPresent: computed(() => this.showLocations()),
    },
    {
      key: 'reactionDiagram',
      label: 'Reaction Diagram',
      manual: true,
      template: this.reactionDiagramTemplate$,
      isPresent: computed(() => this.isReaction() && this.showReactionDiagram()),
    },
    {
      key: DataKeys.REFERENCE_ENTITY,
      label: Labels.EXTERNAL_REFERENCE,
      manual: true,
      template: this.referenceTemplate$,
    },
    { key: DataKeys.SUMMARISED_ENTITIES, label: Labels.SUMMARISED_ENTITIES },
    {
      key: DataKeys.MODIFIED_RESIDUES,
      label: Labels.MODIFIED_RESIDUES,
      manual: true,
      template: this.modificationsTemplate$,
    },

    { key: DataKeys.MEMBERS, label: Labels.MEMBERS, hasDepthControl: true },
    {
      key: DataKeys.CANDIDATES,
      label: Labels.CANDIDATES,
      hasDepthControl: true,
    },
    {
      key: DataKeys.COMPONENTS,
      label: Labels.COMPONENTS,
      hasDepthControl: true,
    },
    {
      key: DataKeys.REPEATED_UNIT,
      label: Labels.REPEATED_UNIT,
      hasDepthControl: true,
    },
    {
      key: DataKeys.PROTEIN_MARKER,
      label: Labels.MARKERS,
      manual: true,
      template: this.markerTemplate$,
      isPresent: computed(() => this.proteinMarkers().length + this.rnaMarkers().length > 0),
    },
    {
      key: 'otherPathways',
      label: 'Other Pathways',
      manual: true,
      template: this.otherPathwaysTemplate$,
      isPresent: computed(() => this.otherPathways().length > 0 || this.otherPathwaysFailed()),
    },

    {
      key: DataKeys.EVENTS,
      label: Labels.EVENTS,
      hasDepthControl: true,
      scope: 'event',
    },
    {
      key: DataKeys.ENTITY_FUNCTIONAL_STATUS,
      label: Labels.FUNCTIONAL_STATUS,
      manual: true,
      template: this.functionalStatusTemplate$,
      isPresent: computed(() => this.functionalStatuses().length > 0),
    },
    { key: DataKeys.INPUT, label: Labels.INPUTS, hasDepthControl: true },
    { key: DataKeys.OUTPUT, label: Labels.OUTPUTS, hasDepthControl: true },
    {
      key: DataKeys.REGULATED_BY,
      label: Labels.REGULATED_BY,
      manual: true,
      template: this.regulationTemplate$,
    },
    {
      key: DataKeys.CATALYST_ACTIVITIES,
      label: Labels.CATALYST_ACTIVITIES,
      manual: true,
      template: this.catalystActivitiesTemplate$,
      isPresent: computed(() => (this.catalystActivities()?.length ?? 0) > 0),
    },

    {
      key: DataKeys.CATALYST_ACTIVITY,
      label: Labels.CATALYST_ACTIVITY,
      manual: true,
      template: this.catalystActivityTemplate$,
      isPresent: computed(() => (this.catalystActivity()?.length ?? 0) > 0),
    },

    {
      key: DataKeys.CROSS_REFERENCE,
      label: Labels.CROSS_REFERENCES,
      manual: true,
      template: this.crossReferencesTemplate$,
      isPresent: computed(() => this.crossReferences().listed.length > 0),
    },
    // Rhea structure
    {
      key: camelCase(Labels.BIOCHEMICAL_REACTION),
      label: Labels.BIOCHEMICAL_REACTION,
      manual: true,
      template: this.rheaTemplate$,
      isPresent: computed(() => this.hasRhea()),
    },

    {
      key: DataKeys.PRECEDING_EVENT,
      label: Labels.PRECEDING_EVENT,
      scope: 'event',
    },
    {
      key: DataKeys.FOLLOWING_EVENT,
      label: Labels.FOLLOWING_EVENT,
      scope: 'event',
    },
    { key: DataKeys.INPUT_FOR, label: Labels.INPUT_FOR },
    { key: DataKeys.OUTPUT_FOR, label: Labels.OUTPUT_FOR },
    {
      key: DataKeys.REGULATES,
      label: Labels.REGULATES,
      manual: true,
      template: this.regulatesTemplate$,
      isPresent: computed(() => this.regulates().length > 0),
    },
    {
      key: DataKeys.COMPONENT_OF,
      label: Labels.COMPONENT_OF,
      hasDepthControl: true,
    },
    { key: DataKeys.MEMBER_OF, label: Labels.MEMBER_OF, hasDepthControl: true },
    {
      key: DataKeys.CANDIDATE_OF,
      label: Labels.CANDIDATE_OF,
      hasDepthControl: true,
    },
    {
      key: DataKeys.NORMAL_REACTION,
      label: Labels.NORMAL_REACTION,
      hasDepthControl: true,
      scope: 'event',
    },
    {
      key: DataKeys.NORMAL_PATHWAY,
      label: Labels.NORMAL_PATHWAY,
      hasDepthControl: true,
      scope: 'event',
    },
    {
      key: DataKeys.EVENT_OF,
      label: Labels.EVENT_OF,
      hasDepthControl: true,
      scope: 'event',
    },
    {
      key: DataKeys.DISEASE_PATHWAYS,
      label: Labels.DISEASE_PATHWAYS,
      hasDepthControl: true,
      scope: 'event',
    },
    {
      key: DataKeys.DISEASE_REACTIONS,
      label: Labels.DISEASE_REACTIONS,
      hasDepthControl: true,
      scope: 'event',
    },

    {
      key: DataKeys.INFERRED_TO,
      label: Labels.INFERENCES,
      manual: true,
      template: this.inferencesTemplate$,
    },
    {
      key: DataKeys.ORTHOLOGOUS_EVENT,
      label: Labels.ORTHOLOGOUS_EVENTS,
      manual: true,
      template: this.orthologousEventsTemplate$,
      isPresent: computed(() => this.orthologousEvents().size > 0),
    },
    {
      key: DataKeys.INFERRED_FROM,
      label: Labels.INFERRED_FROM,
      disableNavigation: computed(() => this.inferenceNavigationVisibility()),
    },
    {
      key: DataKeys.OTHER_FORMS,
      label: Labels.OTHER_FORMS,
      manual: true,
      template: this.otherFormsTemplate$,
      isPresent: computed(() => this.otherForms().size > 0),
    },

    {
      key: DataKeys.LITERATURE_REFERENCE,
      label: Labels.REFERENCE,
      manual: true,
      template: this.literatureRefsTemplate$,
    },
    {
      key: camelCase(Labels.AUTHORSHIP),
      label: Labels.AUTHORSHIP,
      manual: true,
      template: this.authorsTemplate$,
      isPresent: computed(() => this.authorship().length > 0),
    },
    {
      key: DataKeys.INTERACTORS,
      label: Labels.INTERACTORS,
      manual: true,
      template: this.interactorsTemplate$,
      isPresent: computed(() => this.interactorsLength() > 0),
    },
  ];

  constructor() {
    // A phone has chips for disease status only: a modification or compartment
    // chosen at desktop width (a window narrowed, a tablet turned) would
    // otherwise filter its list with nothing on screen to say so or undo it.
    effect(() => {
      if (!this.isPhone()) return;
      untracked(() => {
        this.selectedOtherFormsCategory.set('all');
        this.selectedOtherFormsCompartment.set('all');
      });
    });
    // Measure the overview's text as it changes (overviewHeight).
    effect(() => {
      const element = this.overviewText$()?.nativeElement;
      this.overviewResize?.disconnect();
      if (!element) return;
      this.overviewResize = new ResizeObserver(() => this.overviewHeight.set(element.clientHeight));
      this.overviewResize.observe(element);
    });
    effect(() => {
      const section = this.state.section();
      if (section) {
        this.selectedKey.set(section);
        untracked(() => {
          // Open at once where it is a closed header: a section that comes with
          // its own request (Interactors, Other Pathways) may arrive after the
          // scroll below has stopped waiting for it, and is then open still.
          if (this.isPhone()) this.openSection(section);
          this.scrollToSectionWhenRendered(section);
        });
      }
    });

    effect(() => {
      const ids = this.elements.map((e) => e.key);
      this.observer = observeSections(ids, this.selectedKey, () => this.manualSelection, false);
    });
  }

  /**
   * The sections open at phone width, by key: none until the reader opens one,
   * and none again for the next object.
   */
  readonly openSections = linkedSignal<SelectableObject, ReadonlySet<string>>({
    source: this.obj,
    computation: () => new Set<string>(),
  });
  /**
   * The sections opened at least once for this object. Their content is made at
   * the first opening and kept while closed, so a section's state (a filter, a
   * scroll, the 3D viewer) survives closing it, and a section never opened
   * creates nothing: the External Reference section's 3D viewer is loaded only
   * when it is opened.
   */
  readonly madeSections = linkedSignal<SelectableObject, ReadonlySet<string>>({
    source: this.obj,
    computation: () => new Set<string>(),
  });

  isOpen(key: string): boolean {
    return this.openSections().has(key);
  }

  isMade(key: string): boolean {
    return this.madeSections().has(key);
  }

  toggleSection(key: string): void {
    if (this.isOpen(key)) {
      this.openSections.update((open) => new Set([...open].filter((k) => k !== key)));
    } else {
      this.openSection(key);
    }
  }

  private openSection(key: string): void {
    this.openSections.update((open) => new Set(open).add(key));
    this.madeSections.update((made) => new Set(made).add(key));
  }

  ngOnDestroy(): void {
    this.observer?.();
    this.overviewResize?.disconnect();
  }

  getSymbol(obj: DatabaseObject) {
    return this.iconService.getIconDetails(obj);
  }

  // Group by species name
  getGroupedInferences(inferences: PhysicalEntity[]) {
    return this.entity.getGroupedData(inferences, (pe) => pe.speciesName);
  }

  // Group by compartment
  getGroupedOtherForms(otherForms: PhysicalEntity[]) {
    return this.entity.getGroupedData(otherForms, (pe) => {
      // Extract compartment (group name) from displayName => HSPA8 [plasma membrane] => plasma membrane
      return pe.displayName.match(/\[(.*?)\]/)?.[1] || pe.displayName;
    });
  }

  isTOCIncluded(key: string) {
    const obj = this.obj();
    switch (key) {
      case DataKeys.OVERVIEW:
        return obj;
      case 'locationsInPWB':
        return this.showLocations();
      case 'reactionDiagram':
        return this.isReaction() && this.showReactionDiagram();
      case DataKeys.PROTEIN_MARKER:
        return this.proteinMarkers().length + this.rnaMarkers().length > 0;
      case DataKeys.CATALYST_ACTIVITY:
        return (this.catalystActivity()?.length ?? 0) > 0;
      case DataKeys.CROSS_REFERENCE:
        return this.crossReferences().listed.length > 0;
      case camelCase(Labels.BIOCHEMICAL_REACTION):
        return this.hasRhea();
      case DataKeys.OTHER_FORMS:
        return this.otherForms().size > 0;
      case DataKeys.ORTHOLOGOUS_EVENT:
        return this.orthologousEvents().size > 0;
      case DataKeys.ENTITY_FUNCTIONAL_STATUS:
        return this.functionalStatuses().length > 0;
      case camelCase(Labels.AUTHORSHIP):
        return this.authorship().length > 0;
      case DataKeys.INTERACTORS:
        return this.interactors().length > 0;
      case 'otherPathways':
        return this.otherPathways().length > 0 || this.otherPathwaysFailed();
      default:
        return fieldByName(obj, key) !== undefined && fieldByName(obj, key);
    }
  }

  /**
   * Scroll to a section named by the URL fragment.
   *
   * Selecting it in the side nav was never enough on its own: arriving with
   * "#interactors" highlighted the entry but left the panel at the top, on
   * Overview. Unlike a nav click, the element usually does not exist yet --
   * sections render as their data arrives, and several are hidden entirely
   * until then -- so poll briefly rather than assume it is already there.
   */
  private scrollToSectionWhenRendered(key: string, attemptsLeft = 30): void {
    const element = document.getElementById(key);
    if (element) {
      this.selectItem(key);
      this.consumeFragment();
      return;
    }
    if (attemptsLeft > 0) {
      setTimeout(() => this.scrollToSectionWhenRendered(key, attemptsLeft - 1), 100);
      return;
    }
    // Give up, but still drop the fragment: a section that never renders for
    // this entity must not keep being retried for the next one.
    this.consumeFragment();
  }

  /**
   * Drop the fragment once it has been acted on.
   *
   * It names a section of one particular entity, so leaving it in the URL means
   * re-applying it to every entity selected afterwards. A stale
   * "#locationsInPWB", left over from an earlier version of the diagram context
   * menu, was dragging the panel off to an unrelated section on every click in
   * the entity popup.
   */
  private consumeFragment(): void {
    if (!this.route.snapshot.fragment) return;
    // Navigating without a fragment drops it: the router keeps one only when
    // asked to (preserveFragment).
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
  }

  selectItem(key: string): void {
    // A link to a section (the table of contents, an address's #fragment) opens
    // it where it is a closed header.
    if (this.isPhone()) this.openSection(key);
    this.manualSelection = true;
    this.selectedKey.set(key);
    // scroll to the section
    const el = document.getElementById(key);
    el?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
      inline: 'start',
    });
    // allow observer updates again after scroll completes
    setTimeout(() => {
      this.manualSelection = false;
    }, 1000);
  }

  protected readonly CONTENT_DETAIL = CONTENT_DETAIL;
  protected readonly CONTENT_DETAIL_PATH = CONTENT_DETAIL_PATH;
  protected readonly PERSON_BASE = PERSON_BASE;
  protected readonly personPage = personPage;
  protected readonly environment = environment;
}

type OtherFormsCategory =
  | 'all'
  | 'phosphorylated'
  | 'acetylated'
  | 'methylated'
  | 'ubiquitinated'
  | 'sumoylated'
  | 'unfolded'
  | 'unmodified';

type OtherFormsDisease = 'all' | 'disease' | 'reference';

interface OtherFormsFacet<K> {
  key: K;
  label: string;
  count: number;
}

interface OtherFormsRow {
  entity: PhysicalEntity;
  compartment: string;
}

// Display order for the modification chip listbox. "all" is prepended at
// computed time. inDisease lives on its own axis -- a disease variant can
// also carry a PTM (e.g. "Ac-K120-TP53 A119Qfs*5") -- so we no longer
// short-circuit on it; the modification axis classifies purely by the
// Reactome naming convention in PhysicalEntity.name[0].
const OTHER_FORMS_CATEGORY_ORDER: [OtherFormsCategory, string][] = [
  ['phosphorylated', 'Phosphorylated'],
  ['acetylated', 'Acetylated'],
  ['methylated', 'Methylated'],
  ['ubiquitinated', 'Ubiquitinated'],
  ['sumoylated', 'SUMOylated'],
  ['unfolded', 'Unfolded'],
  ['unmodified', 'Unmodified'],
];

function categorizeOtherForm(pe: PhysicalEntity): OtherFormsCategory {
  const name = (pe.name?.[0] || pe.displayName || '').toLowerCase();
  if (/^\d?x?p-[styw]\d/.test(name)) return 'phosphorylated';
  if (name.startsWith('ac-')) return 'acetylated';
  if (/^me\d?[-k]/.test(name)) return 'methylated';
  if (/^(poly)?ub-/.test(name)) return 'ubiquitinated';
  if (/^sumo\d?-/.test(name)) return 'sumoylated';
  if (name.startsWith('unfolded ')) return 'unfolded';
  return 'unmodified';
}
