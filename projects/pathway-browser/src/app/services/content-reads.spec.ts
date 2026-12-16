import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { enhancedData, functionalStatus, participatingPathways } from './content-reads';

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

  // R-HSA-2769015's functional status (beta, 16 Dec 2026), its statuses
  // trimmed to what the read uses: #1424.
  const query = (dbId: number) =>
    backend.expectOne((request) => request.url.endsWith(`/data/query/${dbId}`));
  const status = (dbId: number, displayName: string) => ({
    dbId,
    displayName,
    className: 'FunctionalStatus',
    schemaClass: 'FunctionalStatus',
  });

  it('reads each functional status in full, keeping the name of one it cannot', async () => {
    const row = firstValueFrom(functionalStatus(http, 2775824));
    query(2775824).flush({
      dbId: 2775824,
      displayName: 'gain_of_function of NICD1 PEST Domain Mutants [cytosol]',
      functionalStatus: [
        status(2775827, 'gain_of_function via frameshift_truncation'),
        status(2775818, 'gain_of_function via stop_gained'),
      ],
      className: 'EntityFunctionalStatus',
      schemaClass: 'EntityFunctionalStatus',
    });
    query(2775827).flush({
      ...status(2775827, 'gain_of_function via frameshift_truncation'),
      functionalStatusType: {
        dbId: 2426108,
        displayName: 'gain_of_function',
        name: ['gain_of_function'],
        className: 'FunctionalStatusType',
        schemaClass: 'FunctionalStatusType',
      },
    });
    query(2775818).flush(null, { status: 404, statusText: 'Not Found' });
    expect((await row)?.statuses).toEqual([
      {
        dbId: 2775827,
        name: 'gain of function via frameshift truncation',
        type: { name: 'gain of function', synonyms: [] },
      },
      { dbId: 2775818, name: 'gain of function via stop gained' },
    ]);
  });
});
