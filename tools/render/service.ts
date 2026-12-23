#!/usr/bin/env node
/**
 * Renders pathway diagrams over HTTP, by driving the site's own render page.
 *
 * Replaces what the Java exporters do (diagram-exporter, reaction-exporter,
 * event-pdf) with the renderer the site actually uses, so a figure in a report
 * cannot drift from what a curator sees on screen.
 *
 * Three properties matter more than features here.
 *
 * It binds to loopback by default. A render costs seconds, so an anonymous
 * request must never be able to commission one -- crawling the old
 * /ContentService/exporter/* document endpoints exhausted Tomcat's heap and took
 * the origin down. Whatever fronts this decides who may cause work, and the
 * network is the strongest form of that decision.
 *
 * The cache is the point, not an optimisation. A diagram with no analysis token
 * is identical for a whole release, so nearly every request should be a file
 * read; rendering is what happens when the cache misses.
 *
 * It refuses work rather than queueing without limit. A saturated renderer that
 * answers 503 recovers; one holding a thousand pending jobs does not.
 *
 *   node tools/render/service.ts
 *   curl -o out.svg 'http://127.0.0.1:4310/render/R-HSA-73857.svg'
 *
 * Environment:
 *   RENDER_PORT         default 4310
 *   RENDER_HOST         default 127.0.0.1 -- set 0.0.0.0 only behind something
 *   RENDER_BASE         site to render against, default http://localhost:4200
 *   RENDER_CACHE        cache directory, default .render-cache
 *   RENDER_CACHE_KEY    salt; change it to invalidate everything (e.g. release)
 *   RENDER_CONCURRENCY  simultaneous renders, default 2
 *   RENDER_QUEUE        pending renders before 503, default 8
 *   RENDER_CACHE_MAX    bytes of cache to keep, default 2 GB (0: no limit; the
 *                       cache cannot be turned off -- a fresh RENDER_CACHE_KEY is cold)
 *   RENDER_TIMEOUT      ms before a render is abandoned, default 45000
 *   RENDER_FILES        a folder laid out as the download site, read instead of it
 *                       (local-files.ts); unset, the page fetches from the site
 *   RENDER_REUSE        holds loaded pages between figures (pages.ts, spec 018),
 *                       by default since its T009 showed them drawing as fresh
 *                       pages do; `off`, a fresh page per figure
 *   RENDER_REUSE_MAX    figures a held page draws before it is replaced, default 200
 *   RENDER_REUSE_MEMORY share of the memory limit (the container's, or the
 *                       nearest cgroup's) past which a page is closed after its
 *                       figure rather than held: one a round of figures, and a
 *                       quarter of the way on to the limit, every one; default
 *                       0.5; no limit, no rule (pages.ts, memoryVerdict)
 *   RENDER_OUTSIDE      `allow`: the page's requests to other hosts go to them;
 *                       unset, answered here (outside.ts, spec 018 T018)
 *   RENDER_FOAMTREE     the server's licensed FoamTree build (foamtree.ts), read
 *                       if it is there when the service starts; unset or not
 *                       there, the overview is drawn with the public build
 *
 * An icon's PNG, drawn from the release's SVG (icon.ts):
 *   curl -o icon.png 'http://127.0.0.1:4310/render/icon/R-ICO-012449.png?height=512'
 *
 * Query parameters: token, scale, subpathways=false, dark=true, select=<stId>,
 * highlight=<stId>,<stId>...,
 * layout=reaction,
 * and delay and
 * maxSize for GIF, PNG and JPEG (the longest side, in pixels).
 */
import express, { type Request, type Response } from 'express';
import {
  speciesProblem,
  ACCEPTED,
  BOUNDS,
  REACTION_CLASSES,
  badEnums,
  bracketed,
  canonicalUrl,
  figureCacheControl,
  inBounds,
  boundsRule,
  repeated,
} from './params.ts';
import { chromium, type Browser, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  mkdir,
  readFile,
  writeFile,
  stat,
  rename,
  readdir,
  unlink,
  utimes,
} from 'node:fs/promises';
import path from 'node:path';
import { FORMATS, isFormat, render } from './render-core.ts';
import { Pages, atMostEvery, buildIn, memoryShare, verdict } from './pages.ts';
import { CacheTotal } from './cache-total.ts';
import { Outside } from './outside.ts';
import { licensedBuild, unlicensed } from './foamtree.ts';
import { IconPngs, iconRequest, limiter, rasterise, releaseSvg, releaseVersion } from './icon.ts';
import type { Format, RenderOptions } from './render-core.ts';
import type { RenderHealth, RenderRefusal } from '../../projects/contract/render.ts';

const PORT = Number(process.env['RENDER_PORT'] || 4310);
const HOST = process.env['RENDER_HOST'] || '127.0.0.1';
const BASE = process.env['RENDER_BASE'] || 'http://localhost:4200';
const CACHE = process.env['RENDER_CACHE'] || path.resolve('.render-cache');
// Bump this whenever the renderer's output changes, not only when the data
// does: it keys the disk cache AND is the ETag, so it is the only thing that
// tells a browser its copy is stale. v2 = full-size differenced GIFs; v3 =
// illustrations export as standalone SVG, styles inlined and size written down;
// v4 = PowerPoint is shapes rather than a picture of them; v5 = arrowheads are
// geometry, so a hollow circle and an inhibition bar are no longer both drawn
// as a filled triangle; v6 = complexes, sets and genes carry the body their
// background image draws instead of coming out as empty rectangles; v7 = a
// framed export clips every shape, so an arrowhead no longer protrudes past the
// frame and a glyph the frame cuts is cut rather than squashed; v8 = an
// illustration is parsed as XML, so one with an XHTML gradient inside
// foreignObject (Circadian clock) is drawn whole instead of a blue square. That
// fix is in the app, not under tools/render, and changes this output all the same.
//
// v5 exists because v4 was already published and the exporter changed again --
// the second time in one day that a correct build served a stale file. If you
// changed anything under tools/render that affects output, this line is part of
// the change.
// v9: `layout=reaction` had not reached the page since #277, so every reaction
// figure cached under v8 is the pathway diagram around it, filed under the
// reaction's key. A correct render must not be answered from that.
// v10: a PowerPoint groups each entity's and each reaction's shapes (#299, in
// #442), so every .pptx cached under v9 is the ungrouped slide curators could
// not drag apart.
// v11: the genome-wide view exports a PNG (#639), so a genome-wide .pptx
// cached under v10 has no fallback picture beside its SVG.
// v12: the page waits for a token's analysis colouring, for the resource the
// result settles on, before it is ready: a figure with a token cached under v11
// may be uncoloured, or coloured for TOTAL where the browser shows another.
// v13: the reaction view draws a .jpeg as JPEG and a .gif at all (spec 006
// research D24), a fix in the app: every reaction .jpeg cached under v12 is a
// PNG with a transparent background, which ContentService's reaction image
// would now serve as image/jpeg.
// v14: the genome-wide view waits for its pathways and for its label font,
// and a highlight is marked before the page is ready (spec 018 T012), fixes in
// the app: an overview cached under v13 can be an empty background, or have
// labels with Greek letters wrapped as measured in a fallback font, and a
// highlight's lines end where unselected lines end.
const CACHE_KEY = process.env['RENDER_CACHE_KEY'] || 'v14';
// The release's diagram and illustration files, laid out as the download site,
// for the page to read instead of the site (local-files.ts). Unset, it fetches
// them from the site, as a reader's browser does.
const FILES = process.env['RENDER_FILES'] || undefined;
const CONCURRENCY = Number(process.env['RENDER_CONCURRENCY'] || 2);
// Off until spec 018's comparison (T009) has shown held pages draw what fresh
// ones draw; then on by default.
const REUSE = process.env['RENDER_REUSE'] !== 'off';
// The page's requests to other hosts answered here (outside.ts, spec 018 T018),
// unless `allow`: then they go to their hosts, as a browser's do.
const OUTSIDE = process.env['RENDER_OUTSIDE'] === 'allow' ? undefined : new Outside(BASE);
// The server's licensed FoamTree build, when it has one (foamtree.ts). Looked
// for once, at the start: a digest of its bytes keys the overview's figures,
// so one that appears later is used from the next start. One replaced by
// another build is read from the next request (answerLicensed reads the file
// each time), but keyed by the old digest until the next start: figures drawn
// in between are kept under the old build's key, harmless as both are
// licensed. After the restart, the overviews drawn with the old one are not
// served for the new.
const FOAMTREE_SETTING = process.env['RENDER_FOAMTREE'] || undefined;
const LICENSED = licensedBuild(FOAMTREE_SETTING);
const FOAMTREE = LICENSED?.file;
// Figures a held page draws before it is replaced, and the share of the
// container's memory limit past which pages are closed after their figures
// rather than held (spec 018 T007 and T015, research R4).
const REUSE_MAX = Number(process.env['RENDER_REUSE_MAX'] || 200);
const REUSE_MEMORY = Number(process.env['RENDER_REUSE_MEMORY'] || 0.5);
// Generous next to a real render, which is 3-8s, but far short of the two
// minutes a page that never becomes ready would otherwise hold a browser for.
const RENDER_TIMEOUT = Number(process.env['RENDER_TIMEOUT'] || 45_000);
const MAX_QUEUE = Number(process.env['RENDER_QUEUE'] || 8);
// What every figure is drawn with, from the settings above.
const renderSettings = {
  base: BASE,
  timeout: RENDER_TIMEOUT,
  ...(FILES ? { files: FILES } : {}),
  ...(OUTSIDE ? { outside: OUTSIDE } : {}),
  ...(FOAMTREE ? { foamtree: FOAMTREE } : {}),
} satisfies RenderOptions;
/**
 * How much cache to keep, in bytes.
 *
 * A figure averages a couple of megabytes and there are thousands of diagrams
 * times five formats, so an unbounded cache is tens of gigabytes -- on a host
 * that also runs Tomcat, Neo4j and the site's own builds. Filling that disk
 * takes the site down, which is a far worse outcome than paying for a render
 * again, and this cache is pure derived data: everything in it can be rebuilt
 * from the pathway id.
 */
const MAX_CACHE = Number(process.env['RENDER_CACHE_MAX'] ?? 2 * 1024 ** 3);

const CONTENT_TYPE: Record<Format, string> = {
  svg: 'image/svg+xml; charset=utf-8',
  png: 'image/png',
  jpeg: 'image/jpeg',
  pdf: 'application/pdf',
  gif: 'image/gif',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** Formats a browser would not usefully display, so offer them as a download. */
const ATTACHMENT = new Set(['pptx']);

const stats = { served: 0, hits: 0, rendered: 0, failed: 0, rejected: 0, evicted: 0 };

/**
 * Keep a request's numbers inside what this box can draw.
 *
 * These arrive from a query string, and the service is reachable through the
 * site, so they are attacker-controlled: scale=50 asks for a canvas of a few
 * hundred million pixels, which is an out-of-memory kill rather than an error.
 * Clamped rather than rejected -- a number slightly out of range is a caller
 * being optimistic, not a caller being wrong.
 */
function clamp(value: unknown, low: number, high: number, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(high, Math.max(low, number)) : fallback;
}

// ---- browser -------------------------------------------------------------
// One browser for the process. A page used as it was left leaks state between
// renders -- a stale analysis token being the obvious one -- so a page is held
// for another figure only under RENDER_REUSE, and only because the render page
// starts every figure afresh: each move recreates its component, and what
// outlives the component is reset as a fresh page has it (spec 018, research
// R2). What that reset misses is drawn wrong without a sign, so held pages are
// compared figure for figure with fresh ones (tools/render/reuse-compare.ts)
// before reuse is turned on. RENDER_REUSE off is a fresh page per render.
let browser: Browser | undefined;
// One launch however many ask at once: figures and icons both ask, and two
// launches at once left the first browser running, owned by nothing.
let launching: Promise<Browser> | undefined;
async function getBrowser() {
  if (browser?.isConnected()) return browser;
  launching ??= chromium
    .launch()
    .then((launched) => {
      browser = launched;
      // Every held page was the old browser's: given one, a figure would fail
      // where a fresh page draws it (spec 018, data-model Replacement).
      if (REUSE) launched.on('disconnected', () => void pages.replaceAll('browser'));
      return launched;
    })
    .finally(() => {
      launching = undefined;
    });
  return launching;
}

const VIEWPORT = { width: 1600, height: 1000 };

/** A page and what closing it closes: its own context when it may be held. */
interface RenderPage {
  page: Page;
  close(): Promise<void>;
  alive?(): boolean;
  loaded?: string | null;
}

/** A file beneath the cgroup root, or undefined where there is none. */
const cgroupFile = (file: string): string | undefined => {
  try {
    return readFileSync(path.join('/sys/fs/cgroup', file), 'utf8');
  } catch {
    return undefined;
  }
};

/** This process's cgroup (v2), from which its memory limit is found: `/` in a container. */
const cgroup = (() => {
  try {
    return /^0::(.*)$/m.exec(readFileSync('/proc/self/cgroup', 'utf8'))?.[1] ?? '/';
  } catch {
    return '/';
  }
})();

/** What `siteBuild` last read, for `/health`: null before it has, or when it could not. */
let site: string | null = null;

/**
 * The site's build: its render page's main script, read at most once a
 * minute, and so again before a page held a minute idle is moved (research
 * R3), or when /health is asked. One small request, never a figure.
 */
const siteBuild = atMostEvery(60_000, async () => {
  try {
    const response = await fetch(`${BASE.replace(/\/$/, '')}/PathwayBrowser/render`, {
      signal: AbortSignal.timeout(10_000),
    });
    site = response.ok ? buildIn(await response.text()) : null;
  } catch {
    site = null;
  }
  return site;
});

const pages = new Pages<RenderPage>({
  reuse: REUSE,
  max: CONCURRENCY,
  maxFigures: REUSE_MAX,
  // Outside a container, or with no limit set, there is none to read, and
  // only the count applies.
  memory: () => memoryShare(cgroupFile, cgroup),
  memoryBound: REUSE_MEMORY,
  siteBuild,
  async open(held) {
    const running = await getBrowser();
    if (!held) {
      // Today's page: its own context, closed with it.
      const page = await running.newPage({ viewport: VIEWPORT });
      return { page, close: () => page.close() };
    }
    // A context of its own, so a held page's storage and cookies go with it.
    const context = await running.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    // A renderer can die between figures (research R4 saw "Target crashed"):
    // such a page is replaced before a figure is given to it.
    let crashed = false;
    page.on('crash', () => {
      crashed = true;
    });
    return { page, close: () => context.close(), alive: () => !crashed && !page.isClosed() };
  },
});

/** An error with the HTTP status it answers with. */
export function httpError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

/**
 * The status an error answers with: its own; 504 for Playwright's timeout, a
 * figure whose page did not load or draw within RENDER_TIMEOUT (a busy site
 * or content service, or a figure too large to finish), which callers answer
 * as a gateway timeout, never the 500 watched as a fault; or 500.
 */
export const statusOf = (error: unknown): number => {
  if (!(error instanceof Error)) return 500;
  if ('status' in error && typeof error.status === 'number') return error.status;
  return error.name === 'TimeoutError' ? 504 : 500;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * What a failed render tells the caller: the message's first line, with any
 * address taken out. A failure inside the page arrives from Playwright with the
 * page's stack appended -- bundle file names and the address the service
 * reaches the site on -- and a failed navigation names that address, query and
 * analysis token included, on the first line itself ("net::ERR_CONNECTION_REFUSED
 * at http://..."): content-node passes this text on in a public answer.
 */
export const publicMessage = (error: unknown): string =>
  (messageOf(error).split('\n')[0] ?? '')
    .replace(/\s+at\s+[a-z][a-z0-9+.-]*:\/\/\S+/gi, '')
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '(an address)');

// ---- queue ---------------------------------------------------------------
let active = 0;
const waiting: {
  job: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}[] = [];

function schedule<T>(job: () => Promise<T>): Promise<T> {
  if (active >= CONCURRENCY && waiting.length >= MAX_QUEUE) {
    stats.rejected++;
    return Promise.reject(httpError(503, 'renderer saturated'));
  }
  return new Promise<T>((resolve, reject) => {
    waiting.push({ job, resolve: resolve as (value: unknown) => void, reject });
    pump();
  });
}

function pump() {
  while (active < CONCURRENCY) {
    const next = waiting.shift();
    if (!next) return;
    const { job, resolve, reject } = next;
    active++;
    job()
      .then(resolve, reject)
      .finally(() => {
        active--;
        pump();
      });
  }
}

// ---- cache ---------------------------------------------------------------
/** One figure as the handler asks for it: everything that decides its bytes. */
interface RenderParams {
  pathway: string;
  format: string;
  token: string;
  scale: number;
  subpathways: boolean;
  dark: boolean;
  select: string;
  highlight: string;
  layout: string;
  species: string;
  delay: number;
  maxSize: number;
}

function cacheKey({
  pathway,
  format,
  token,
  scale,
  subpathways,
  delay,
  maxSize,
  dark,
  select,
  layout,
  highlight = '',
  species = '',
}: Omit<RenderParams, 'highlight' | 'species'> & { highlight?: string; species?: string }) {
  // The token is part of the key rather than a reason not to cache: repeat
  // requests for the same analysis are exactly what a report generator makes.
  //
  // As JSON, not joined with spaces: joined, a highlight ending in a space and
  // a select starting with one gave the same key, so either figure could be
  // served for the other. Every key changed with it, once.
  return createHash('sha256')
    .update(
      JSON.stringify([
        CACHE_KEY,
        pathway,
        format,
        token,
        scale,
        subpathways,
        delay,
        maxSize,
        dark,
        select,
        layout,
        highlight,
        // Only when set, so every figure cached before it keeps its key.
        ...(species ? [species] : []),
        // A PNG or JPEG with maxSize was drawn at full size until spec 038
        // T020 fitted it: one cached before is not the fitted picture.
        ...(maxSize && (format === 'png' || format === 'jpeg') ? ['fitted'] : []),
        // Where the page's files came from: a figure drawn from the download
        // site is not served as one drawn from a release's own files, nor the
        // reverse. Only when set, as above.
        ...(FILES ? ['files'] : []),
        // An overview drawn with the licensed FoamTree has no logo: one drawn
        // with the public build is not served for it, nor one drawn with
        // another licensed build (the digest of its bytes). Only when set, as above.
        ...(LICENSED && !pathway ? [`foamtree ${LICENSED.digest}`] : []),
      ])
    )
    .digest('hex');
}

/**
 * Keeps a drawn figure in the cache, unless it is an overview drawn with the
 * public FoamTree where the server has the licensed one (foamtree.ts): that
 * one is answered, a logo being no reason to fail an export, but never kept,
 * so the next ask draws it again. Whether it was kept.
 */
async function keep(key: string, format: string, bytes: Buffer, problems: readonly string[]) {
  const why = unlicensed(problems);
  if (why) {
    console.error(`not cached: ${key}.${format} -- ${why}`);
    return false;
  }
  await toCache(key, format, bytes);
  return true;
}

async function fromCache(key: string, format: string) {
  const file = path.join(CACHE, `${key}.${format}`);
  try {
    await stat(file);
    const bytes = await readFile(file);
    // Mark it as used, so eviction drops what nobody asks for rather than what
    // happens to be oldest. relatime makes read atimes unreliable, so the
    // timestamp has to be set deliberately.
    const now = new Date();
    void utimes(file, now, now).catch(() => {});
    return bytes;
  } catch {
    return null;
  }
}

async function toCache(key: string, format: string, bytes: Buffer) {
  await mkdir(CACHE, { recursive: true });
  // Write then rename, so a reader never sees a half-written file.
  const file = path.join(CACHE, `${key}.${format}`);
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, bytes);
  const replaced = MAX_CACHE
    ? await stat(file).then(
        (info) => info.size,
        () => 0
      )
    : 0;
  await rename(temp, file);
  if (!MAX_CACHE) return;
  const total = await cacheTotal.afterWrite(bytes.length, replaced);
  if (total > MAX_CACHE) await evict();
}

/** Every cached figure, with its size and when it was last used, and their total. */
async function readCache() {
  const names = await readdir(CACHE).catch(() => []);
  const entries: { file: string; size: number; used: number }[] = [];
  let total = 0;
  for (const name of names) {
    if (name.endsWith('.tmp')) continue;
    const file = path.join(CACHE, name);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) continue;
    entries.push({ file, size: info.size, used: info.mtimeMs });
    total += info.size;
  }
  return { entries, total };
}

/** The cache's size, read from the folder only now and then (`CacheTotal`). */
const cacheTotal = new CacheTotal(async () => (await readCache()).total);

/**
 * Drop least-recently-used figures until the cache is back under its limit.
 *
 * Runs after a write that takes the running total past the limit, and reads the
 * directory to choose what goes and to set the total exactly.
 *
 * Evictions are logged. A cache that silently discards half of what it is asked
 * to keep looks exactly like a cache that is working.
 */
async function evict() {
  try {
    const { entries, total: found } = await readCache();
    let total = found;
    if (total <= MAX_CACHE) {
      cacheTotal.set(total);
      return;
    }

    // Down to 90%, not to exactly the limit, so the next write does not evict
    // again immediately.
    const target = MAX_CACHE * 0.9;
    entries.sort((a, b) => a.used - b.used);
    let removed = 0;
    let freed = 0;
    for (const entry of entries) {
      if (total <= target) break;
      if (
        await unlink(entry.file).then(
          () => true,
          () => false
        )
      ) {
        total -= entry.size;
        freed += entry.size;
        removed++;
      }
    }
    cacheTotal.set(total);
    stats.evicted += removed;
    console.log(
      `evicted ${removed} cached figure(s), ${(freed / 1024 ** 2).toFixed(1)} MB, ` +
        `cache now ${(total / 1024 ** 2).toFixed(1)} MB of ` +
        `${(MAX_CACHE / 1024 ** 2).toFixed(0)} MB`
    );
  } catch (error) {
    // A cache that cannot be tidied is not a reason to fail a render.
    console.error(`could not evict from the cache: ${messageOf(error)}`);
  }
}

// ---- renders -------------------------------------------------------------
// A request for something already rendering waits for that render instead of
// starting its own. Without this, a report generator asking several workers for
// the same pathway pays for it several times.
const inFlight = new Map<string, Promise<{ bytes: Buffer; cached: boolean; problems: string[] }>>();

/**
 * Whether the id is something the backend knows about.
 *
 * Costs about a request, against a browser and a timeout. A render page asked
 * for an id that does not resolve simply never becomes ready, so without this
 * a typo occupies a render slot until it times out -- and ids arrive from URLs,
 * so typos are the normal case rather than the exceptional one.
 *
 * Only the content service's answer that the id is not there (a 404, a 410)
 * makes it unknown. Any other refusal was taken for one, so a pathway asked
 * for while the content service was failing was answered "no such pathway"
 * (spec 018 T017): that is a check that could not run.
 */
export async function describePathway(pathway: string) {
  if (!pathway) return { known: true, schemaClass: '' }; // the genome-wide view takes no id
  try {
    const response = await fetch(`${BASE}/ContentService/data/query/${pathway}`, {
      method: 'GET',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404 || response.status === 410)
      return { known: false, schemaClass: '' };
    if (!response.ok) return { known: true, schemaClass: '' };
    // The class comes free: this request was already being made to find out
    // whether the id resolves, and it is what says whether `layout=reaction` can
    // mean anything for it.
    // Any JSON at all: only its class is read, if it has one.
    const body = (await response.json().catch(() => ({}))) as { schemaClass?: unknown };
    return { known: true, schemaClass: String(body.schemaClass ?? '') };
  } catch {
    // If the check itself cannot run, let the render decide rather than
    // refusing work over a transient failure of something incidental. The class
    // is unknown rather than wrong, so a view check cannot be made either.
    return { known: true, schemaClass: '' };
  }
}

async function renderCached(params: RenderParams) {
  const key = cacheKey(params);

  const cached = await fromCache(key, params.format);
  if (cached) {
    stats.hits++;
    return { bytes: cached, cached: true, problems: [] };
  }

  const pending = inFlight.get(key);
  if (pending) return { ...(await pending), coalesced: true };

  const { known, schemaClass } = await describePathway(params.pathway);
  if (!known) {
    throw httpError(404, `no such pathway: ${params.pathway}`);
  }
  // Checked here rather than at the edge of the handler because it is the same
  // request that establishes the id exists, and paying for it twice to refuse
  // slightly earlier would be a poor trade.
  if (params.layout === 'reaction' && schemaClass && !REACTION_CLASSES.has(schemaClass)) {
    throw httpError(
      400,
      `layout=reaction needs a reaction; ${params.pathway} is a ${schemaClass}. ` +
        'Ask for it without layout=reaction to draw the diagram it contains.'
    );
  }

  const work = schedule(() =>
    pages.use(
      async (held, nav) => {
        const { page } = held;
        const started = Date.now();
        const { bytes, state, problems, movable } = await render(page, {
          ...renderSettings,
          ...params,
          ...(nav === undefined ? {} : { nav }),
        });
        // The build a page loaded is the one its first figure reports.
        if (nav === undefined) held.loaded = state.build ?? null;
        await keep(key, params.format, bytes, problems);
        stats.rendered++;
        const drew = [
          state.view,
          state.elements && `${state.elements} elements`,
          state.groups && `${state.groups} groups`,
          state.frames && `${state.frames} frames`,
        ]
          .filter(Boolean)
          .join(', ');
        console.log(
          `rendered ${params.pathway || 'genome-wide'}.${params.format} ` +
            `${bytes.length}b ${((Date.now() - started) / 1000).toFixed(1)}s [${drew}]` +
            (problems.length ? ` (${problems.length} browser problem(s))` : '') +
            (nav === undefined ? '' : ' (held page)')
        );
        return { bytes, cached: false, movable, problems };
      },
      // A figure with a problem in its page (not a console error alone) is
      // answered as before, and its page replaced: the problem may be in what
      // the next figure would start from.
      verdict
    )
  );

  inFlight.set(key, work);
  try {
    return await work;
  } finally {
    inFlight.delete(key);
  }
}

/**
 * A fingerprint of the code this process is actually running.
 *
 * The image bakes these modules in, so `docker compose build` is a separate act
 * from merging and nothing connected the two: a fix could be merged and not
 * deployed, or a container could be quietly ahead of main, and the only way to
 * tell was to read the source on disk -- which is the CLI's copy, not the
 * container's, and therefore always agrees with you.
 *
 * A content hash rather than a git sha, because a sha has to be passed in at
 * build time and anything that has to be remembered eventually is not. This
 * cannot be forgotten: it is computed from the files themselves. Compare it
 * against a checkout with
 *
 *   cat <dir>/*.ts | grep -v spec | sha256sum
 *
 * taking the files in the same order -- sorted by name, which is what readdir
 * is sorted into below.
 */
function buildId() {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const names = readdirSync(here)
      // Specs excluded. They ship in the image -- the Dockerfile copies the
      // directory -- but they are not what the service does, and a fingerprint
      // that changes when a test is edited reports a deployment difference that
      // is not one. Caught by this very endpoint: adding service.spec.mjs moved
      // the hash without changing a line the service runs.
      .filter(isModule)
      .sort();
    const hash = createHash('sha256');
    for (const name of names) hash.update(readFileSync(path.join(here, name)));
    return { build: hash.digest('hex').slice(0, 12), modules: names.length };
  } catch {
    // Never fail a health check over its own metadata.
    return { build: 'unknown', modules: 0 };
  }
}

// ---- http ----------------------------------------------------------------
const app = express();
app.disable('x-powered-by');
// Express 4's parser, which Express 5 no longer defaults to: `x[y]=1` is a
// parameter named `x`, as every refusal below has always named it (spec 014 R7).
app.set('query parser', 'extended');

/** A refusal, or a failure, as the contract has it. */
/**
 * A refusal, kept by nobody: an error is never a figure's answer to reuse, and
 * a card's address that failed must not be held at the edge as its card
 * (spec 038 T020).
 */
const refuse = (res: Response, status: number, body: RenderRefusal) =>
  res.status(status).setHeader('Cache-Control', 'no-store').json(body);

app.get('/health', (_req, res) => {
  // So `site` says the site's build within a minute of it changing, figures
  // or none; the read itself is never waited on, so health answers at once
  // whatever the site is doing. Reuse off, nothing reads the site.
  if (REUSE) void siteBuild();
  res.json({
    ok: true,
    ...buildId(),
    base: BASE,
    cache: CACHE,
    cacheKey: CACHE_KEY,
    files: FILES ? 'local' : 'download site',
    outside: OUTSIDE ? { local: true, ...OUTSIDE.health() } : { local: false },
    active,
    waiting: waiting.length,
    ...stats,
    reuse: REUSE,
    // contracts/health.md (spec 018): reuse off, these are absent, not zero.
    ...(REUSE ? { ...pages.health(), site } : {}),
  } satisfies RenderHealth);
});

/** A name the route takes: letters, digits, `.`, `_` and `-`, and not dots alone. */
export const NAME = /^(?!\.+$)[\w.-]+$/;

// "genome-wide" rather than an empty path segment, so the URL says what it is.
const renderRoute = async (req: Request<{ name: string; ext: string }>, res: Response) => {
  const { name, ext } = req.params;
  // An identifier, or the genome-wide view: Express has decoded the name, and
  // a `/` or `?` in it would reach the content service's path and the render
  // page's query past every check below (review of 20 Nov). Answered as an id
  // that is not there.
  if (!NAME.test(name)) {
    return refuse(res, 404, { error: `no such pathway: ${name}` });
  }
  // `jpg` is the same picture under the name Java's enum also accepts, so a
  // caller moved from that endpoint keeps whichever spelling they already use.
  const format = ext.toLowerCase() === 'jpg' ? 'jpeg' : ext.toLowerCase();
  if (!isFormat(format)) {
    return refuse(res, 400, { error: `unknown format "${format}"`, formats: FORMATS });
  }

  const twice = repeated(req.query);
  if (twice.length) {
    return refuse(res, 400, {
      error: `${twice.map((k) => `"${k}"`).join(', ')} given more than once`,
      canonical: canonicalUrl(name, format, req.query),
    });
  }

  const unknown = Object.keys(req.query).filter((key) => !ACCEPTED.includes(key));
  if (unknown.length) {
    return refuse(res, 400, {
      error: `unknown parameter${unknown.length > 1 ? 's' : ''} ${unknown.map((u) => `"${u}"`).join(', ')}`,
      // Said rather than implied: a caller that has just been refused is the one
      // most likely to act on being told what to send instead.
      accepted: ACCEPTED,
      canonical: canonicalUrl(name, format, req.query),
    });
  }

  // After the unknown ones, so `x[y]` is named as the parameter it is not.
  const shaped = bracketed(req.query);
  if (shaped.length) {
    return refuse(res, 400, {
      error: shaped.map((k) => `"${k}" given with brackets; send it as ${k}=…`).join('; '),
      canonical: canonicalUrl(name, format, req.query),
    });
  }

  const badValues = badEnums(req.query);
  if (badValues.length) {
    return refuse(res, 400, {
      error: badValues.join('; '),
      canonical: canonicalUrl(name, format, req.query),
    });
  }

  const species = speciesProblem(name, req.query);
  if (species) {
    return refuse(res, 400, {
      error: species,
      // Without the species is the right URL for a pathway, which is its own
      // species. For the overview it would be the default species' -- a
      // figure of the wrong species, which is no suggestion at all.
      ...(name === 'genome-wide'
        ? {}
        : {
            canonical: canonicalUrl(
              name,
              format,
              Object.fromEntries(Object.entries(req.query).filter(([key]) => key !== 'species'))
            ),
          }),
    });
  }

  // select frames the figure on one event; highlight marks events on the whole
  // diagram. Together they would draw a crop with some of it marked, which
  // neither caller asked for.
  if (req.query['select'] && req.query['highlight']) {
    return refuse(res, 400, {
      error: '"select" and "highlight" cannot be used together',
      canonical: canonicalUrl(
        name,
        format,
        Object.fromEntries(Object.entries(req.query).filter(([key]) => key !== 'select'))
      ),
    });
  }

  const outOfRange = Object.keys(BOUNDS).filter(
    (key) => key in req.query && !inBounds(key, req.query[key])
  );
  if (outOfRange.length) {
    return refuse(res, 400, {
      error: outOfRange.map(boundsRule).join('; '),
      // These used to be clamped silently, so `scale=4` returned a smaller image
      // than asked for with a 200. The ceiling is real -- a diagram's coordinate
      // space is around 6000px, so scale 4 asks for a 320-megapixel canvas, which
      // renders rather than failing and costs the box a gigabyte -- but a caller
      // who wants more detail deserves to hear that they cannot have it.
      canonical: canonicalUrl(name, format, req.query),
    });
  }

  const params: RenderParams = {
    pathway: name === 'genome-wide' ? '' : name,
    format,
    token: typeof req.query['token'] === 'string' ? req.query['token'] : '',
    // 2 is both the default and the ceiling. A diagram's own coordinate space
    // is around 6000px, so scale 4 asks for a 320-megapixel canvas -- it does
    // render, which is worse than failing: one query string costs the box a
    // gigabyte and nobody has needed more detail than the default.
    scale: clamp(req.query['scale'] ?? 2, 0.25, 2, 2),
    subpathways: req.query['subpathways'] !== 'false',
    dark: req.query['dark'] === 'true',
    // Frames the figure on one event: a reaction page asks for its own reaction,
    // not the diagram around it.
    select: typeof req.query['select'] === 'string' ? req.query['select'] : '',
    // Events marked as selected on the whole diagram, nothing framed: how Java's
    // exporter draws a subpathway (its reactions) or a reaction on the diagram
    // that holds it. Comma-separated stable ids, handed to the page as given.
    highlight: typeof req.query['highlight'] === 'string' ? req.query['highlight'] : '',
    // The only layout worth naming: everything else the page decides for itself
    // from the id it is given. `layout` all the way through: renamed from
    // `view` on one side only (#277), it never reached the page, and every
    // reaction figure came out as the whole pathway diagram around it.
    layout: req.query['layout'] === 'reaction' ? 'reaction' : '',
    // Whose overview the genome-wide view draws (speciesProblem has checked it).
    species: typeof req.query['species'] === 'string' ? req.query['species'] : '',
    delay: clamp(req.query['delay'] ?? 1000, 50, 10_000, 1000),
    // 0 means "the diagram's own size", which is where its labels are legible.
    maxSize: clamp(req.query['maxSize'] ?? 0, 0, 8000, 0),
  };

  // Everything that determines the bytes is in the key, so it is also the
  // validator -- and answering here means a repeat download costs a round trip
  // rather than a render.
  const etag = `"${cacheKey(params)}"`;
  // A 304 says what the answer it stands for would have: the edge and a
  // browser refresh a card's lifetime from it.
  const cacheControl = figureCacheControl(format, req.originalUrl);
  if (req.headers['if-none-match'] === etag) {
    stats.served++;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', cacheControl);
    return res.status(304).end();
  }

  try {
    const { bytes, cached, problems } = await renderCached(params);
    stats.served++;
    // An overview drawn with the public FoamTree where the server has the
    // licensed one (keep): answered, but never as the figure its key names. No
    // validator, so no 304 stands for it later, and kept by no one, the edge
    // included, so the next ask draws it again.
    const fellBack = unlicensed(problems) !== undefined;
    res.setHeader('Content-Type', CONTENT_TYPE[format]);
    if (!fellBack) res.setHeader('ETag', etag);
    res.setHeader('X-Render-Cache', cached ? 'hit' : 'miss');
    // Never reused without asking first. Not a performance decision: the
    // expensive part is already cached on disk here, so answering a conditional
    // request is a 304 and one round trip.
    //
    // Anything longer let a figure outlive the renderer that drew it. `public`
    // meant Cloudflare stored one and kept serving it with the max-age it was
    // stored under; Cloudflare's Browser Cache TTL overrode what this sends
    // anyway (300s went out as 4h); and a download link's URL is never
    // revalidated by reloading the page, so a curator kept getting a 2000px GIF
    // after the full-size fix had shipped. The alternative was stamping a
    // version into every figure's URL, which worked and which nobody should have
    // to remember to bump.
    //
    // A pathway's link card is the exception (figureCacheControl): kept at the
    // edge for the release, so a link reader is answered there, not held to
    // `render_rate` or a cold render (spec 038 T020).
    res.setHeader('Cache-Control', fellBack ? 'no-store' : cacheControl);
    // A figure is public and read-only, and anyone can already ask for one
    // through the site -- CORS decides whether a *browser* may read the
    // response, not who may ask. Without it, a deployment served from a
    // different origin than its backend (the published artefact points at beta)
    // cannot fetch its own downloads, so the page can neither show progress nor
    // catch a failure. /ContentService already says the same thing.
    res.setHeader('Access-Control-Allow-Origin', '*');
    // Only safelisted headers are readable cross-origin, so without this the
    // page cannot see the name the server chose for the file, nor whether the
    // figure was already made. Both are things it displays.
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Render-Cache');
    res.setHeader(
      'Content-Disposition',
      `${ATTACHMENT.has(format) ? 'attachment' : 'inline'}; ` +
        `filename="${params.pathway || 'genome-wide'}.${format}"`
    );
    return res.end(bytes);
  } catch (error) {
    const status = statusOf(error);
    // A rejection is not a failure: it is the queue doing its job, and counting
    // it as a failure hides real ones in the noise of a busy period.
    // Logged as refused, not failed: the error log is read for faults.
    if (status === 503) {
      res.setHeader('Retry-After', '5');
      console.log(`refused ${name}.${format}: ${messageOf(error)}`);
    } else {
      stats.failed++;
      console.error(`failed ${name}.${format}: ${messageOf(error)}`);
    }
    return refuse(res, status, { error: publicMessage(error) });
  }
};

// ---- icons ---------------------------------------------------------------
// An icon's PNG (icon.ts): from the release's SVG, which the folder holds
// under RENDER_FILES and the download site otherwise, in the release the
// site's content service names. Drawn apart from the figures' queue: an icon
// takes a fraction of a second, and should not wait behind a diagram.
const drawIcon = limiter(2, 16);
const icons = new IconPngs({
  version: releaseVersion(BASE),
  svg: (version, id) => releaseSvg(version, id, FILES),
  draw: (svg, size) => drawIcon(async () => rasterise(await getBrowser(), svg, size)),
  cache: {
    get: (key) => fromCache(key, 'png'),
    put: (key, bytes) => toCache(key, 'png', bytes),
  },
  local: Boolean(FILES),
});

const iconRoute = async (req: Request<{ file: string }>, res: Response) => {
  const asked = iconRequest(req.params.file, req.query);
  if ('status' in asked) {
    const { status, ...body } = asked;
    return refuse(res, status, body);
  }
  const { id, height } = asked;
  try {
    const match = /^"([0-9a-f]{64})"$/.exec(req.headers['if-none-match'] ?? '');
    const { bytes, cached, key } = await icons.png(id, height, match?.[1]);
    res.setHeader('ETag', `"${key}"`);
    // An hour, and public: a PNG is the same for everyone and changes only
    // with the release, and an icon at the wrong release for an hour after
    // one is published is no harm. A figure's `no-cache` (above) is for files
    // that cost seconds to make and change when the renderer does.
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Render-Cache');
    if (bytes === null) return res.status(304).end();
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Render-Cache', cached ? 'hit' : 'miss');
    res.setHeader('Content-Disposition', `inline; filename="${id}.png"`);
    return res.end(bytes);
  } catch (error) {
    const status = statusOf(error);
    if (status === 503) res.setHeader('Retry-After', '5');
    // Headers for a PNG are not headers for a refusal.
    res.removeHeader('ETag');
    res.removeHeader('Cache-Control');
    if (status >= 500) console.error(`failed icon ${id}.png: ${messageOf(error)}`);
    return refuse(res, status, { error: publicMessage(error) });
  }
};

// Before the figures' route, though the two cannot meet: a figure's name has
// no `/` in it.
app.get('/render/icon/:file', iconRoute);

// The handler answers every failure of its own (its catch above); anything
// past that is Express 5's to answer, which waits on the handler's promise.
app.get('/render/:name.:ext', renderRoute);

/**
 * Only listen when run as a program, so the handlers can be imported and
 * exercised by a test.
 *
 * They could not be, and it cost: `repeated` was used and never imported, and
 * every gate passed -- because nothing in the suite ever executed a request.
 * content-node has been guarded this way all along; this brings the render
 * service into line.
 */
/**
 * Whether /health's build fingerprint hashes a file: a module, `.mjs` or `.ts`
 * (spec 013: a module renamed would drop out of the hash unseen), not a spec.
 * A declaration, so it is there however early the fingerprint is taken.
 */
export function isModule(name: string) {
  // A declaration (`.d.ts`) describes types for the checker; nothing runs it.
  return /\.(mjs|ts)$/.test(name) && !/\.(spec\.(mjs|ts)|d\.ts)$/.test(name);
}

export { app, cacheKey, keep, renderSettings };

/**
 * Whether Node was started with this file, whatever it is called: the test
 * was `endsWith('service.mjs')`, which a service renamed to `.ts` (spec 013)
 * fails, so it would load, never listen, and exit 0 -- a restart loop in its
 * container. Compared after symlinks are resolved, as Node resolves its own.
 * scripts/is-entry.mjs does the same for the scripts, but the service images
 * ship only this directory.
 */
function startedDirectly() {
  try {
    return (
      Boolean(process.argv[1]) &&
      realpathSync(process.argv[1] as string) === realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

const started = startedDirectly();
// A mistyped folder would otherwise fail every render after the full timeout,
// with /health saying the files are local. Checked only when the service is
// started, so a test importing this module is never stopped by the shell's
// RENDER_FILES.
if (started && FILES && !statSync(FILES, { throwIfNoEntry: false })?.isDirectory()) {
  console.error(`RENDER_FILES is not a directory: ${FILES}`);
  process.exit(2);
}
const server = started
  ? app.listen(PORT, HOST, () => {
      console.log(`render service on http://${HOST}:${PORT}`);
      console.log(`  rendering against ${BASE}`);
      console.log(`  cache ${CACHE} (key ${CACHE_KEY})`);
      // Said either way, so a server whose overview figures show FoamTree's
      // logo can tell from its log whether the file was found.
      if (LICENSED)
        console.log(
          `  overview drawn with the licensed FoamTree (${LICENSED.file}, build ${LICENSED.digest})`
        );
      else if (FOAMTREE_SETTING)
        console.warn(
          `  no readable file at RENDER_FOAMTREE (${FOAMTREE_SETTING}): public FoamTree`
        );
      else console.log('  overview drawn with the public FoamTree');
      console.log(`  ${CONCURRENCY} concurrent, ${MAX_QUEUE} queued before 503`);
      console.log(
        MAX_CACHE
          ? `  keeping up to ${(MAX_CACHE / 1024 ** 2).toFixed(0)} MB of figures`
          : `  cache size unbounded (RENDER_CACHE_MAX=0)`
      );
    })
  : null;

if (server) {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      server.close(() => {
        void (browser ? browser.close() : Promise.resolve()).then(() => process.exit(0));
      });
    });
  }
}
