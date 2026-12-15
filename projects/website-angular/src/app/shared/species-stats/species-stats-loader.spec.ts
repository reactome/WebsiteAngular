import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadInferenceReport } from './species-stats-loader';

const FOLDER = 'https://download.example/99/stats';
const URL = `${FOLDER}/report_ortho_inference.txt`;

describe('loadInferenceReport', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.restoreAllMocks();
  });

  const load = () => loadInferenceReport(TestBed.inject(HttpClient), FOLDER);

  it("reads the release's report", async () => {
    const report = load();
    TestBed.inject(HttpTestingController)
      .expectOne(URL)
      .flush(
        '#Inferred reactions report for v99\nhsap to mmus:\t8939 out of 11170 eligible reactions (80.03%)\n'
      );
    expect(await report).toEqual(new Map([['Mus musculus', 11170]]));
  });

  // The download site answers 403 for a file it does not have (releases up to 99).
  it('is null, with a warning and no error, when the release has none', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const report = load();
    TestBed.inject(HttpTestingController)
      .expectOne(URL)
      .flush('<Error/>', { status: 403, statusText: 'Forbidden' });
    expect(await report).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('is null, with a warning, when no line can be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const report = load();
    TestBed.inject(HttpTestingController).expectOne(URL).flush('not a report');
    expect(await report).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });
});
