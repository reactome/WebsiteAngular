import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { bestPdbStructures, chebiStructure } from './structure-requests';

// A failed request is not an answer of "none" (#321): ChEBI or PDBe being down
// is not a molecule without a structure.
describe("the structure viewer's requests", () => {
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

  const chebi = () => backend.expectOne((request) => request.url.includes('/chebi/'));
  const pdbe = () => backend.expectOne((request) => request.url.includes('/best_structures/'));

  it('shows a ChEBI structure it was given', async () => {
    const answer = firstValueFrom(chebiStructure(http, '15422'));
    chebi().flush('<svg/>');
    expect(await answer).toEqual({ svg: '<svg/>' });
  });

  it('says a ChEBI that failed failed, and logs it', async () => {
    const answer = firstValueFrom(chebiStructure(http, '15422'));
    chebi().flush('', { status: 503, statusText: 'Service Unavailable' });
    expect(await answer).toBe('failed');
    expect(logged).toHaveBeenCalled();
  });

  it('says a ChEBI that could not be reached at all failed', async () => {
    const answer = firstValueFrom(chebiStructure(http, '15422'));
    chebi().error(new ProgressEvent('error'));
    expect(await answer).toBe('failed');
  });

  it('calls a ChEBI 404 none, quietly', async () => {
    const answer = firstValueFrom(chebiStructure(http, '15422'));
    chebi().flush('', { status: 404, statusText: 'Not Found' });
    expect(await answer).toBe('none');
    expect(logged).not.toHaveBeenCalled();
  });

  it('logs a PDBe ranking that failed, and does without it', async () => {
    const answer = firstValueFrom(bestPdbStructures(http, 'P04637'));
    pdbe().flush('', { status: 500, statusText: 'Server Error' });
    expect(await answer).toBeUndefined();
    expect(logged).toHaveBeenCalled();
  });

  it('ranks by PDBe, and calls its 404 none, quietly', async () => {
    const ranked = firstValueFrom(bestPdbStructures(http, 'P04637'));
    pdbe().flush({ P04637: [{ pdb_id: '1tup' }, { pdb_id: '1TUP' }, { pdb_id: '2ocj' }] });
    expect(await ranked).toEqual(['1TUP', '2OCJ']);

    const none = firstValueFrom(bestPdbStructures(http, 'P04637'));
    pdbe().flush('', { status: 404, statusText: 'Not Found' });
    expect(await none).toBeUndefined();
    expect(logged).not.toHaveBeenCalled();
  });
});
