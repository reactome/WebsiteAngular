import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { CONTENT_SERVICE } from '../../../../../pathway-browser/src/environments/environment';
import {
  firstSentences,
  summaryOf,
} from '../../../../../pathway-browser/src/app/details/tabs/description-tab/summary';
import type {
  PlainGraphObject,
  PlainPathway,
} from '../../../../../pathway-browser/src/app/model/graph/plain.model';
import type { SearchEntry } from '../../../model/search.model';
import { plainText } from './best-match';

/**
 * The best match leading a phone's search results (spec 034, FR-012): the
 * gene or protein the query names, its name and UniProt accession, the first
 * sentence of its function as UniProt states it, Details, and the pathways it
 * is in, with their count, which open its Locations on the details page.
 *
 * Two requests, each an existing operation's: the entity (`/data/query/{id}`,
 * which carries its reference entity's comments) for the function, and the
 * accession's pathways (`/data/mapping/UniProt/{id}/pathways`) for the count.
 * Either failing leaves its part out; the card still names the match.
 */
@Component({
  selector: 'app-best-match',
  imports: [RouterLink],
  templateUrl: './best-match.component.html',
  styleUrl: './best-match.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BestMatchComponent {
  private readonly http = inject(HttpClient);

  readonly entry = input.required<SearchEntry>();
  /** The details page it opens, as the result's own row links. */
  readonly link = input.required<string>();

  protected readonly name = computed(
    () => plainText(this.entry().referenceName) || plainText(this.entry().name)
  );
  protected readonly accession = computed(() => plainText(this.entry().referenceIdentifier));
  /** Its species, for the pathways it is in: the first the result names. */
  private readonly species = computed(() => this.entry().species?.[0]);

  private readonly functionOf = rxResource({
    params: () => ({ id: this.entry().id || plainText(this.entry().stId) }),
    stream: ({ params }) =>
      this.http
        .get<PlainGraphObject>(`${CONTENT_SERVICE}/data/query/${encodeURIComponent(params.id)}`)
        .pipe(
          map((answer) => {
            // An entity's reference entity, written out in full: its comments
            // hold UniProt's function. A number is one written already, none.
            const reference =
              'referenceEntity' in answer && typeof answer.referenceEntity === 'object'
                ? answer.referenceEntity
                : undefined;
            const summary = reference ? summaryOf(reference) : undefined;
            return summary ? firstSentences(summary.text, 1) : undefined;
          }),
          catchError(() => of(undefined))
        ),
  });
  protected readonly function = computed(() => this.functionOf.value());

  private readonly pathwaysOf = rxResource({
    params: () => ({ accession: this.accession(), species: this.species() }),
    stream: ({ params }) =>
      this.http
        .get<PlainPathway[]>(
          `${CONTENT_SERVICE}/data/mapping/UniProt/${encodeURIComponent(params.accession)}/pathways`,
          { params: params.species ? { species: params.species } : {} }
        )
        .pipe(
          map((answer) => (Array.isArray(answer) ? answer.length : undefined)),
          catchError(() => of(undefined))
        ),
  });
  protected readonly pathways = computed(() => this.pathwaysOf.value());
}
