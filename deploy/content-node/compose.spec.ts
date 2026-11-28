import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * content-node as compose runs it: the folders it writes (spec 033 T006,
 * contracts/settings.md). The custom interactors' token store is kept for good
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

describe('content-node in compose: the interactor operations’ folders', () => {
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

  it('mounts no folder of this checkout read-write', () => {
    const local = mounts.filter((m) => !m.readOnly && /(^|[:-])\.\//.test(m.source));
    expect(local).toEqual([]);
  });
});
