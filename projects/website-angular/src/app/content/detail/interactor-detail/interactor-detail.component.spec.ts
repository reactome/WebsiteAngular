import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { InteractorDetailComponent } from './interactor-detail.component';

// #321: the page's extras -- the search's summary and UniProt's synonyms --
// read every failure as "none", so a failure could not be told from an
// accession with nothing to add.
describe("the interactor page's extras", () => {
  let component: InteractorDetailComponent;
  let backend: HttpTestingController;
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ acc: 'P38398' }) } },
        },
      ],
    });
    // The class only: no template, which this runner does not compile.
    component = TestBed.runInInjectionContext(() => new InteractorDetailComponent());
    backend = TestBed.inject(HttpTestingController);
    logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    component.ngOnInit();
  });
  afterEach(() => {
    backend.verify();
    vi.restoreAllMocks();
  });

  const interactions = () => backend.expectOne((r) => r.url.endsWith('/withEntities'));
  const search = () => backend.expectOne((r) => r.url.endsWith('/search/query'));
  const uniprot = () => backend.expectOne((r) => r.url.includes('rest.uniprot.org'));

  it('logs a summary and synonyms that failed, and still shows the interactions', () => {
    interactions().flush([]);
    search().flush('', { status: 503, statusText: 'Service Unavailable' });
    uniprot().flush('', { status: 500, statusText: 'Server Error' });
    expect(component.failure()).toBeUndefined();
    expect(component.displayName()).toBe('UniProt:P38398');
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it('says nothing of a search that found nothing, or an accession UniProt does not know', () => {
    interactions().flush([]);
    search().flush('', { status: 404, statusText: 'Not Found' });
    uniprot().flush('', { status: 404, statusText: 'Not Found' });
    expect(component.failure()).toBeUndefined();
    expect(logged).not.toHaveBeenCalled();
  });

  it("says nothing of an accession that is not UniProt's, which UniProt refuses", () => {
    interactions().flush([]);
    search().flush('', { status: 404, statusText: 'Not Found' });
    uniprot().flush('', { status: 400, statusText: 'Bad Request' });
    expect(component.failure()).toBeUndefined();
    expect(logged).not.toHaveBeenCalled();
  });
});
