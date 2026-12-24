import { beforeEach, describe, expect, it } from 'vitest';
import { ChangeDetectorRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CONTENT_SERVICE } from '../../../environments/environment';
import { IconService } from '../../services/icon.service';
import { SpeciesService } from '../../services/species.service';
import { UrlStateService } from '../../services/url-state.service';
import { SearchComponent } from './search.component';

// The "all pathways" search: /search/overview, the name it has had since
// Fireworks was retired (24 Dec 2026). Java's /search/fireworks is gone, with
// no alias, so a call of the old name finds nothing.
describe('the search of all pathways', () => {
  let search: SearchComponent;
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ChangeDetectorRef, useValue: { markForCheck: () => undefined } },
        { provide: IconService, useValue: {} },
        {
          provide: UrlStateService,
          useValue: { pathwayId: signal('R-HSA-1'), select: signal(null) },
        },
        {
          provide: SpeciesService,
          useValue: { currentSpecies: signal({ displayName: 'Homo sapiens' }) },
        },
      ],
    });
    search = TestBed.runInInjectionContext(() => new SearchComponent());
    backend = TestBed.inject(HttpTestingController);
  });

  it('asks /search/overview, for its results and its close name matches', () => {
    // A name with a variant's change in it, which also asks for close matches.
    search.searchParams.set({ query: 'p-6Y-EGFR A289T', species: 'Homo sapiens' });
    TestBed.tick();
    const asked = backend
      .match((r) => r.url.startsWith(`${CONTENT_SERVICE}/search/`))
      .map((r) => r.request.url)
      .filter((url) => !url.includes('/search/diagram/'));
    expect(asked.length).toBeGreaterThanOrEqual(2);
    expect(new Set(asked)).toEqual(new Set([`${CONTENT_SERVICE}/search/overview`]));
  });
});
