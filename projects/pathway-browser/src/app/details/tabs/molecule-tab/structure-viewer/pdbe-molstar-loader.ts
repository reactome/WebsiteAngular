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
export const PDBE_MOLSTAR_STYLESHEET = `${BUILD}/pdbe-molstar-light.css`;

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
      link.href = PDBE_MOLSTAR_STYLESHEET;
      return link;
    },
    () => (stylesheet = undefined)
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
