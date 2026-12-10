import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { OrcidStatus } from '../../../../../../../contract/orcid.ts';
import { ORCID_BASE } from './orcid';

/**
 * The browser's ORCID sign-in, as `GET /orcid/status` last said (spec 031):
 * one for the site, so every Person page reads the same, and disconnecting
 * on one changes them all.
 */
@Injectable({ providedIn: 'root' })
export class OrcidService {
  private readonly http = inject(HttpClient);

  /** Undefined until the status has answered, and when it could not be read: the feature then shows nothing. */
  readonly status = signal<OrcidStatus | undefined>(undefined);

  /** Reads the status again. A failure leaves the feature hidden: never an error on the page. */
  async refresh(): Promise<void> {
    try {
      this.status.set(await firstValueFrom(this.http.get<OrcidStatus>(`${ORCID_BASE}/status`)));
    } catch {
      this.status.set(undefined);
    }
  }

  /**
   * Ends the sign-in and withdraws Reactome's access at ORCID (FR-016,
   * FR-041). Answers whether the service took it; the status is read again
   * either way.
   */
  async disconnect(): Promise<boolean> {
    try {
      await firstValueFrom(this.http.post(`${ORCID_BASE}/disconnect`, null));
      return true;
    } catch {
      return false;
    } finally {
      await this.refresh();
    }
  }
}
