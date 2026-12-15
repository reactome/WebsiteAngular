import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import type { DatabaseObject } from '../../model/graph/database-object.model';
import type { JsogObject } from '../../utils/JSOGDeserializer';
import { componentRefOf, moleculesOf, participantsOf } from './molecules-of';

// #762: the entity popup's Molecules tab read the enhanced query plain, where
// an object the answer has already written comes again as its bare dbId -- and
// dropped those, so a component written elsewhere first went missing. Asked
// with includeRef, it comes as {"@ref": …}, which moleculesOf resolves.

const answer = (fields: object) => fields as unknown as JsogObject<DatabaseObject>;

describe("the entity popup's molecules", () => {
  it('lists a component the answer wrote earlier, resolved from its reference', () => {
    const molecules = moleculesOf(
      answer({
        '@id': '1',
        dbId: 100,
        stId: 'R-HSA-100',
        displayName: 'A complex',
        schemaClass: 'Complex',
        // Written here first...
        positivelyRegulates: [
          {
            '@id': '2',
            dbId: 200,
            stId: 'R-HSA-200',
            displayName: 'TP53',
            schemaClass: 'EntityWithAccessionedSequence',
          },
        ],
        // ...so the components list refers back to it.
        hasComponent: [
          { '@ref': '2' },
          {
            '@id': '3',
            dbId: 300,
            stId: 'R-HSA-300',
            displayName: 'ATP',
            schemaClass: 'SimpleEntity',
          },
        ],
      })
    );
    expect(molecules.map((m) => [m.stId, m.displayName, m.schemaClass])).toEqual([
      ['R-HSA-200', 'TP53', 'EntityWithAccessionedSequence'],
      ['R-HSA-300', 'ATP', 'SimpleEntity'],
    ]);
  });

  it('lists a component a complex holds several copies of once', () => {
    // The answer's flatten view repeats a component once per copy: the first
    // written in full, the rest references to it (TP53 Tetramer, R-HSA-3209194).
    const molecules = moleculesOf(
      answer({
        '@id': '1',
        dbId: 3209194,
        schemaClass: 'Complex',
        hasComponent: [
          { '@id': '2', dbId: 69488, stId: 'R-HSA-69488', displayName: 'TP53' },
          { '@ref': '2' },
          { '@ref': '2' },
          { '@ref': '2' },
        ],
      })
    );
    expect(molecules.map((m) => m.displayName)).toEqual(['TP53']);
  });

  it('lists members and candidates as well as components', () => {
    const molecules = moleculesOf(
      answer({
        '@id': '1',
        dbId: 100,
        schemaClass: 'CandidateSet',
        hasMember: [{ '@id': '2', dbId: 200, displayName: 'One' }],
        hasCandidate: [{ '@id': '3', dbId: 300, displayName: 'Two' }],
      })
    );
    expect(molecules.map((m) => m.displayName)).toEqual(['One', 'Two']);
  });

  it('lists the entity itself when it has none, so the tab is never blank', () => {
    const molecules = moleculesOf(
      answer({ '@id': '1', dbId: 100, displayName: 'ATP', schemaClass: 'SimpleEntity' })
    );
    expect(molecules.map((m) => m.displayName)).toEqual(['ATP']);
  });
});

// #321: a lookup that failed read as an answer. A protein whose reference could
// not be fetched was listed under Others, and one whose participants could not
// be fetched carried no marker, as if the analysis had not been asked.
describe("the entity popup's per-molecule lookups", () => {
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

  const reference = () => backend.expectOne((r) => r.url.endsWith('/data/query/R-HSA-200'));
  const participants = () =>
    backend.expectOne((r) => r.url.endsWith('/data/participants/R-HSA-200/referenceEntities'));

  it("reads a molecule's reference", async () => {
    const answer = firstValueFrom(componentRefOf(http, 'R-HSA-200'));
    reference().flush({
      schemaClass: 'EntityWithAccessionedSequence',
      referenceEntity: { schemaClass: 'ReferenceGeneProduct', identifier: 'P04637' },
    });
    expect(await answer).toEqual([
      'R-HSA-200',
      { schemaClass: 'ReferenceGeneProduct', ids: ['P04637'] },
    ]);
  });

  it('marks a reference that could not be loaded as failed, and logs it', async () => {
    const answer = firstValueFrom(componentRefOf(http, 'R-HSA-200'));
    reference().flush('', { status: 503, statusText: 'Service Unavailable' });
    expect(await answer).toEqual(['R-HSA-200', { failed: true }]);
    expect(logged).toHaveBeenCalled();
  });

  it('calls a 404 for a reference none, quietly', async () => {
    const answer = firstValueFrom(componentRefOf(http, 'R-HSA-200'));
    reference().flush('', { status: 404, statusText: 'Not Found' });
    expect(await answer).toEqual(['R-HSA-200', {}]);
    expect(logged).not.toHaveBeenCalled();
  });

  it('marks participants that could not be loaded as failed, not as none', async () => {
    const answer = firstValueFrom(participantsOf(http, 'R-HSA-200'));
    participants().error(new ProgressEvent('error'));
    expect(await answer).toEqual(['R-HSA-200', 'failed']);
    expect(logged).toHaveBeenCalled();
  });

  it('calls a 404 for participants none, quietly', async () => {
    const answer = firstValueFrom(participantsOf(http, 'R-HSA-200'));
    participants().flush('', { status: 404, statusText: 'Not Found' });
    expect(await answer).toEqual(['R-HSA-200', []]);
    expect(logged).not.toHaveBeenCalled();
  });
});
