import { describe, expect, it } from 'vitest';
import {
  type FoamTreeBuild,
  FoamTreeBuildService,
  type FoamTreeClass,
  LICENSED_FOAMTREE,
  LICENSED_WAIT_MS,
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

  it('asks again after a load that failed, rather than staying blank', async () => {
    const error = console.error;
    console.error = () => undefined;
    try {
      const service = new Loading([
        () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
        () => Promise.resolve({ FoamTree: bundled, licensed: false }),
      ]);
      expect(service.ready()).toBeUndefined();
      await settled();
      expect(service.ready()).toBeUndefined();
      await settled();
      expect(service.ready()).toEqual({ FoamTree: bundled, licensed: false });
      expect(service.calls).toBe(2);
    } finally {
      console.error = error;
    }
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
