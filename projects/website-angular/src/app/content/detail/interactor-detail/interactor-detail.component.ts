import { SearchResult } from '../../../../model/search.model';
import { Component, inject, OnInit, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { PageLayoutComponent } from '../../../page-layout/page-layout.component';
import { TileComponent } from '../../../reactome-components/tile/tile.component';
import { CONTENT_SERVICE } from '../../../../../../pathway-browser/src/environments/environment';
import { InteractionWithEntities } from '../../../../model/interactor.model';
import { classifyFailure, reportUnlessNone, type FailureClass } from '../../../../utils/failure';
import { StateMessageComponent } from '../../../shared/state-message/state-message.component';
// The search's own types: its type filter is not applied, so the first hit can
// be an Icon, which has no reference identifier, URL or database.

export interface InteractionRow {
  identifier: string;
  score: number;
  evidenceCount: number;
  url: string;
  evidenceURL: string;
  entitiesCount?: number;
}

export interface ReactomeEntity {
  stId: string;
  displayName: string;
}

interface UniProtResponse {
  genes?: { geneName?: { value: string }; synonyms?: { value: string }[] }[];
  proteinDescription?: {
    recommendedName?: { fullName?: { value: string } };
    alternativeNames?: { fullName?: { value: string } }[];
  };
  organism?: { scientificName?: string };
}

@Component({
  selector: 'app-interactor-detail',
  standalone: true,
  imports: [
    PageLayoutComponent,
    TileComponent,
    MatProgressSpinner,
    DecimalPipe,
    RouterLink,
    StateMessageComponent,
  ],
  templateUrl: './interactor-detail.component.html',
  styleUrl: './interactor-detail.component.scss',
})
export class InteractorDetailComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private http = inject(HttpClient);

  readonly acc = signal('');
  readonly interactions = signal<InteractionRow[]>([]);
  readonly loading = signal(true);
  // Why there is nothing to show. A 404 means Reactome has no interactions for
  // the accession, and a 400 that the address is no accession at all (both
  // not-found here); any other failure says nothing about it.
  readonly failure = signal<FailureClass | undefined>(undefined);

  // Summary fields
  readonly displayName = signal('');
  readonly interactorType = signal('');
  readonly species = signal('');
  readonly synonyms = signal<string[]>([]);
  readonly referenceURL = signal('');

  // The species UniProt names, for when the search names none.
  private readonly uniprotSpecies = signal('');

  // Reactome entity mapping: interactor identifier -> ReactomeEntity[]
  readonly entityMap = signal<Record<string, ReactomeEntity[]>>({});

  ngOnInit() {
    const acc = this.route.snapshot.paramMap.get('acc');
    if (!acc) {
      this.loading.set(false);
      this.failure.set('not-found');
      return;
    }

    this.acc.set(acc);
    this.loadInteractions();
    this.loadSynonyms();
  }

  /** Asks for the interactions and the summary; "Try again" asks again in place. */
  loadInteractions() {
    const acc = this.acc();
    this.loading.set(true);
    this.failure.set(undefined);
    // One backend round-trip pulls interactions WITH each partner's
    // Reactome physical entities pre-resolved -- previously this fanned
    // out a /references/mapping/{id}/xrefs call per interactor (TP53 has
    // ~250) plus a batch /data/query/ids POST, all stitched client-side.
    forkJoin({
      interactions: this.http.get<InteractionWithEntities[]>(
        `${CONTENT_SERVICE}/interactors/static/molecule/${encodeURIComponent(acc)}/withEntities`
      ),
      search: this.http
        .get<SearchResult>(`${CONTENT_SERVICE}/search/query`, {
          params: { query: acc, types: 'Interactor', cluster: 'true' },
        })
        // The summary is an extra over the interactions: without it the page
        // names the accession plainly. A 404 is a search that found nothing;
        // anything else is logged, so it can be told from that (#321).
        .pipe(
          catchError((error: unknown) => {
            reportUnlessNone(`the summary of ${acc}`, error);
            return of(null);
          })
        ),
    }).subscribe({
      next: ({ interactions, search }) => {
        // Project the backend rows into the template's InteractionRow
        // shape and build the entityMap inline.
        const projected: InteractionRow[] = [];
        const entityMap: Record<string, ReactomeEntity[]> = {};
        for (const row of interactions) {
          projected.push({
            identifier: row.accession,
            score: row.score,
            evidenceCount: row.evidences,
            url: row.accessionURL,
            evidenceURL: row.url,
            entitiesCount: row.physicalEntity.length,
          });
          entityMap[row.accession] = row.physicalEntity.map((pe) => ({
            stId: pe.stId,
            displayName: pe.displayName,
          }));
        }
        this.interactions.set(projected);
        this.entityMap.set(entityMap);

        // Extract summary from search result
        // The first hit that is a reference: when nothing matches as an
        // interactor the search answers unfiltered, and an Icon can lead.
        const entry = search?.results
          .flatMap((group) => group.entries ?? [])
          .find((hit) => hit.databaseName && hit.referenceIdentifier);
        if (entry) {
          // The search is highlighted: an identifier or name that matched
          // the accession arrives wrapped in markup.
          const plain = (text: string) => text.replace(/<[^>]*>/g, '');
          const cleanId = plain(entry.referenceIdentifier ?? acc);
          this.displayName.set(`${entry.databaseName}:${cleanId} ${plain(entry.name ?? '')}`);
          this.interactorType.set(
            `${entry.type}${entry.exactType && entry.exactType !== entry.type ? ' (' + entry.exactType + ')' : ''}`
          );
          this.species.set(entry.species?.[0] || this.uniprotSpecies());
          this.referenceURL.set(
            entry.referenceURL ?? `https://www.uniprot.org/uniprotkb/${acc}/entry`
          );
        } else {
          this.displayName.set(`UniProt:${acc}`);
          this.interactorType.set('Interactor');
          this.referenceURL.set(`https://www.uniprot.org/uniprotkb/${acc}/entry`);
        }

        this.loading.set(false);
      },
      error: (error: unknown) => {
        const malformed = error instanceof HttpErrorResponse && error.status === 400;
        this.failure.set(malformed ? 'not-found' : classifyFailure(error));
        this.loading.set(false);
      },
    });
  }

  private loadSynonyms() {
    const acc = this.acc();
    // An isoform's accession without its suffix: P04637-2 is P04637.
    const [baseAcc = acc] = acc.split('-');

    // Synonyms come from UniProt, a third party, and are extra: the page does
    // not wait for them. In the same forkJoin, a UniProt that never answered
    // left the page on its spinner with the interactions already in hand.
    this.http
      .get<UniProtResponse>(
        `https://rest.uniprot.org/uniprotkb/${encodeURIComponent(baseAcc)}.json`
      )
      .pipe(
        // UniProt's 404 is an accession it does not know, and its 400 one that
        // is not UniProt's at all (an interactor from ChEBI or IntAct): both
        // mean no synonyms. Anything else is logged, so that a failure can be
        // told from none (#321).
        catchError((error: unknown) => {
          const notUniProts = error instanceof HttpErrorResponse && error.status === 400;
          if (!notUniProts) reportUnlessNone(`the UniProt synonyms of ${baseAcc}`, error);
          return of(null);
        })
      )
      .subscribe((uniprot) => {
        if (!uniprot) return;
        const syns: string[] = [];
        for (const gene of uniprot.genes ?? []) {
          for (const syn of gene.synonyms ?? []) {
            if (syn.value) syns.push(syn.value);
          }
        }
        for (const alt of uniprot.proteinDescription?.alternativeNames ?? []) {
          if (alt.fullName?.value) syns.push(alt.fullName.value);
        }
        this.synonyms.set(syns);
        this.uniprotSpecies.set(uniprot.organism?.scientificName ?? '');
        if (!this.species()) this.species.set(this.uniprotSpecies());
      });
  }
}
