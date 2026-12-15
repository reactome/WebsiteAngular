import { Component, effect, input, model, inject, signal, untracked } from '@angular/core';
import { ListedSpecies } from '../model/graph/species.model';
import { SpeciesService } from '../services/species.service';
import { UntilDestroy } from '@ngneat/until-destroy';
import { DataStateService } from '../services/data-state.service';
import { isDefined } from '../services/utils';
import { UrlStateService } from '../services/url-state.service';
import { MatSelectionList, MatListOption } from '@angular/material/list';
import { MatIcon } from '@angular/material/icon';
import { IconService } from '../services/icon.service';
import { StateMessageComponent } from '../../../../website-angular/src/app/shared/state-message/state-message.component';

@Component({
  selector: 'cr-species',
  templateUrl: './species.component.html',
  styleUrls: ['./species.component.scss'],
  standalone: true,
  imports: [MatSelectionList, MatListOption, MatIcon, StateMessageComponent],
})
@UntilDestroy()
export class SpeciesComponent {
  speciesService = inject(SpeciesService);
  private dataState = inject(DataStateService);
  private state = inject(UrlStateService);
  private iconService = inject(IconService);

  readonly pathwayId = model.required<string>();
  readonly visibility = input({
    species: false,
    interactor: false,
  });

  private readonly availableSpeciesIcons = new Set<string>();

  constructor() {
    this.availableSpeciesIcons = new Set(
      this.iconService.getSpeciesIcons().map((icon) => icon.name)
    );
    // The message is about this pathway's equivalents: another pathway has
    // none failed yet, so the message goes with the pathway it was about.
    effect(() => {
      this.pathwayId();
      untracked(() => this.failedSpecies.set(null));
    });
  }

  /**
   * The species whose equivalent pathways could not be looked up. The browser
   * stays where it is and says so, rather than opening that species with no
   * pathway as if this one had no equivalent there (#321).
   */
  readonly failedSpecies = signal<ListedSpecies | null>(null);

  onSpeciesChange(newSpecies: ListedSpecies) {
    const previous = this.speciesService.currentSpecies();
    const asked = this.pathwayId();
    this.failedSpecies.set(null);
    this.speciesService.currentSpecies.set(newSpecies);

    this.speciesService
      .getClosestOrthologPathwayWithSelect(
        this.state.select(),
        [
          ...(this.dataState.currentPathway()?.ancestors || []),
          this.dataState.currentPathway(),
        ].filter(isDefined),
        newSpecies
      )
      .subscribe({
        next: ({ pathway, map }) => {
          this.speciesService.updateQueryParams(map, pathway);
          this.visibility().species = false;
        },
        error: () => {
          this.speciesService.currentSpecies.set(previous);
          // A lookup that fails after the reader has moved on was about a
          // pathway no longer shown.
          if (this.pathwayId() === asked) this.failedSpecies.set(newSpecies);
        },
      });
  }

  getSpeciesIconName(species: ListedSpecies): string {
    const normalizedTaxId = (species.taxId || '').replace(/\D/g, '');
    return this.availableSpeciesIcons.has(normalizedTaxId)
      ? normalizedTaxId
      : this.speciesService.defaultSpecies.taxId;
  }
}
