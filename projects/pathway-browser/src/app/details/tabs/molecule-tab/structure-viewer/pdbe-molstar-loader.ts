/**
 * PDBe Molstar, the 3D structure viewer, fetched the first time a viewer is
 * made rather than by every page (spec 034, R3).
 *
 * It used to be a `<script>` and a stylesheet in `src/index.html`: 1.8 MB, and a
 * blocking script in `<head>`, on every page of the site for the one component
 * that uses it. The script and the stylesheet are one version now; the
 * stylesheet was 3.3.0 beside a 3.5.0 script.
 */
const BUILD = 'https://cdn.jsdelivr.net/npm/pdbe-molstar@3.5.0/build';
export const PDBE_MOLSTAR_SCRIPT = `${BUILD}/pdbe-molstar-plugin.js`;
/**
 * Its two skins: the viewer's panels and menus, which its own background
 * option does not reach. Molstar's own is the dark one; 3.5.0 names no other.
 */
export const PDBE_MOLSTAR_STYLESHEETS = {
  light: `${BUILD}/pdbe-molstar-light.css`,
  dark: `${BUILD}/pdbe-molstar.css`,
} as const;

/** The skin the site's theme asks for, and the stylesheet showing it, once added. */
let skin: keyof typeof PDBE_MOLSTAR_STYLESHEETS = 'light';
let skinLink: HTMLLinkElement | undefined;

/**
 * Shows the viewer in the site's theme: its panels were light on a dark site.
 * One not yet added is added in this skin. One already on the page is
 * replaced, so an open viewer follows the theme switch: the new stylesheet is
 * added beside the old, which goes once the new one has loaded, so the panels
 * are never left unstyled while it arrives, or at all if it fails (the old
 * skin stays).
 */
export function showPdbeMolstarSkin(dark: boolean, doc: Document = document): void {
  skin = dark ? 'dark' : 'light';
  const href = PDBE_MOLSTAR_STYLESHEETS[skin];
  const shown = skinLink;
  if (!shown || shown.getAttribute('href') === href) return;
  const next = doc.createElement('link');
  next.rel = 'stylesheet';
  next.href = href;
  skinLink = next;
  next.addEventListener('load', () => shown.remove(), { once: true });
  next.addEventListener(
    'error',
    () => {
      next.remove();
      if (skinLink === next) skinLink = shown;
    },
    { once: true }
  );
  shown.after(next);
}

/**
 * Each file's one load on this page, while it is pending or once it has
 * worked. Kept apart, so a retry asks again only for the file that failed: a
 * script that did arrive is not run a second time.
 */
let stylesheet: Promise<void> | undefined;
let script: Promise<void> | undefined;

/**
 * Adds the viewer's script and stylesheet to the page, once, and settles when
 * both have loaded. A failure is not kept: the element that failed is taken
 * out again, so the next call (a reader's retry) asks for that file afresh
 * rather than stacking copies.
 */
export function loadPdbeMolstar(doc: Document = document): Promise<void> {
  stylesheet ??= add(
    doc,
    () => {
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = PDBE_MOLSTAR_STYLESHEETS[skin];
      skinLink = link;
      return link;
    },
    () => {
      stylesheet = undefined;
      // Unless a theme switch has already put another in its place.
      if (!skinLink?.isConnected) skinLink = undefined;
    }
  );
  script ??= add(
    doc,
    () => {
      const element = doc.createElement('script');
      element.src = PDBE_MOLSTAR_SCRIPT;
      return element;
    },
    () => (script = undefined)
  );
  return Promise.all([stylesheet, script]).then(() => undefined);
}

/** Adds the element to `<head>`; settles on its load, or forgets it on its error. */
function add(
  doc: Document,
  make: () => HTMLLinkElement | HTMLScriptElement,
  forget: () => void
): Promise<void> {
  const element = make();
  const loaded = new Promise<void>((resolve, reject) => {
    element.addEventListener('load', () => resolve(), { once: true });
    element.addEventListener(
      'error',
      () => {
        element.remove();
        forget();
        reject(new Error(`pdbe-molstar: ${element.tagName.toLowerCase()} did not load`));
      },
      { once: true }
    );
  });
  doc.head.append(element);
  return loaded;
}
