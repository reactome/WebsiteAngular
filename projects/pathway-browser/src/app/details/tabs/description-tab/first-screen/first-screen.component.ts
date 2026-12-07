import { Component, computed, input, OnDestroy, output, signal } from '@angular/core';
import { CdkCopyToClipboard } from '@angular/cdk/clipboard';
import { MatIcon } from '@angular/material/icon';
import { DataKeys } from '../../../../constants/constants';
import { getProperty } from '../../../../services/utils';
import type { SelectableObject } from '../../../../services/event.service';
import type { ReferenceEntity } from '../../../../model/graph/reference-entity/reference-entity.model';
import type { Summary } from '../summary';
import { accessionOf } from './accession';

/** A count the panel has already loaded, and the section it opens. */
export interface Tile {
  readonly key: string;
  readonly label: string;
  readonly count: number;
}

/** An id to copy: what it is, and the id. */
interface CopyableId {
  readonly label: string;
  readonly id: string;
}

/** The words over a summary, by where it comes from. */
const SOURCE_LABEL: Record<Summary['source'], string> = {
  uniprot: 'From UniProt',
  reactome: 'Summary',
};

/** How long a copy button says "Copied", in ms. */
const COPIED_FOR = 2000;

/**
 * What the details panel opens with on a phone (spec 034, FR-014, FR-015,
 * research R8): the object's type, species and compartment as chips, its ids
 * with buttons that copy them, a short summary, and tiles with the counts the
 * panel has already loaded, each opening its section. The panel's header above
 * it holds the name; the overview's full list of facts is its first closed
 * section below.
 */
@Component({
  selector: 'cr-first-screen',
  templateUrl: './first-screen.component.html',
  styleUrl: './first-screen.component.scss',
  imports: [CdkCopyToClipboard, MatIcon],
})
export class FirstScreenComponent implements OnDestroy {
  readonly obj = input.required<SelectableObject>();
  /** The reference entity the panel shows, whose accession is copied beside the stable id. */
  readonly reference = input<ReferenceEntity>();
  readonly summary = input<Summary>();
  readonly tiles = input<readonly Tile[]>([]);
  /** A tile was chosen: the key of the section it opens. */
  readonly openSection = output<string>();

  /** The type, as a word or two: "Protein", "Complex", "Pathway", "Transition Reaction". */
  readonly type = computed(() => {
    const obj = this.obj();
    const className = getProperty(obj, DataKeys.CLASS_NAME) ?? obj.schemaClass;
    const category: string | undefined = getProperty(obj, DataKeys.CATEGORY);
    if (category) {
      const failed = obj.schemaClass === 'FailedReaction' ? 'Failed ' : '';
      return `${failed}${titleCase(category)} ${className}`;
    }
    return className === 'TopLevelPathway' ? 'Pathway' : className;
  });

  readonly species = computed<string | undefined>(() =>
    getProperty(this.obj(), DataKeys.SPECIES_NAME)
  );

  readonly compartments = computed<string[]>(() =>
    (getProperty(this.obj(), DataKeys.COMPARTMENT) ?? []).map((has) => has.element.displayName)
  );

  readonly diseases = computed<string[]>(() =>
    (getProperty(this.obj(), DataKeys.DISEASE) ?? []).map((disease) => disease.displayName)
  );

  readonly ids = computed<CopyableId[]>(() => {
    const ids: CopyableId[] = [];
    const stId = this.obj().stId;
    if (stId) ids.push({ label: 'Reactome', id: stId });
    const reference = this.reference();
    const accession = reference && accessionOf(reference);
    if (reference && accession)
      ids.push({ label: reference.databaseName ?? 'Reference', id: accession });
    return ids;
  });

  readonly summaryLabel = computed(() => {
    const summary = this.summary();
    return summary ? SOURCE_LABEL[summary.source] : undefined;
  });

  /** The id last copied, while its button says so. */
  readonly copied = signal<string | undefined>(undefined);
  private copiedTimer?: ReturnType<typeof setTimeout>;

  onCopied(id: string, done: boolean): void {
    if (!done) return;
    clearTimeout(this.copiedTimer);
    this.copied.set(id);
    this.copiedTimer = setTimeout(() => this.copied.set(undefined), COPIED_FOR);
  }

  ngOnDestroy(): void {
    clearTimeout(this.copiedTimer);
  }
}

function titleCase(text: string): string {
  return text.replace(/\b\w/g, (letter) => letter.toUpperCase());
}
