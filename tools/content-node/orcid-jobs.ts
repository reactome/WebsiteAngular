/**
 * The ORCID jobs (spec 031 T015, data-model.md "Job", FR-004, FR-008,
 * FR-012, FR-014): a claim or a removal runs in the background, and the page
 * polls it. Jobs are kept apart from sessions, by the session identifier,
 * so a job outlives the session's own end: ORCID's 401 ends the session and
 * the page must still read the count, and a finished or stopped job is kept
 * an hour.
 *
 * One job runs per session and per iD. While it runs, the session's
 * `jobRunning` flag is set, which suspends the idle limit. A token is
 * revoked when its last holder lets go: a session that ends revokes its
 * token unless a running job holds that token (`holdsToken`), and a job
 * that ends revokes its token unless a live session holds it. The 8-hour limit always holds, and
 * a job stops after 30 minutes, saying how far it got. A same-iD sign-in
 * moves the running job to the new session.
 *
 * Shared, not a leaf: the sessions, the client and the works are leaves it
 * uses, and the ORCID endpoints use it.
 */
import type { OrcidJob, OrcidWork } from '../../projects/contract/orcid.ts';
import { ABSOLUTE_MS, SWEEP_MS } from './sessions.ts';
import type { Session } from './sessions.ts';
import { addWorks, deleteWork } from './orcid-client.ts';
import { settings } from './settings.ts';
import type { Failure, Work } from './orcid-client.ts';
import { batches, countBulk } from './orcid-works.ts';
import type { Counts } from './orcid-works.ts';
import type { AddedWork } from './orcid-claim-log.ts';

/** A job stops after this long (FR-012). */
export const JOB_LIMIT_MS = 30 * 60 * 1000;
/** A finished or stopped job is kept this long, until the next starts. */
export const KEEP_MS = 60 * 60 * 1000;
/**
 * How many deletes a removal sends at once (R15): ORCID deletes one work a
 * request, and its member API allows a few requests a second per client,
 * so a few at a time, the next few only once these are answered.
 */
export const REMOVE_AT_ONCE = 4;

type StoppedBecause = NonNullable<OrcidJob['stoppedBecause']>;

/** What the job store needs of the session store. */
interface JobSessions {
  holds(id: string, token: string): boolean;
  setJobRunning(id: string, running: boolean): void;
  end(id: string, reason: 'signed-out'): void;
}

export interface JobStoreOptions {
  sessions: JobSessions;
  /** Revokes a token, best effort, not waited on (orcid-client's revokeToken). */
  revoke: (token: string) => void;
  now?: () => number;
  /** How long a batch's `afterBatch` may take before the job goes on (30 s). */
  afterBatchMs?: number;
}

/** A job as it runs: what the endpoints answer, and what it needs. */
interface Job {
  view: OrcidJob;
  sessionId: string;
  orcid: string;
  /** Held while it runs, then dropped. */
  token: string | undefined;
  /** The token's session's sign-in: the 8-hour limit is the token's. */
  signedInAt: number;
  startedAt: number;
  endedAt: number | undefined;
}

const AFTER_BATCH_MS = 30_000;

/** The promise, or a rejection once `ms` pass first. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The job's message when it stops, counting what was done (FR-036), as
 * data-model.md words it: "200 of 640 works were added; claiming again adds
 * the rest without duplicating them."
 */
export function stoppedMessage(view: OrcidJob): string {
  const count = view.kind === 'claim' ? view.added : view.removed;
  const works = `${String(count)} of ${String(view.total)} ${view.total === 1 ? 'work' : 'works'}`;
  const verb = count === 1 ? 'was' : 'were';
  if (view.kind === 'remove') return `${works} ${verb} removed; removing again removes the rest.`;
  const already =
    view.alreadyPresent > 0
      ? ` (${String(view.alreadyPresent)} ${view.alreadyPresent === 1 ? 'was' : 'were'} already in your record)`
      : '';
  return `${works} ${verb} added${already}; claiming again adds the rest without duplicating them.`;
}

export function createJobStore(options: JobStoreOptions) {
  const now = options.now ?? Date.now;
  const afterBatchMs = options.afterBatchMs ?? AFTER_BATCH_MS;
  /** Each session's running or last job, by the session identifier. */
  const jobs = new Map<string, Job>();

  /** Drops the jobs that ended more than an hour ago. */
  function sweep() {
    const cutoff = now() - KEEP_MS;
    for (const [id, job] of jobs)
      if (job.endedAt !== undefined && job.endedAt <= cutoff) jobs.delete(id);
  }

  /**
   * Why the job must stop before its next request, if it must: its 30
   * minutes, or the token's 8 hours -- counting the request's own time
   * limit, so that no request holds the token past them (FR-008).
   */
  function limit(job: Job): StoppedBecause | undefined {
    const at = now();
    return at - job.startedAt >= JOB_LIMIT_MS ||
      at + settings.orcidTimeoutMs() + afterBatchMs - job.signedInAt >= ABSOLUTE_MS
      ? 'orcid.too-long'
      : undefined;
  }

  /**
   * Ends a job: its state, the session's flag, and the token revoked unless
   * a live session holds it.
   */
  function finish(job: Job, stopped: StoppedBecause | undefined) {
    job.view.state = stopped ? 'stopped' : 'finished';
    if (stopped) {
      job.view.stoppedBecause = stopped;
      job.view.message = stoppedMessage(job.view);
    }
    job.endedAt = now();
    options.sessions.setJobRunning(job.sessionId, false);
    const token = job.token;
    job.token = undefined;
    if (token !== undefined && !options.sessions.holds(job.sessionId, token)) options.revoke(token);
  }

  /** Adds a batch's counts to the job's, as each is answered (C12). */
  function add(job: Job, counts: Counts) {
    job.view.done += counts.done;
    job.view.added += counts.added;
    job.view.alreadyPresent += counts.alreadyPresent;
    job.view.failed += counts.failed;
  }

  /** Whether the session or its iD has a job running (FR-014, FR-008): another is 409. */
  function running(session: Session): boolean {
    // A session's job is always its iD's: asking by iD covers both.
    for (const job of jobs.values())
      if (job.orcid === session.orcid && job.view.state === 'running') return true;
    return false;
  }

  /** A new running job for the session, its flag set. */
  function begin(session: Session, kind: OrcidJob['kind'], total: number): Job {
    sweep();
    const job: Job = {
      view: {
        kind,
        state: 'running',
        total,
        done: 0,
        added: 0,
        alreadyPresent: 0,
        removed: 0,
        alreadyGone: 0,
        failed: 0,
      },
      sessionId: session.id,
      orcid: session.orcid,
      token: session.token,
      signedInAt: session.signedInAt,
      startedAt: now(),
      endedAt: undefined,
    };
    jobs.set(session.id, job);
    options.sessions.setJobRunning(session.id, true);
    return job;
  }

  /** Runs the job in the background, ending it however its run ends; answers it as it starts. */
  function launch(
    job: Job,
    run: () => Promise<StoppedBecause | undefined>,
    what: string
  ): OrcidJob {
    void run()
      .catch(() => {
        console.error(`[ORCID] ${what} failed`);
        return 'orcid.unavailable' as const;
      })
      .then((stopped) => finish(job, stopped))
      .catch(() => console.error('[ORCID] ending a job failed'));
    return { ...job.view };
  }

  /**
   * Why a request ORCID failed stops the job. At its 401 the session that
   * holds the token ends (FR-008), and the job stays readable by its
   * identifier; a job moved to a same-iD sign-in holds the old session's
   * token, not the new one's, and that session is left. A request that
   * fails or times out as a whole (C13) is unavailable: the 30 minutes and
   * the 8 hours are the job's too-long, not this.
   */
  function stoppedBy(job: Job, failure: Failure): StoppedBecause {
    if (failure.failure !== 'signed-out') return 'orcid.unavailable';
    if (options.sessions.holds(job.sessionId, job.token ?? ''))
      options.sessions.end(job.sessionId, 'signed-out');
    return 'orcid.signed-out';
  }

  /**
   * What a job does after each batch (the claim log). Its own failure --
   * thrown, rejected or never settling -- never changes the job (FR-023);
   * it is awaited, so lines are written in order, but only so long: a write
   * that hangs would keep the job running, and its token held, for good.
   */
  function after(step: () => void | Promise<void>): Promise<void> {
    return within(Promise.resolve().then(step), afterBatchMs).catch(() =>
      console.error('[ORCID] after a batch: failed')
    );
  }

  return {
    running,

    /**
     * Whether a running job holds the token: a session that ends then
     * leaves its revocation to the job. Asked of the token, not the
     * session's flag: a job moved to a same-iD sign-in holds the first
     * session's token, not the one it moved to (FR-016).
     */
    holdsToken(token: string): boolean {
      for (const job of jobs.values()) if (job.token === token) return true;
      return false;
    },

    /**
     * Starts a claim for the session: the works in batches of at most 100,
     * one request at a time, the counts updated after each (C12), stopping
     * at ORCID's 401 (the session ends), at a request ORCID fails as a whole,
     * or at the limits. `afterBatch` is told what each batch added (the claim
     * log, T017). Answers the job as it starts; undefined when one runs.
     */
    startClaim(
      session: Session,
      works: readonly Work[],
      afterBatch: (added: AddedWork[]) => void | Promise<void> = () => {}
    ): OrcidJob | undefined {
      if (running(session)) return undefined;
      const job = begin(session, 'claim', works.length);

      const run = async (): Promise<StoppedBecause | undefined> => {
        for (const batch of batches(works)) {
          const stopped = limit(job);
          if (stopped) return stopped;
          const answer = await addWorks(job.orcid, job.token ?? '', batch);
          if (!Array.isArray(answer)) {
            return stoppedBy(job, answer);
          }
          add(job, countBulk(answer));
          const added = answer.flatMap((item, at) => {
            const work = batch[at];
            return item.outcome === 'added' && work
              ? [
                  {
                    work,
                    putCode: item.putCode,
                    createdDate: item.createdDate,
                    lastModifiedDate: item.lastModifiedDate,
                  },
                ]
              : [];
          });
          if (added.length > 0) await after(() => afterBatch(added));
        }
        return undefined;
      };
      return launch(job, run, 'a claim');
    },

    /**
     * Starts removing the works Reactome added (FR-042, R15): one delete a
     * work, `REMOVE_AT_ONCE` at a time, the counts updated as each few are
     * answered; ORCID's 404 counts as already gone. Stops as a claim does:
     * at ORCID's 401 (the session ends), at a request ORCID fails, or at the
     * limits, having counted -- and told `afterRemoved` of -- every work
     * already removed (C42). Answers the job as it starts; undefined when
     * one runs.
     */
    startRemove(
      session: Session,
      works: readonly OrcidWork[],
      afterRemoved: (removed: OrcidWork[]) => void | Promise<void> = () => {}
    ): OrcidJob | undefined {
      if (running(session)) return undefined;
      const job = begin(session, 'remove', works.length);

      const run = async (): Promise<StoppedBecause | undefined> => {
        for (let at = 0; at < works.length; at += REMOVE_AT_ONCE) {
          const stopped = limit(job);
          if (stopped) return stopped;
          const few = works.slice(at, at + REMOVE_AT_ONCE);
          const answers = await Promise.all(
            few.map((work) => deleteWork(job.orcid, job.token ?? '', work.putCode))
          );
          // Every answer is counted, those beside a failure too: a delete
          // ORCID answered happened, whatever its neighbour met.
          const removed: OrcidWork[] = [];
          let failure: Failure | undefined;
          answers.forEach((answer, i) => {
            if (typeof answer !== 'string') {
              failure ??= answer;
              return;
            }
            job.view.done++;
            if (answer === 'removed') {
              job.view.removed++;
              const work = few[i];
              if (work) removed.push(work);
            } else if (answer === 'gone') job.view.alreadyGone++;
            else job.view.failed++;
          });
          if (removed.length > 0) await after(() => afterRemoved(removed));
          if (failure) return stoppedBy(job, failure);
        }
        return undefined;
      };
      return launch(job, run, 'a removal');
    },

    /** The session's running or last job, as the endpoints answer it. */
    get(sessionId: string): OrcidJob | undefined {
      sweep();
      const job = jobs.get(sessionId);
      return job ? { ...job.view } : undefined;
    },

    /**
     * Moves the job of `from` to `to` when `to` is the same iD's (a same-iD
     * sign-in, FR-008), so the page still shows it: a running job, setting
     * the new session's flag, and a finished or stopped one too, kept until
     * the next starts (endpoints.md §7) -- after ORCID's 401 the researcher
     * signs in again, and still reads the count. A job of another iD stays
     * where it is; a running one runs to its end, its token then revoked.
     */
    move(from: string, to: Session) {
      const job = jobs.get(from);
      if (job?.orcid !== to.orcid || jobs.has(to.id)) return;
      jobs.delete(from);
      job.sessionId = to.id;
      jobs.set(to.id, job);
      if (job.view.state !== 'running') return;
      options.sessions.setJobRunning(to.id, true);
    },

    sweep,

    /** Sweeps once a minute until the returned function is called. */
    startSweeping(): () => void {
      const timer = setInterval(sweep, SWEEP_MS);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}
