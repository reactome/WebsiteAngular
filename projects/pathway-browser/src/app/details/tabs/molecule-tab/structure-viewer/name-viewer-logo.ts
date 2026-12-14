/**
 * Names the 3D viewer's logo link (spec 038, T013).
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
  };
  name();
  const observer = new MutationObserver(name);
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}
