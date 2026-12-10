import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import type {
  OrcidClaimRequest,
  OrcidError,
  OrcidJob,
  OrcidList,
  OrcidStatus,
  OrcidWork,
} from '../../../../../../../contract/orcid.ts';
import { ORCID_BASE } from './orcid';

/** How often a running job is read (FR-034). */
const POLL_MS = 2000;

/** An error as the page shows it (FR-031): the answer's words, or the site's. */
interface ShownError {
  message: string;
  /** The sign-in ended: the page offers sign-in, not a retry. */
  signIn: boolean;
}

const FALLBACK = 'Something went wrong; please try again.';
const ENDED = 'Your ORCID sign-in has ended; please sign in again.';

/** An `OrcidError`, or nothing: a network failure, or a web server's own page, is not one. */
function orcidError(body: unknown): OrcidError | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { code, message } = body as { code?: unknown; message?: unknown };
  return typeof code === 'string' && code.startsWith('orcid.') && typeof message === 'string'
    ? (body as OrcidError)
    : undefined;
}

/** What a failed request says (FR-031, C33): a 401 always the sign-in's end, never the fallback. */
function shownError(failure: unknown): ShownError {
  const response = failure instanceof HttpErrorResponse ? failure : undefined;
  if (response?.status === 401) return { message: ENDED, signIn: true };
  return { message: orcidError(response?.error)?.message ?? FALLBACK, signIn: false };
}

/** The web server's rate limit (research R9), waited out by a poll, never shown. */
const isRateLimit = (failure: unknown) =>
  failure instanceof HttpErrorResponse && (failure.status === 429 || failure.status === 503);

/**
 * The browser's ORCID sign-in, as `GET /orcid/status` last said (spec 031),
 * and its claim or removal: one for the site, so every Person page reads the
 * same, and disconnecting on one changes them all.
 */
@Injectable({ providedIn: 'root' })
export class OrcidService {
  private readonly http = inject(HttpClient);

  /** Undefined until the status has answered, and when it could not be read: the feature then shows nothing. */
  readonly status = signal<OrcidStatus | undefined>(undefined);
  /** The job this page started or found running, as last read; undefined when there is none to show. */
  readonly job = signal<OrcidJob | undefined>(undefined);
  /** Whether a job runs: every claim, removal and disconnect control waits (FR-034). */
  readonly running = computed(() => this.job()?.state === 'running');
  /**
   * The works Reactome added to the signed-in record (`GET /orcid/works`),
   * read on the signed-in person's own page; undefined until read, or when
   * they could not be (FR-029, FR-042).
   */
  readonly works = signal<readonly OrcidWork[] | undefined>(undefined);
  /** The last request's failure, to show (FR-031). */
  readonly error = signal<ShownError | undefined>(undefined);

  private polling: ReturnType<typeof setTimeout> | undefined;

  /** Reads the status again, and a job already running (FR-034). A failure leaves the feature hidden. */
  async refresh(): Promise<void> {
    try {
      const status = await firstValueFrom(this.http.get<OrcidStatus>(`${ORCID_BASE}/status`));
      this.status.set(status);
      if (!status.signedIn) this.works.set(undefined);
      if (status.signedIn && !this.polling) await this.findRunning();
    } catch {
      this.status.set(undefined);
    }
  }

  /** A job left running by another page or tab: shown, and followed; a finished one is not. */
  private async findRunning(): Promise<void> {
    try {
      const job = await firstValueFrom(this.http.get<OrcidJob>(`${ORCID_BASE}/job`));
      if (job.state === 'running') this.follow(job);
    } catch {
      // No job (404), or none readable: nothing to show.
    }
  }

  /** Reads the works Reactome added. A failure hides the removal control: never an error on the page. */
  async loadWorks(): Promise<void> {
    try {
      this.works.set(await firstValueFrom(this.http.get<OrcidWork[]>(`${ORCID_BASE}/works`)));
    } catch {
      this.works.set(undefined);
    }
  }

  /** Starts removing the works Reactome added (endpoints.md §6, FR-042). */
  async remove(): Promise<void> {
    await this.start(() => this.http.post<OrcidJob>(`${ORCID_BASE}/remove`, null));
  }

  /** Starts a claim of the Person's chosen lists (endpoints.md §5). */
  async claim(person: number, lists: readonly OrcidList[]): Promise<void> {
    const body: OrcidClaimRequest = { person, lists: [...lists] };
    await this.start(() => this.http.post<OrcidJob>(`${ORCID_BASE}/claim`, body));
  }

  private async start(send: () => Observable<OrcidJob>): Promise<void> {
    this.error.set(undefined);
    try {
      this.follow(await firstValueFrom(send()));
    } catch (failure) {
      this.fail(failure);
    }
  }

  /** Shows the job, and reads it every two seconds while it runs. */
  private follow(job: OrcidJob) {
    this.job.set(job);
    this.stopPolling();
    if (job.state === 'running') this.polling = setTimeout(() => void this.poll(), POLL_MS);
    // A job that ended changed what the record holds: the removal's count follows.
    else void this.loadWorks();
  }

  private async poll(): Promise<void> {
    this.polling = undefined;
    try {
      this.follow(await firstValueFrom(this.http.get<OrcidJob>(`${ORCID_BASE}/job`)));
    } catch (failure) {
      if (isRateLimit(failure)) {
        this.polling = setTimeout(() => void this.poll(), POLL_MS);
        return;
      }
      this.job.set(undefined);
      this.fail(failure);
    }
  }

  private fail(failure: unknown) {
    const shown = shownError(failure);
    this.error.set(shown);
    if (shown.signIn) void this.refresh();
  }

  private stopPolling() {
    if (this.polling) clearTimeout(this.polling);
    this.polling = undefined;
  }

  /** The summary was read: the page is as it was (FR-035). */
  dismissJob() {
    if (!this.running()) this.job.set(undefined);
  }

  dismissError() {
    this.error.set(undefined);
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
