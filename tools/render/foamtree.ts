/**
 * The licensed FoamTree build, for the overview the render page draws.
 *
 * The site's overview asks for `/reacfoam/foamtree-licensed.js` and, where
 * that is not FoamTree (a 404, no answer in time), draws with the public build
 * from npm, which shows FoamTree's logo (foamtree-build.ts in the pathway
 * browser). A server that holds a licence keeps the licensed build in its own
 * folder, and nginx serves it from there. The render page is opened on the
 * site itself, not through nginx, so it would never find it: given the file,
 * the service answers that one request from it, and an overview figure is
 * drawn as a reader sees the overview on that server.
 *
 * The file is the server's, never this repository's: it may not be passed on.
 * It is read when asked for and handed to the page, and read once at the
 * start for a digest of its bytes (licensedBuild); nothing else here reads,
 * logs or keeps it.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { accessSync, constants, readFileSync, statSync } from 'node:fs';

/** Where the site asks for the licensed build (LICENSED_FOAMTREE in foamtree-build.ts). */
export const LICENSED_FOAMTREE = '/reacfoam/foamtree-licensed.js';

/**
 * How a render's problems say its overview was drawn with the public build
 * where the server has the licensed one (render-core.ts). The figure is
 * answered, logo and all, but not kept, and its page is replaced: it is a
 * problem in the page, not a console error (pages.ts, verdict).
 */
export const UNLICENSED = 'unlicensed FoamTree: ';

/** The problem of a render's that says so, if one does. */
export const unlicensed = (problems: readonly string[]): string | undefined =>
  problems.find((problem) => problem.startsWith(UNLICENSED));

/** What of Playwright's `Route` this uses: a route is one, and a test's stand-in can be. */
export interface FoamTreeRoute {
  fulfill(answer: { status: number; contentType: string; body: Buffer | string }): Promise<void>;
}

/** Whether a request is the page's ask for the licensed build, on the site it was opened on. */
export function isLicensedFoamTree(base: string): (url: URL) => boolean {
  const site = new URL(base).origin;
  return (url) => url.origin === site && url.pathname === LICENSED_FOAMTREE;
}

/**
 * Answers the ask from `file`: the build, or a 404 when it cannot be read (it
 * has gone since the service started), as nginx answers where there is none.
 * Playwright runs a route handler itself, and a rejection there ends the
 * service (render-core.ts): so this never rejects.
 */
export async function answerLicensed(file: string, route: FoamTreeRoute): Promise<void> {
  const answer = await readFile(file).then(
    (body) => ({ status: 200, contentType: 'text/javascript; charset=utf-8', body }),
    () => ({ status: 404, contentType: 'text/plain', body: 'no licensed FoamTree' })
  );
  try {
    await route.fulfill(answer);
  } catch {
    // the page went while this was answered: nothing is waiting for it
  }
}

/**
 * The file to answer from: `file` when it names one this process can read, and
 * undefined when it is unset, names nothing there or names a file it cannot
 * read. A server without a licence has no file, and draws the public build, as
 * its nginx answers 404; compose names the place on every server, so a file
 * that is not there is not a mistake. One that nginx can read and this service
 * cannot (it runs as another user) would be answered as a 404 to every ask:
 * so it counts as none, and the start-up log says the overview is public.
 */
export function licensedFile(file: string | undefined): string | undefined {
  try {
    if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) return undefined;
    accessSync(file, constants.R_OK);
    return file;
  } catch {
    return undefined; // the file, or a folder on the way, cannot be read: nothing to use
  }
}

/** The licensed build the service draws with: its file, and a digest of its bytes. */
export interface LicensedBuild {
  file: string;
  /** The first 16 hex digits of the bytes' SHA-256: in the overview's cache key. */
  digest: string;
}

/**
 * The licensed build `file` names, read once for its digest, or undefined
 * where licensedFile finds none or the read fails. The digest keys the
 * overview's figures, so a file replaced by another build (a new FoamTree
 * version) gives them new keys at the next start, with nothing else to
 * change; until then, the new bytes are answered (answerLicensed reads the
 * file each time) under the old key. Only the digest is kept, never the bytes.
 */
export function licensedBuild(file: string | undefined): LicensedBuild | undefined {
  const found = licensedFile(file);
  if (!found) return undefined;
  try {
    const digest = createHash('sha256').update(readFileSync(found)).digest('hex').slice(0, 16);
    return { file: found, digest };
  } catch {
    return undefined; // gone, or unreadable, since it was looked at: none
  }
}
