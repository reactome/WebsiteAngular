import { Component, computed, input, linkedSignal, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { pathWords } from './path-words';

/**
 * What an address that is not a page shows (contracts/messages.md of spec
 * 038): it says so, offers a search filled from the address's words, the way
 * on, and the previous site's copy of the page while pages move across. Shown
 * by the content pages for one they do not have, and by the `/404` route,
 * which has no address to name.
 */
@Component({
  selector: 'app-page-not-found',
  imports: [RouterLink],
  templateUrl: './page-not-found.component.html',
  styleUrl: './page-not-found.component.scss',
})
export class PageNotFoundComponent {
  private router = inject(Router);

  /** The address asked for, without its leading slash; empty on the `/404` route. */
  readonly path = input('');

  /** What the search box holds: the address's words until the reader types. */
  readonly query = linkedSignal(() => pathWords(this.path()));

  /** The previous site's copy of the page. */
  readonly legacyUrl = computed(() => `https://reactome.org/${this.path()}`);

  onInput(event: Event): void {
    if (event.target instanceof HTMLInputElement) this.query.set(event.target.value);
  }

  search(event: SubmitEvent): void {
    event.preventDefault();
    const q = this.query().trim();
    void this.router.navigate(['/content/query'], q ? { queryParams: { q } } : {});
  }
}
