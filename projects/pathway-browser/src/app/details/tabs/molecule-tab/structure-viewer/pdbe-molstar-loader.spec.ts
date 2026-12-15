import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The viewer's files, fetched once per page when a viewer is first made
// (spec 034, T006). jsdom fetches nothing, so the tests fire the elements'
// `load` and `error` themselves.

type Loader = typeof import('./pdbe-molstar-loader');

/** A fresh copy of the module: what it has loaded is kept per page. */
async function fresh(): Promise<Loader> {
  vi.resetModules();
  return import('./pdbe-molstar-loader');
}

const links = () => [...document.head.querySelectorAll('link[href*="pdbe-molstar"]')];
const scripts = () => [...document.head.querySelectorAll('script[src*="pdbe-molstar"]')];

function fire(element: Element | undefined, type: 'load' | 'error'): void {
  if (!element) throw new Error(`nothing to fire ${type} on`);
  element.dispatchEvent(new Event(type));
}

describe('loadPdbeMolstar', () => {
  beforeEach(() => {
    for (const element of [...links(), ...scripts()]) element.remove();
  });
  afterEach(() => {
    for (const element of [...links(), ...scripts()]) element.remove();
  });

  it('adds one script and one stylesheet, both of one version, however often it is asked', async () => {
    const { loadPdbeMolstar, PDBE_MOLSTAR_SCRIPT, PDBE_MOLSTAR_STYLESHEETS } = await fresh();
    const PDBE_MOLSTAR_STYLESHEET = PDBE_MOLSTAR_STYLESHEETS.light;
    expect(PDBE_MOLSTAR_SCRIPT).toBe(
      'https://cdn.jsdelivr.net/npm/pdbe-molstar@3.5.0/build/pdbe-molstar-plugin.js'
    );
    expect(PDBE_MOLSTAR_STYLESHEET).toBe(
      'https://cdn.jsdelivr.net/npm/pdbe-molstar@3.5.0/build/pdbe-molstar-light.css'
    );

    void loadPdbeMolstar();
    void loadPdbeMolstar();
    expect(links().map((l) => l.getAttribute('href'))).toEqual([PDBE_MOLSTAR_STYLESHEET]);
    expect(links()[0]?.getAttribute('rel')).toBe('stylesheet');
    expect(scripts().map((s) => s.getAttribute('src'))).toEqual([PDBE_MOLSTAR_SCRIPT]);
  });

  it("shows the site's theme, and follows it while the viewer is open", async () => {
    const { loadPdbeMolstar, showPdbeMolstarSkin, PDBE_MOLSTAR_STYLESHEETS } = await fresh();
    showPdbeMolstarSkin(true);
    void loadPdbeMolstar();
    expect(links().map((l) => l.getAttribute('href'))).toEqual([PDBE_MOLSTAR_STYLESHEETS.dark]);

    fire(links()[0], 'load');

    // The new skin goes in beside the old, which goes once the new one loads.
    showPdbeMolstarSkin(false);
    const hrefs = () => links().map((l) => l.getAttribute('href'));
    expect(hrefs()).toEqual([PDBE_MOLSTAR_STYLESHEETS.dark, PDBE_MOLSTAR_STYLESHEETS.light]);
    fire(links()[1], 'load');
    expect(hrefs()).toEqual([PDBE_MOLSTAR_STYLESHEETS.light]);
  });

  it('keeps the skin it has when the other fails to arrive', async () => {
    const { loadPdbeMolstar, showPdbeMolstarSkin, PDBE_MOLSTAR_STYLESHEETS } = await fresh();
    const loading = loadPdbeMolstar();
    fire(links()[0], 'load');
    fire(scripts()[0], 'load');
    await loading;

    showPdbeMolstarSkin(true);
    fire(links()[1], 'error');
    const hrefs = () => links().map((l) => l.getAttribute('href'));
    expect(hrefs(), 'the light one stays').toEqual([PDBE_MOLSTAR_STYLESHEETS.light]);

    // And a later switch is tried again from there.
    showPdbeMolstarSkin(false);
    showPdbeMolstarSkin(true);
    fire(links()[1], 'load');
    expect(hrefs()).toEqual([PDBE_MOLSTAR_STYLESHEETS.dark]);
    // Loaded, the viewer adds nothing more.
    await loadPdbeMolstar();
    expect(links()).toHaveLength(1);
  });

  it('settles only when both have loaded', async () => {
    const { loadPdbeMolstar } = await fresh();
    let done = false;
    const loading = loadPdbeMolstar().then(() => (done = true));

    fire(scripts()[0], 'load');
    await new Promise((resolve) => setTimeout(resolve, 0)); // every pending callback has run
    expect(done, 'the stylesheet is still on its way').toBe(false);

    fire(links()[0], 'load');
    await loading;
    expect(done).toBe(true);
    // And once loaded, a later viewer adds nothing.
    await loadPdbeMolstar();
    expect(links()).toHaveLength(1);
    expect(scripts()).toHaveLength(1);
  });

  it('fails when either fails, and asks again only for the file that failed', async () => {
    const { loadPdbeMolstar } = await fresh();
    const failed = loadPdbeMolstar();
    const link = links()[0];
    fire(link, 'load');
    fire(scripts()[0], 'error');
    await expect(failed).rejects.toThrow(/did not load/);
    expect(scripts()).toHaveLength(0);
    expect(links(), 'the stylesheet that arrived stays').toEqual([link]);

    // A retry asks for the script alone: one that had arrived would run again.
    const retried = loadPdbeMolstar();
    expect(links()).toEqual([link]);
    expect(scripts()).toHaveLength(1);
    fire(scripts()[0], 'load');
    await expect(retried).resolves.toBeUndefined();
  });

  it('takes a failed stylesheet out and asks for it again, keeping the script', async () => {
    const { loadPdbeMolstar } = await fresh();
    const failed = loadPdbeMolstar();
    const script = scripts()[0];
    fire(links()[0], 'error');
    fire(script, 'load');
    await expect(failed).rejects.toThrow(/did not load/);
    expect(links()).toHaveLength(0);

    const retried = loadPdbeMolstar();
    expect(scripts()).toEqual([script]);
    expect(links()).toHaveLength(1);
    fire(links()[0], 'load');
    await expect(retried).resolves.toBeUndefined();
  });
});
