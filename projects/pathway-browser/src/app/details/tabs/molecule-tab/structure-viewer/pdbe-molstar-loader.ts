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

/** The page's one load of the viewer's files, while it is pending or once it has worked. */
let loading: Promise<void> | undefined;

/**
 * Adds the viewer's script and stylesheet to the page, once, and settles when
 * both have loaded. A failure is not kept: both elements are taken out again,
 * so the next call (a reader's retry) asks afresh rather than stacking copies.
 */
export function loadPdbeMolstar(doc: Document = document): Promise<void> {
  if (loading) return loading;

  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = PDBE_MOLSTAR_STYLESHEET;
  const script = doc.createElement('script');
  script.src = PDBE_MOLSTAR_SCRIPT;

  const attempt = Promise.all([settled(link), settled(script)]).then(
    () => undefined,
    (error: unknown) => {
      link.remove();
      script.remove();
      loading = undefined;
      throw error;
    }
  );
  loading = attempt;
  doc.head.append(link, script);
  return attempt;
}

/** Settles on the element's load, or rejects on its error. */
function settled(element: HTMLLinkElement | HTMLScriptElement): Promise<void> {
  return new Promise((resolve, reject) => {
    element.addEventListener('load', () => resolve(), { once: true });
    element.addEventListener(
      'error',
      () => reject(new Error(`pdbe-molstar: ${element.tagName.toLowerCase()} did not load`)),
      { once: true }
    );
  });
}
