import { computed } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type FoamTreeBuild,
  FoamTreeBuildService,
  type FoamTreeClass,
  LICENSED_FOAMTREE,
  LICENSED_WAIT_MS,
  RETRY_MAX_MS,
  RETRY_MS,
  loadFoamTree,
} from './foamtree-build';

// The overview uses the licensed FoamTree where the server serves one, and
// the bundled public build in every other case. The licensed build is never
// in this repository, so each build here is a stand-in class.

class Licensed {}
class Bundled {}
const licensed = Licensed as unknown as FoamTreeClass;
const bundled = Bundled as unknown as FoamTreeClass;
const publicBuild = () => Promise.resolve({ FoamTree: bundled });

describe('the FoamTree build for the overview', () => {
  it('is the licensed one when the server serves it', async () => {
    const asked: string[] = [];
    const build = await loadFoamTree(
      (url) => (asked.push(url), Promise.resolve({ FoamTree: licensed, default: licensed })),
      publicBuild
    );
    expect(build).toEqual({ FoamTree: licensed, licensed: true });
    expect(asked).toEqual([LICENSED_FOAMTREE]);
  });

  it('is the bundled one when the server has none (404)', async () => {
    const build = await loadFoamTree(
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
      publicBuild
    );
    expect(build).toEqual({ FoamTree: bundled, licensed: false });
  });

  it('is the bundled one when the licensed one does not come in time', async () => {
    const started = Date.now();
    const build = await loadFoamTree(() => new Promise(() => {}), publicBuild, 50);
    expect(build).toEqual({ FoamTree: bundled, licensed: false });
    expect(Date.now() - started).toBeLessThan(LICENSED_WAIT_MS);
  });

  for (const [what, module] of [
    ['a module without FoamTree', { default: licensed }],
    ['a FoamTree that is not a class', { FoamTree: 'FoamTree' }],
    ['nothing', undefined],
  ] as const)
    it(`is the bundled one when the server answers ${what}`, async () => {
      const build = await loadFoamTree(() => Promise.resolve(module), publicBuild);
      expect(build).toEqual({ FoamTree: bundled, licensed: false });
    });
});

describe('the FoamTree build service', () => {
  class Loading extends FoamTreeBuildService {
    calls = 0;
    constructor(private readonly answers: (() => Promise<FoamTreeBuild>)[]) {
      super();
      this.load = () => this.answers[this.calls++]();
    }
  }
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  describe('after a load that failed', () => {
    const failing = () =>
      Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
    const succeeding = () => Promise.resolve({ FoamTree: bundled, licensed: false });
    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    // A template that calls ready() is run again only when a signal it read
    // changes (the app is zoneless), as a computed is: the computed here
    // stands for the overview's template.
    it('asks again, for a template that read ready(), rather than staying blank', async () => {
      const service = new Loading([failing, succeeding]);
      const overview = computed(() => service.ready());
      expect(overview()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(RETRY_MS);
      expect(overview()).toBeUndefined();
      expect(service.calls).toBe(2);
      await vi.advanceTimersByTimeAsync(0);
      expect(overview()).toEqual({ FoamTree: bundled, licensed: false });
    });

    it('does not ask again at once, however often the template runs', async () => {
      const service = new Loading([failing, succeeding]);
      service.ready();
      await vi.advanceTimersByTimeAsync(RETRY_MS - 1);
      for (let run = 0; run < 100; run++) service.ready();
      expect(service.calls).toBe(1);
    });

    it('waits twice as long after each failure, up to a limit', async () => {
      const service = new Loading(Array.from({ length: 12 }, () => failing));
      const overview = computed(() => service.ready());
      const asked: number[] = [];
      let waited = 0;
      overview();
      while (service.calls < 8 && waited < 10 * RETRY_MAX_MS) {
        const calls = service.calls;
        await vi.advanceTimersByTimeAsync(1000);
        waited += 1000;
        overview();
        if (service.calls > calls) asked.push(waited);
      }
      const gaps = asked.map((at, i) => at - (asked[i - 1] ?? 0));
      expect(gaps).toEqual([2000, 4000, 8000, 16000, 32000, RETRY_MAX_MS, RETRY_MAX_MS]);
    });
  });

  it('loads once when the load succeeds', async () => {
    const service = new Loading([() => Promise.resolve({ FoamTree: licensed, licensed: true })]);
    service.ready();
    await settled();
    service.ready();
    service.ready();
    expect(service.ready()).toEqual({ FoamTree: licensed, licensed: true });
    expect(service.calls).toBe(1);
  });
});
