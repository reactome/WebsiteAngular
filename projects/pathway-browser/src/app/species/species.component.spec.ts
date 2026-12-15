import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SpeciesComponent } from './species.component';
import { SpeciesService } from '../services/species.service';
import { DataStateService } from '../services/data-state.service';
import { UrlStateService } from '../services/url-state.service';
import { IconService } from '../services/icon.service';
import { ListedSpecies } from '../model/graph/species.model';

// #1387's review: the message that a species' pathways could not be looked up
// was cleared only by another species click, so it stayed on screen after the
// reader went on to another pathway, about a lookup that pathway never had.
describe('the species switch', () => {
  function make() {
    TestBed.configureTestingModule({
      providers: [
        { provide: SpeciesService, useValue: {} },
        { provide: DataStateService, useValue: {} },
        { provide: UrlStateService, useValue: {} },
        { provide: IconService, useValue: { getSpeciesIcons: () => [] } },
      ],
    });
    // The class only: no template, which this runner does not compile.
    const component = TestBed.runInInjectionContext(() => new SpeciesComponent());
    component.pathwayId.set('R-HSA-1');
    TestBed.tick();
    return component;
  }
  const mouse: ListedSpecies = {
    dbId: 48892,
    className: 'Species',
    schemaClass: 'Species',
    displayName: 'Mus musculus',
    name: ['Mus musculus'],
    taxId: '10090',
    abbreviation: 'MMU',
    shortName: 'M. musculus',
  };

  it('drops the failed lookup when the pathway changes', () => {
    const component = make();
    component.failedSpecies.set(mouse);
    component.pathwayId.set('R-HSA-2');
    TestBed.tick();
    expect(component.failedSpecies()).toBeNull();
  });

  it('keeps it while the reader stays on the pathway', () => {
    const component = make();
    component.failedSpecies.set(mouse);
    TestBed.tick();
    expect(component.failedSpecies()).toBe(mouse);
  });
});
