import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { workerLimits } from '../../tools/content-node/custom-interactors-worker.ts';

/**
 * content-node as compose runs it: the folders it writes (spec 033 T006,
 * contracts/settings.md; spec 031's claim log). The custom interactors' token store is kept for good
 * and holds what people uploaded, so it must never land in this checkout.
 */
const compose = readFileSync(join(__dirname, '../../docker-compose.yml'), 'utf8');
const start = compose.indexOf('\n  content-node:\n');
// To the next service: the next key at two spaces' indent.
const next = /\n {2}[a-z][a-z-]*:\n/g;
next.lastIndex = start + 1;
const service = compose.slice(start, next.exec(compose)?.index ?? compose.length);
const topVolumes = compose.slice(compose.indexOf('\nvolumes:\n'));
const mounts = [...service.matchAll(/^ {6}- (\$\{[^}]+\}|[^:\s]+):([^:\s]+)(:ro)?$/gm)].map(
  ([, source = '', target = '', ro]) => ({ source, target, readOnly: ro !== undefined })
);

describe('content-node in compose: the folders it writes', () => {
  it('is there', () => {
    expect(start, 'no content-node service in docker-compose.yml').toBeGreaterThan(-1);
  });

  it.each([
    ['PSICQUIC_CACHE_DIR', '/data/psicquic-cache', 'PSICQUIC_CACHE', 'psicquic-cache-unset'],
    [
      'CUSTOM_INTERACTORS_DIR',
      '/data/custom-interactors',
      'CUSTOM_INTERACTORS',
      'custom-interactors-unset',
    ],
  ])('mounts the host’s %s read-write at %s', (hostSetting, target, setting, fallback) => {
    const mount = mounts.find((m) => m.target === target);
    expect(mount, `no mount at ${target}`).toBeDefined();
    expect(mount?.readOnly).toBe(false);
    // Unset, a named volume, declared below: never a folder of the checkout.
    expect(mount?.source).toBe(`\${${hostSetting}:-${fallback}}`);
    expect(topVolumes).toMatch(new RegExp(`^ {2}${fallback}:$`, 'm'));
    // The service's setting only when the host names a folder, so an unset one turns the feature off.
    expect(service).toContain(`- ${setting}=\${${hostSetting}:+${target}}`);
  });

  // "Claim your work" (spec 031): the claim log is the record of every work
  // Reactome added to an ORCID record, so it outlives the container.
  it('mounts the host’s ORCID_CLAIMS_DIR read-write, and names the claim log in it only when set', () => {
    const mount = mounts.find((m) => m.target === '/data/orcid-claims');
    expect(mount, 'no mount at /data/orcid-claims').toBeDefined();
    expect(mount?.readOnly).toBe(false);
    expect(mount?.source).toBe('${ORCID_CLAIMS_DIR:-orcid-claims-unset}');
    expect(topVolumes).toMatch(/^ {2}orcid-claims-unset:$/m);
    expect(service).toContain(
      '- ORCID_CLAIM_LOG=${ORCID_CLAIMS_DIR:+/data/orcid-claims/claims.jsonl}'
    );
  });

  it('mounts no folder of this checkout read-write', () => {
    const local = mounts.filter((m) => !m.readOnly && /(^|[:-])\.\//.test(m.source));
    expect(local).toEqual([]);
  });
});

/**
 * What each custom interactors worker holds at most besides its heap, in
 * MiB, as spec 033 T023's second review measured it: an upload's worker up
 * to 800 more (2,461 MB at a 1,664 MB heap: 50 MB of one pair repeated,
 * the largest content with a file under the day's quota); a token read the
 * file's bytes as read, up to the store's 500 MB bound, before they are
 * text; a custom PSICQUIC service's reader the answer's bytes handed to it,
 * up to CUSTOM_PSICQUIC_MAX_BYTES (16 MiB), and its text, with room.
 */
const BESIDES = { upload: 800, read: 500, service: 100 };

/**
 * The room the service's own thread has above every worker at its worst,
 * in MiB: its heap is not bounded, and holds its caches and up to four
 * uploads' bodies waiting for a worker. T023's third review measured its
 * peak, four 50 MB forms waiting at once, at 0.94 to 1.03 GiB resident
 * (the measuring client's own copy of the form among it): half a GiB more
 * for what it holds besides. Custom PSICQUIC reads add at most 128 MiB of
 * answers fetched or waiting for a worker (answersHeld, 8 of 16 MiB); a
 * read holds a place in that budget from its first fetch to its last
 * answer, so at most 8 reads hold entities, each up to
 * CUSTOM_PSICQUIC_READ_MAX_BYTES (8 MiB) and the answer joined from them,
 * as UTF-16 at worst (32 MiB each): some 400 MiB, inside that half GiB
 * with the uploads' peak below 1.1 GiB.
 */
const MAIN_HEADROOM = 1536;

describe('content-node in compose: its memory', () => {
  it('is bounded above every custom interactors worker at its heap, with room for the service besides', () => {
    const limit = /^ {4}mem_limit: \$\{CONTENT_NODE_MEM_LIMIT:-(\d+)([mg])\}$/m.exec(service);
    expect(limit, 'no mem_limit with a CONTENT_NODE_MEM_LIMIT default').not.toBeNull();
    const mib = Number(limit?.[1]) * (limit?.[2] === 'g' ? 1024 : 1);
    const workers =
      workerLimits.workers * (workerLimits.heapMb + BESIDES.upload) +
      workerLimits.readers * (workerLimits.readHeapMb + BESIDES.read) +
      workerLimits.services * (workerLimits.serviceHeapMb + BESIDES.service);
    expect(mib - workers).toBeGreaterThanOrEqual(MAIN_HEADROOM);
  });
});
