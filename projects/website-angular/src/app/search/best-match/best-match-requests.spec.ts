import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { functionOf, pathwayCountOf } from './best-match-requests';

// #321: the best match's extras read every failure as "none".
describe("the best match's extras", () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    backend.verify();
    vi.restoreAllMocks();
  });

  const entity = () => backend.expectOne((r) => r.url.endsWith('/data/query/R-HSA-69488'));
  const pathways = () => backend.expectOne((r) => r.url.endsWith('/UniProt/P04637/pathways'));

  it('counts the pathways', async () => {
    const count = firstValueFrom(pathwayCountOf(http, 'P04637', 'Homo sapiens'));
    pathways().flush([{}, {}]);
    expect(await count).toBe(2);
  });

  it('logs a function and a count that failed, and does without them', async () => {
    const text = firstValueFrom(functionOf(http, 'R-HSA-69488'));
    entity().flush('', { status: 503, statusText: 'Service Unavailable' });
    const count = firstValueFrom(pathwayCountOf(http, 'P04637', undefined));
    pathways().flush('', { status: 500, statusText: 'Server Error' });
    expect(await text).toBeUndefined();
    expect(await count).toBeUndefined();
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it('calls a 404 none, quietly', async () => {
    const text = firstValueFrom(functionOf(http, 'R-HSA-69488'));
    entity().flush('', { status: 404, statusText: 'Not Found' });
    const count = firstValueFrom(pathwayCountOf(http, 'P04637', undefined));
    pathways().flush('', { status: 404, statusText: 'Not Found' });
    expect(await text).toBeUndefined();
    expect(await count).toBeUndefined();
    expect(logged).not.toHaveBeenCalled();
  });
});
