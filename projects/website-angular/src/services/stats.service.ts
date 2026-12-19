import { computed, Injectable, Injector, inject, PLATFORM_ID } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { isPlatformBrowser } from '@angular/common';
import { toObservable } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { EMPTY, Observable, map, timeout, filter, firstValueFrom, take } from 'rxjs';
import { APP_CONFIG } from '../config/config'; // NEW import
import { releaseLiveSaid, shownReleaseDate } from '../utils/release-date';
import { GeneralService } from 'projects/pathway-browser/src/app/services/general.service';
import { CONTENT_SERVICE, IS_CURATOR } from 'projects/pathway-browser/src/environments/environment';
import type { DBInfo } from '../../../contract/graph-core.ts';
import type { Ref } from '../../../contract/graph.ts';

export interface ReactomeStats {
  pathways: number;
  reactions: number;
  proteins: number;
  smallMolecules: number;
  drugs: number;
  references: number;
}

interface RawStatItem {
  name: string;
  value: string;
}

@Injectable({
  providedIn: 'root',
})
export class StatsService {
  private http = inject(HttpClient);
  private platformId = inject(PLATFORM_ID);
  private generalService = inject(GeneralService);
  private isBrowser = isPlatformBrowser(this.platformId);
  private injector = inject(Injector);

  /**
   * The release the site is serving, as a signal, or '' until the database says.
   *
   * Deliberately without a hardcoded fallback. A build-time constant goes stale
   * the moment a release ships, and a page that states "Current Release: V96"
   * while serving 97 is worse than one that states nothing for a moment: the
   * wrong number looks just as authoritative as the right one, and every file
   * link built from it points at the previous release.
   */
  readonly versionNow = computed(() => this.generalService.current()?.toString() ?? '');

  /**
   * The release, once the database has answered. For callers that cannot wait on
   * a signal -- a URL built before it resolves is a URL to nowhere.
   */
  async getVersion(): Promise<string> {
    return (await this.versionSettled).toString();
  }

  /**
   * The version once it is known, its request's error once that has failed, or
   * undefined while neither: idle (the curation graph), loading, or asking
   * again after a failure. The error is wrapped, not tested with instanceof:
   * a resource hands back an HttpErrorResponse as it is, and that is no Error.
   */
  private readonly versionOutcome = computed(
    (): { version: number } | { failure: unknown } | undefined => {
      const version = this.generalService.version;
      switch (version.status()) {
        case 'resolved':
        case 'local': {
          const value = version.value();
          return value ? { version: value } : undefined;
        }
        case 'error':
          return { failure: version.error() };
        default:
          return undefined;
      }
    }
  );

  // Rejects when the version request fails, rather than going on waiting, so
  // callers can say so rather than wait for a number that is not coming.
  private versionSettled: Promise<number> = this.settleVersion();

  private settleVersion(): Promise<number> {
    return firstValueFrom(
      toObservable(this.versionOutcome, { injector: this.injector }).pipe(
        filter((outcome) => outcome !== undefined),
        take(1)
      )
    ).then((outcome) => {
      if ('failure' in outcome) throw outcome.failure;
      return outcome.version;
    });
  }

  /**
   * Asks the database for the version again after its request failed, so a
   * reader's Try again can succeed; otherwise does nothing. The release's date
   * comes from the same database, and is asked for again with it.
   */
  retryVersion(): void {
    if (this.info.status() === 'error') this.info.reload();
    const version = this.generalService.version;
    if (version.status() !== 'error') return;
    version.reload();
    this.versionSettled = this.settleVersion();
  }

  /**
   * Display text for the current database version, already prefixed, or '' until
   * the database says.
   *
   * The curation graph is not a release and has no release number to show, so it
   * is named instead of numbered. Everywhere else this tracks `versionNow`, and
   * so inherits its refusal to guess: no build-time fallback, nothing shown
   * until the answer lands.
   */
  readonly versionLabel = computed(() => {
    if (IS_CURATOR) return 'curator';
    const version = this.versionNow();
    return version ? `V${version}` : '';
  });

  /**
   * The release's date, as the database records it (its DBInfo), or undefined
   * until it answers -- and on the curation graph, which is not a release. From
   * the same database as the version, so the two cannot disagree; a date in the
   * bundle said V98 was released on the day V96 was.
   */
  private readonly info = rxResource({
    params: () => (IS_CURATOR ? undefined : true),
    stream: () => this.http.get<DBInfo<Ref>>(`${CONTENT_SERVICE}/data/database/info`),
  });

  /** What the server said of the day the release went live here, read once. */
  private readonly releaseLive = releaseLiveSaid();

  /**
   * The day the release went live on this deployment, where the server says it
   * for the release the database serves, else the database's date, which is the
   * day the graph was built (utils/release-date.ts); undefined until one is
   * known, and on the curation graph.
   */
  readonly releaseDate = computed((): Date | undefined => {
    if (IS_CURATOR) return undefined;
    const graphDate = this.info.hasValue() ? this.info.value().releaseDate : undefined;
    return shownReleaseDate(graphDate, this.versionNow(), this.releaseLive);
  });

  /**
   * Get the download base URL from APP_CONFIG
   */
  async getDownloadBaseUrl(): Promise<string> {
    return APP_CONFIG.downloadUrl;
  }

  /**
   * Fetch stats from the S3/CloudFront download directory.
   *
   * Errors reach the caller. They used to become a set of zeros, which the home
   * page showed as a release of nothing (#321).
   */
  async getStats(): Promise<Observable<ReactomeStats>> {
    // Nothing to show until a browser fetches it.
    if (!this.isBrowser) return EMPTY;

    const baseUrl = await this.getDownloadBaseUrl();
    const version = await this.getVersion();

    const url = `${baseUrl}/${version}/stats/summary_stats.json`;

    return this.http.get<RawStatItem[]>(url).pipe(
      timeout(10_000), // a 577-byte file: past this, say it failed rather than wait
      map((data) => this.parseStats(data))
    );
  }

  /**
   * Parse the raw stats array into a structured object
   */
  private parseStats(data: RawStatItem[]): ReactomeStats {
    const statsMap = new Map<string, number>();

    for (const item of data) {
      statsMap.set(item.name, parseInt(item.value, 10));
    }

    return {
      pathways: statsMap.get('pathway') || 0,
      reactions: statsMap.get('rxn') || 0,
      proteins: statsMap.get('netProt') || 0,
      smallMolecules: statsMap.get('chemicals') || 0,
      drugs: (statsMap.get('chemDrug') || 0) + (statsMap.get('protDrug') || 0),
      references: statsMap.get('litRef') || 0,
    };
  }
}
