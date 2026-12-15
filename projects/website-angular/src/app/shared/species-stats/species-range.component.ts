import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { StatsService } from '../../../services/stats.service';
import { loadInferenceReport, loadSpeciesCounts } from './species-stats-loader';
import { hasBreakdown, inferredRange, percentText } from './species-stats-data';

/**
 * The range of the inferred species' share of human reactions, in a sentence
 * (#1384): "63.9% for <i>Mus musculus</i> to 5.9% for <i>Plasmodium
 * falciparum</i>", from the release's statistics, as the inferred-events
 * page's table (`<reactome-species-stats view="inferred">`) counts them: of
 * each species' eligible reactions when the release has the inferred/curated
 * counts and its inference report, of the most reactions otherwise. It was
 * written into the page by hand, and outlived the release it was true of.
 *
 * Content pages write it inline, around the words to show while the numbers
 * load or if they cannot be read:
 *
 *     <reactome-species-range>81.1% for the laboratory mouse to …</reactome-species-range>
 */
@Component({
  selector: 'app-species-range',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (range(); as ends) {
      {{ ends.highest }} for <i>{{ ends.highestSpecies }}</i> to {{ ends.lowest }} for
      <i>{{ ends.lowestSpecies }}</i>
    } @else {
      <ng-content />
    }`,
})
export class SpeciesRangeComponent {
  private readonly http = inject(HttpClient);
  private readonly statsService = inject(StatsService);

  private readonly release = resource({
    loader: async () => {
      const [release, base] = await Promise.all([
        this.statsService.getVersion(),
        this.statsService.getDownloadBaseUrl(),
      ]);
      const folder = `${base}/${release}/stats`;
      const rows = await loadSpeciesCounts(this.http, folder);
      const report = hasBreakdown(rows) ? await loadInferenceReport(this.http, folder) : null;
      return inferredRange(rows, report);
    },
  });

  protected readonly range = computed(() => {
    const ends = this.release.hasValue() ? this.release.value() : undefined;
    return ends
      ? {
          highest: percentText(ends.highest.percent),
          highestSpecies: ends.highest.species,
          lowest: percentText(ends.lowest.percent),
          lowestSpecies: ends.lowest.species,
        }
      : undefined;
  });
}
