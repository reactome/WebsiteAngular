import { beforeEach, describe, expect, it } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { CONTENT_SERVICE } from '../../environments/environment';
import { DataStateService } from './data-state.service';
import { SpeciesService } from './species.service';
import { UrlStateService } from './url-state.service';

// The species overview's flag: /search/overview/flag, the name it has had
// since Fireworks was retired (24 Dec 2026). Java's /search/fireworks/flag is
// gone, with no alias, so a call of the old name finds nothing.
describe('flagging across the species overview', () => {
  let service: DataStateService;
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: UrlStateService,
          useValue: {
            pathwayId: signal(null),
            path: signal([]),
            select: signal(null),
            summariseDisease: signal(false),
            flag: signal([]),
            flagInteractors: signal(false),
          },
        },
        {
          provide: SpeciesService,
          useValue: { currentSpecies: signal({ displayName: 'Homo sapiens' }) },
        },
      ],
    });
    service = TestBed.inject(DataStateService);
    backend = TestBed.inject(HttpTestingController);
  });

  it('asks /search/overview/flag, with the query and species alone', async () => {
    const answer = firstValueFrom(service.getReacfoamFlagging('KNTC1', 'Mus musculus'));
    const request = backend.expectOne((r) => r.url.endsWith('/flag'));
    expect([request.request.url, request.request.params.toString()]).toEqual([
      `${CONTENT_SERVICE}/search/overview/flag`,
      'query=KNTC1&species=Mus%20musculus',
    ]);
    request.flush({ llps: ['R-MMU-1'], interactsWith: ['R-MMU-2'] });
    expect(await answer).toEqual({ matches: ['R-MMU-1'], interactsWith: ['R-MMU-2'] });
  });
});
