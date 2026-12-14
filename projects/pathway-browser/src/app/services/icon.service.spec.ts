import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { IconService, iconArtworkBase, iconPngUrl } from './icon.service';

// The icon for an identifier is the first Icon hit of a search, and a search
// that finds nothing is an answer: no icon, not an error.
describe('IconService.fetchIcon', () => {
  let service: IconService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(IconService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify({ ignoreCancelled: true }));

  const search = () => http.expectOne((request) => request.url.includes('/search/query'));

  // An icon as the search writes one (projects/contract/search.ts).
  const iconEntry = (stId: string, name: string) => ({
    dbId: stId.replace(/\D/g, ''),
    stId,
    id: stId,
    name,
    type: 'Icon',
    exactType: 'Icon',
    icon: true,
    hasReferenceEntity: false,
    hasEHLD: false,
  });

  it('gives no icon when the search has no result groups at all', async () => {
    const icon = firstValueFrom(service.fetchIcon('XYZZY1'));
    search().flush({ results: [] });
    await expect(icon).resolves.toBeNull();
    expect(service.currentIcon()).toBeUndefined();
  });

  it('gives no icon when the first group is not icons', async () => {
    const icon = firstValueFrom(service.fetchIcon('TP53'));
    search().flush({ results: [{ typeName: 'Protein', entries: [{ stId: 'R-HSA-1' }] }] });
    await expect(icon).resolves.toBeNull();
  });

  const version = () => http.expectOne((request) => request.url.endsWith('/data/database/version'));
  /** Effects run, and what they started has settled. */
  const settle = async () => {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  };

  it('loads the first icon found, from the release the site serves', async () => {
    const icon = firstValueFrom(service.fetchIcon('CSK'));
    search().flush({
      results: [{ typeName: 'Icon', entries: [iconEntry('R-ICO-013624', 'CSK')] }],
    });
    await settle();
    version().flush(98);
    await settle();
    http.expectOne('https://download.reactome.org/98/icons/svg/R-ICO-013624.svg').flush('<svg/>');
    await expect(icon).resolves.toBe('<svg/>');
    expect(service.currentIcon()?.stId).toBe('R-ICO-013624');
  });

  // Until the release is known the icon used to come from another
  // deployment's host, which answered for its own release, not this site's.
  it('asks for no icon until the release is known, and no other host meanwhile', async () => {
    const icon = firstValueFrom(service.fetchIcon('CSK'));
    search().flush({
      results: [{ typeName: 'Icon', entries: [iconEntry('R-ICO-013624', 'CSK')] }],
    });
    await settle();
    expect(http.match((request) => request.url.includes('R-ICO-013624'))).toEqual([]);
    version().flush(98);
    await settle();
    http.expectOne((request) => request.url.includes('R-ICO-013624')).flush('<svg/>');
    await expect(icon).resolves.toBe('<svg/>');
  });

  it('gives no icon, rather than waiting for good, when the release cannot be read', async () => {
    const icon = firstValueFrom(service.fetchIcon('CSK'));
    search().flush({
      results: [{ typeName: 'Icon', entries: [iconEntry('R-ICO-013624', 'CSK')] }],
    });
    await settle();
    version().flush('', { status: 500, statusText: 'Server Error' });
    await settle();
    // The fallback the site asks when its own content service cannot say.
    http
      .match(() => true)
      .forEach((request) => request.flush('', { status: 500, statusText: 'x' }));
    await settle();
    await expect(icon).resolves.toBeNull();
  });

  it('gives no icon for a deleted one, though its group is named Icon', async () => {
    // The indexer never deletes an icon; this holds the check that makes the
    // entry the contract's icon kind, should a deleted one ever be indexed.
    const icon = firstValueFrom(service.fetchIcon('CSK'));
    search().flush({
      results: [
        { typeName: 'Icon', entries: [{ ...iconEntry('R-ICO-013624', 'CSK'), deleted: true }] },
      ],
    });
    await expect(icon).resolves.toBeNull();
    expect(service.currentIcon()).toBeUndefined();
  });
});

describe('where an icon comes from', () => {
  it('is the release’s files once the release is known, and nowhere before', () => {
    expect(iconArtworkBase(undefined)).toBeNull();
    expect(iconArtworkBase(98)).toBe('https://download.reactome.org/98/icons/svg');
  });

  // The release publishes no PNG: the render service draws it from the SVG.
  it('takes an icon’s PNG from the render service', () => {
    expect(iconPngUrl('R-ICO-013624')).toMatch(/\/RenderService\/render\/icon\/R-ICO-013624\.png$/);
  });
});

// Every kind of entity the trees and lists show needs an icon of its own name:
// a missing one falls back to "?", which mat-icon cannot find, and logs an
// error for every row (an RNA drug in R-HSA-9845192's participants did).
describe('IconService.getIconDetails', () => {
  it('has an icon for every kind of drug', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const service = TestBed.inject(IconService);
    for (const schemaClass of ['ChemicalDrug', 'ProteinDrug', 'RNADrug']) {
      const icon = service.getIconDetails({ dbId: 1, displayName: 'x', schemaClass });
      expect(icon.name, schemaClass).not.toBe('?');
    }
  });

  // And each one's artwork has to exist, or mat-icon fetches a 404.
  it('has artwork for every icon', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const icons = TestBed.inject(IconService).reactomeSubjectIcons;
    const folder = join(
      process.cwd(),
      'projects/pathway-browser/src/assets/icons/reactome-subject'
    );
    for (const [key, icon] of Object.entries(icons)) {
      expect(existsSync(join(folder, `${icon.route}.svg`)), `${key}: ${icon.route}.svg`).toBe(true);
    }
  });
});
