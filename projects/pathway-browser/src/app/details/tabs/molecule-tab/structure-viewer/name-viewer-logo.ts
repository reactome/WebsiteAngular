/**
 * Names the 3D viewer's logo link (spec 038, T013), and hides a logo of
 * PDBe's that does not arrive.
 *
 * Mol*, inside PDBe Molstar, draws its logo as an empty link to its website
 * (`<a class="msp-logo" href="https://molstar.org" target="_blank">`) while it
 * has nothing loaded, so a screen reader announced a nameless link. The viewer
 * is a third-party bundle we load as it is; the link is named here as it
 * appears, and again whenever the viewer draws it afresh.
 *
 * Returns what stops the watching.
 */
export const VIEWER_LOGO_NAME = 'Mol* website (opens in a new tab)';

export function nameViewerLogo(root: HTMLElement): () => void {
  const name = () => {
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a.msp-logo')) {
      if (!link.hasAttribute('aria-label') && !link.textContent.trim())
        link.setAttribute('aria-label', VIEWER_LOGO_NAME);
    }
    // PDBe's logo beside the structure's name, from an address PDBe has
    // since moved: a broken image there, in every theme (15 Dec 2026). One
    // that does not arrive is hidden; the name beside it is the link.
    for (const image of root.querySelectorAll<HTMLImageElement>('.msp-pdbe-link img')) {
      if (image.dataset['watched']) continue;
      image.dataset['watched'] = 'yes';
      // Inline, so no rule of the viewer's own stylesheet shows it again.
      const hide = () => image.style.setProperty('display', 'none');
      if (image.complete && image.naturalWidth === 0 && image.getAttribute('src')) hide();
      else image.addEventListener('error', hide, { once: true });
    }
  };
  name();
  const observer = new MutationObserver(name);
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}
