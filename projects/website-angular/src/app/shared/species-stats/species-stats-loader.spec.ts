import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadInferenceReport, loadSpeciesCounts } from './species-stats-loader';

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

describe('the files the chart and the range sentence share', () => {
  const COUNTS = `${FOLDER}/ordered_release_stats.tsv`;
  const TSV =
    'SPECIES\tPROTEINS\tISOFORMS\tCOMPLEXES\tREACTIONS\tPATHWAYS\nMus musculus\t1\t0\t1\t1\t1\n';

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('asks for the statistics file once for both', async () => {
    const http = TestBed.inject(HttpClient);
    const first = loadSpeciesCounts(http, FOLDER);
    const second = loadSpeciesCounts(http, FOLDER);
    TestBed.inject(HttpTestingController).expectOne(COUNTS).flush(TSV);
    expect((await first).map((row) => row.species)).toEqual(['Mus musculus']);
    expect(await second).toEqual(await first);
  });

  it('asks again for a report that arrived but could not be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const http = TestBed.inject(HttpClient);
    const unread = loadInferenceReport(http, FOLDER);
    TestBed.inject(HttpTestingController).expectOne(URL).flush('<html>a proxy error</html>');
    expect(await unread).toBeNull();
    const again = loadInferenceReport(http, FOLDER);
    TestBed.inject(HttpTestingController)
      .expectOne(URL)
      .flush('hsap to mmus:\t8939 out of 11170 eligible reactions (80.03%)\n');
    expect(await again).toEqual(new Map([['Mus musculus', 11170]]));
    warn.mockRestore();
  });

  it('asks again after a failure, so "Try again" can work', async () => {
    const http = TestBed.inject(HttpClient);
    const failed = loadSpeciesCounts(http, FOLDER);
    TestBed.inject(HttpTestingController)
      .expectOne(COUNTS)
      .flush('down', { status: 503, statusText: 'Service Unavailable' });
    await expect(failed).rejects.toBeTruthy();
    const again = loadSpeciesCounts(http, FOLDER);
    TestBed.inject(HttpTestingController).expectOne(COUNTS).flush(TSV);
    expect(await again).toHaveLength(1);
  });
});
