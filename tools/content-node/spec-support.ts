// What the content service's specs share, and only they: boundaries.spec.ts
// refuses an import of this module, or of workerHolds, anywhere but a spec.
// tools/load.spec.ts loads every module here under Node, outside vitest, so
// this imports nothing of vitest's: where a spec would `expect`, it throws.
import { type HeldWorker, type HoldPoint, workerHolds } from './custom-interactors-worker.ts';

/**
 * Until `condition()` holds: what a case waits for instead of a time. It
 * fails after `ms`, naming `what` it waited for; 30 s by default, well past
 * anything a busy machine stretches a wait to, and inside the cases' own
 * 60 s, so a wait that never ends fails here, saying what for.
 */
export async function until(condition: () => boolean, what: string, ms = 30_000): Promise<void> {
  const ends = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > ends)
      throw new Error(`still waiting, after ${String(ms / 1000)} s, for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * The holdings made since the last endHolds(): their workers, and whether
 * endHolds() has retired them. Each job takes workerHolds.held as it starts,
 * so a worker that comes to its hold late still tells the holding of the
 * case that started it, never a later case's.
 */
const live: { all: HeldWorker[]; retired: boolean }[] = [];

/**
 * Every holding made since the last endHolds() retired, and each worker it
 * held timed up, as its time limit would stop it; from now on nothing
 * held. A worker that comes to a hold point after this (its case ended
 * before it got there) tells its retired holding, which times it up as it
 * does, so none is left held into a later case, or counted in one. For a
 * spec's afterEach, whatever the case did.
 */
export function endHolds(): void {
  workerHolds.at = [];
  workerHolds.held = (worker) => worker.timeUp();
  for (const holding of live.splice(0)) {
    holding.retired = true;
    for (const worker of holding.all) worker.timeUp();
  }
}

/** The workers a case holds, in the order they are held. */
export interface Holding {
  readonly all: readonly HeldWorker[];
  /** The `n`th worker held (counting from 1), once it is. */
  nth: (n?: number) => Promise<HeldWorker>;
}

/**
 * Workers started from now on held at `at` (none: held nowhere until a
 * case sets workerHolds.at), each told here: a case that needs a worker
 * under way holds it there, rather than counting on how long it takes to
 * get there. endHolds() ends them.
 */
export function holdWorkers(...at: HoldPoint[]): Holding {
  const holding = { all: [] as HeldWorker[], retired: false };
  live.push(holding);
  workerHolds.at = at;
  workerHolds.held = (worker) => {
    if (holding.retired) worker.timeUp();
    else holding.all.push(worker);
  };
  const { all } = holding;
  return {
    all,
    nth: async (n = 1) => {
      await until(() => all.length >= n, `worker ${String(n)} to be held`);
      const worker = all[n - 1];
      if (!worker) throw new Error(`no worker ${String(n)} held`);
      return worker;
    },
  };
}
