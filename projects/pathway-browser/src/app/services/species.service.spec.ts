import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { SpeciesService } from './species.service';
import { UrlStateService } from './url-state.service';
import type { Event } from '../model/graph/event/event.model';
import type { Species } from '../model/graph/species.model';

const MOUSE = { dbId: 48892, displayName: 'Mus musculus' } as Species;
const ancestors = [{ stId: 'R-HSA-1640170' }, { stId: 'R-HSA-69278' }] as Event[];

// #321: a species switch whose ortholog lookup failed opened the new species
// with no pathway, as if the one on screen had no equivalent there.
describe('switching species', () => {
  let service: SpeciesService;
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: UrlStateService, useValue: { pathwayId: signal(undefined) } },
      ],
    });
    service = TestBed.inject(SpeciesService);
    backend = TestBed.inject(HttpTestingController);
  });
  afterEach(() => backend.match(() => true));

  const orthologies = () =>
    backend.expectOne((r) => r.url.includes(`/data/orthologies/ids/species/${MOUSE.dbId}`));

  it('finds the closest equivalent pathway', async () => {
    const answer = firstValueFrom(
      service.getClosestOrthologPathwayWithSelect(null, [...ancestors], MOUSE)
    );
    orthologies().flush({ 'R-HSA-1640170': { stId: 'R-MMU-1640170' } });
    expect((await answer).pathway).toBe('R-MMU-1640170');
  });

  it('calls a 404 no equivalent', async () => {
    const answer = firstValueFrom(
      service.getClosestOrthologPathwayWithSelect(null, [...ancestors], MOUSE)
    );
    orthologies().flush('', { status: 404, statusText: 'Not Found' });
    expect((await answer).pathway).toBeUndefined();
  });

  it('fails when the lookup fails, rather than finding no equivalent', async () => {
    const answer = firstValueFrom(
      service.getClosestOrthologPathwayWithSelect(null, [...ancestors], MOUSE)
    );
    orthologies().flush('', { status: 503, statusText: 'Service Unavailable' });
    await expect(answer).rejects.toMatchObject({ status: 503 });
  });
});
