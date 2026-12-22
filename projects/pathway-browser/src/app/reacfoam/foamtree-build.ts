import { Injectable, signal } from '@angular/core';
import type { FoamTree } from '@carrotsearch/foamtree';

/**
 * Where a server that holds a FoamTree licence serves its licensed build: an
 * ES module exporting `FoamTree`, as the npm package's does. The build is
 * never in this repository; nginx serves it from the server's own folder, and
 * answers 404 where there is none (deploy/nginx/common/routes.conf).
 */
export const LICENSED_FOAMTREE = '/reacfoam/foamtree-licensed.js';

/** How long the overview waits for the licensed build before using the bundled one. */
export const LICENSED_WAIT_MS = 4000;

/** The FoamTree class, from either build. */
export type FoamTreeClass = typeof FoamTree;

/** The FoamTree the overview is made with, and whether it is the licensed build. */
export interface FoamTreeBuild {
  FoamTree: FoamTreeClass;
  licensed: boolean;
}

/**
 * The options only the licensed build reads: no attribution group, so no
 * logo. The public build ignores them and draws its logo whatever is set.
 */
export const UNBRANDED = {
  attributionText: null,
  attributionLogo: null,
  attributionUrl: null,
} as const;

/** What a module needs to be used as FoamTree. */
function isFoamTreeModule(module: unknown): module is { FoamTree: FoamTreeClass } {
  return (
    typeof module === 'object' &&
    module !== null &&
    'FoamTree' in module &&
    typeof module.FoamTree === 'function'
  );
}

/** The promise, or a rejection once `ms` have passed without it settling. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * The module at a URL the bundler must leave alone: it is the server's, not
 * the build's, so the specifier is a variable and the import is marked to be
 * kept as written.
 */
const importServed = (url: string): Promise<unknown> => import(/* @vite-ignore */ url);

/** The public build from npm, which shows FoamTree's logo. */
const importBundled = (): Promise<{ FoamTree: FoamTreeClass }> => import('@carrotsearch/foamtree');

/**
 * The licensed build where the server has one, and the bundled build in
 * every other case: none installed (404), none in time, or something that is
 * not FoamTree (an HTML page, say).
 */
export async function loadFoamTree(
  importLicensed: (url: string) => Promise<unknown> = importServed,
  importPublic: () => Promise<{ FoamTree: FoamTreeClass }> = importBundled,
  wait = LICENSED_WAIT_MS
): Promise<FoamTreeBuild> {
  try {
    const module = await within(importLicensed(LICENSED_FOAMTREE), wait);
    if (isFoamTreeModule(module)) return { FoamTree: module.FoamTree, licensed: true };
  } catch {
    // None on this server, or none in time: the bundled build.
  }
  return { FoamTree: (await importPublic()).FoamTree, licensed: false };
}

/** How long after a failed load the overview first asks again; it doubles with each failure. */
export const RETRY_MS = 2000;
/** The longest wait between asks. */
export const RETRY_MAX_MS = 60_000;

/**
 * The FoamTree build for the overview, loaded once, when an overview first
 * asks for it, so no other page fetches either build.
 */
@Injectable({ providedIn: 'root' })
export class FoamTreeBuildService {
  private readonly loaded = signal<FoamTreeBuild | undefined>(undefined);
  /**
   * Failed loads so far. A template that calls ready() reads it, so a failure
   * it can retry after is a change the template is run again for: the app is
   * zoneless, and nothing else would run it.
   */
  private readonly failures = signal(0);
  private loading: Promise<void> | undefined;

  /** How the build is loaded: a seam for tests. */
  protected load: () => Promise<FoamTreeBuild> = loadFoamTree;

  /**
   * The build, once loaded; the first call starts loading it. A load that
   * fails (the bundled chunk gone after a deploy, the connection dropped) is
   * forgotten after a wait, RETRY_MS doubled for each failure up to
   * RETRY_MAX_MS, and the failure count then changes, so an overview on the
   * page asks again rather than staying blank. Not at once: a load that fails
   * at once would otherwise be asked for again on every change detection.
   */
  ready(): FoamTreeBuild | undefined {
    this.loading ??= this.load().then(
      (build) => this.loaded.set(build),
      (error: unknown) => {
        console.error('FoamTree could not be loaded', error);
        const failed = this.failures();
        setTimeout(
          () => {
            this.loading = undefined;
            this.failures.set(failed + 1);
          },
          Math.min(RETRY_MS * 2 ** failed, RETRY_MAX_MS)
        );
      }
    );
    this.failures();
    return this.loaded();
  }
}
