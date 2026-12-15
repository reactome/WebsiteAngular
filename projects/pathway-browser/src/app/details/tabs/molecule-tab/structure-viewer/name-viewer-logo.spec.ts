import { afterEach, describe, expect, it } from 'vitest';
import { nameViewerLogo, VIEWER_LOGO_NAME } from './name-viewer-logo';

// The shape Mol* draws: an empty link, by React, some time after the viewer
// is made, and again when it draws afresh.
function logo(): HTMLAnchorElement {
  const link = document.createElement('a');
  link.className = 'msp-logo';
  link.href = 'https://molstar.org';
  link.target = '_blank';
  return link;
}

/** MutationObserver calls back in a microtask. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve));

describe('nameViewerLogo', () => {
  let stop: (() => void) | undefined;
  afterEach(() => stop?.());

  it('names a logo already drawn', () => {
    const root = document.createElement('div');
    const link = root.appendChild(logo());
    stop = nameViewerLogo(root);
    expect(link.getAttribute('aria-label')).toBe(VIEWER_LOGO_NAME);
  });

  it('names a logo drawn later, deep inside the viewer, and a redrawn one', async () => {
    const root = document.createElement('div');
    stop = nameViewerLogo(root);
    const inner = root.appendChild(document.createElement('div'));
    const first = inner.appendChild(logo());
    await settle();
    expect(first.getAttribute('aria-label')).toBe(VIEWER_LOGO_NAME);

    first.remove();
    const second = inner.appendChild(logo());
    await settle();
    expect(second.getAttribute('aria-label')).toBe(VIEWER_LOGO_NAME);
  });

  it('leaves other links, and a logo that has a name, alone', async () => {
    const root = document.createElement('div');
    stop = nameViewerLogo(root);
    const other = root.appendChild(document.createElement('a'));
    const named = root.appendChild(logo());
    named.setAttribute('aria-label', 'Mol*');
    await settle();
    expect(other.hasAttribute('aria-label')).toBe(false);
    expect(named.getAttribute('aria-label')).toBe('Mol*');
  });

  it('stops watching when asked', async () => {
    const root = document.createElement('div');
    nameViewerLogo(root)();
    const link = root.appendChild(logo());
    await settle();
    expect(link.hasAttribute('aria-label')).toBe(false);
  });

  it("hides PDBe's logo beside the structure's name when it does not arrive", async () => {
    const root = document.createElement('div');
    stop = nameViewerLogo(root);
    const link = root.appendChild(document.createElement('a'));
    link.className = 'msp-pdbe-link';
    const image = link.appendChild(document.createElement('img'));
    image.src = 'https://logos.invalid/logo.png';
    await settle();
    expect(image.style.display).toBe('');
    image.dispatchEvent(new Event('error'));
    expect(image.style.display).toBe('none');
  });
});
