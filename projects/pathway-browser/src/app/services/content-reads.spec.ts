import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { enhancedData, participatingPathways } from './content-reads';

// The reads both applications make, written once (spec 012 T029): what each
// asks the content service, and how it reads the answer.
describe('the shared content reads', () => {
  let http: HttpClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });
  afterEach(() => backend.verify());

  const enhanced = () =>
    backend.expectOne((request) => request.url.includes('/data/query/enhanced/v2/'));

  it('asks for disease data for anything but a reference entity, whatever was asked', () => {
    void firstValueFrom(enhancedData(http, 'R-HSA-1', { includeDisease: false }));
    const request = enhanced();
    expect(request.request.params.get('includeDisease')).toBe('true');
    request.flush({});
  });

  it("keeps what was asked for a reference entity's summary", () => {
    void firstValueFrom(enhancedData(http, 'UniProt:P04637', { includeDisease: false }));
    const request = enhanced();
    expect(request.request.params.get('includeDisease')).toBe('false');
    request.flush({});
  });

  it("does not change the caller's options", () => {
    const options = { includeDisease: false };
    void firstValueFrom(enhancedData(http, 'R-HSA-1', options));
    enhanced().flush({});
    expect(options).toEqual({ includeDisease: false });
  });

  it("resolves the answer's references", async () => {
    const answer = firstValueFrom(enhancedData(http, 'R-HSA-1'));
    enhanced().flush({
      '@id': '1',
      dbId: 1,
      hasEvent: [{ '@id': '2', dbId: 2 }, { '@ref': '2' }],
    });
    const resolved = (await answer) as unknown as { hasEvent: object[] };
    expect(resolved.hasEvent[1]).toBe(resolved.hasEvent[0]);
  });

  it('asks for no species when given none, and reads a 404 as no pathways', async () => {
    const pathways = firstValueFrom(participatingPathways(http, 'R-MMU-1', undefined));
    const request = backend.expectOne((one) =>
      one.url.includes('/data/pathways/low/entity/R-MMU-1')
    );
    expect(request.request.params.has('species')).toBe(false);
    request.flush('', { status: 404, statusText: 'Not Found' });
    await expect(pathways).resolves.toEqual([]);
  });

  it('passes any other failure on', async () => {
    const pathways = firstValueFrom(participatingPathways(http, 'R-HSA-1', '9606'));
    const request = backend.expectOne((one) =>
      one.url.includes('/data/pathways/low/entity/R-HSA-1')
    );
    expect(request.request.params.get('species')).toBe('9606');
    request.flush('', { status: 500, statusText: 'Server Error' });
    await expect(pathways).rejects.toMatchObject({ status: 500 });
  });
});
