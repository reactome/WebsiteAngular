import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom, of } from 'rxjs';
import { DiagramService } from './diagram.service';
import { GeneralService } from './general.service';
import type { Diagram } from '../model/diagram.model';
import type * as Graph from '../model/graph.model';

const disease = () =>
  ({ stableId: 'R-HSA-9675136', forNormalDraw: false, shadows: [] }) as unknown as Diagram;
const graph = () => ({ nodes: [], edges: [] }) as unknown as Graph.Data;

// #321: a disease diagram whose normal pathway failed to load was drawn
// without its comparison, and nothing anywhere said a request had failed.
describe("a disease diagram's normal pathway", () => {
  let service: DiagramService;
  let backend: HttpTestingController;
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: GeneralService, useValue: { download$: of('/download') } },
      ],
    });
    service = TestBed.inject(DiagramService);
    backend = TestBed.inject(HttpTestingController);
    logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    backend.verify();
    vi.restoreAllMocks();
  });

  const normal = () => backend.expectOne((r) => r.url.endsWith('/R-HSA-9675136/normalPathway'));

  it('still draws the disease diagram when the normal pathway fails, and logs it', async () => {
    const drawn = firstValueFrom(service.withNormalPathway('/download', disease(), graph()));
    normal().flush('', { status: 503, statusText: 'Service Unavailable' });
    expect((await drawn).diagram.stableId).toBe('R-HSA-9675136');
    expect(logged).toHaveBeenCalled();
  });

  it('says nothing of a disease pathway with no normal one (404)', async () => {
    const drawn = firstValueFrom(service.withNormalPathway('/download', disease(), graph()));
    normal().flush('', { status: 404, statusText: 'Not Found' });
    expect((await drawn).diagram.stableId).toBe('R-HSA-9675136');
    expect(logged).not.toHaveBeenCalled();
  });
});
