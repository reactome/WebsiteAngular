import {
  ApplicationRef,
  createComponent,
  type ComponentRef,
  type EnvironmentInjector,
  type Type,
} from '@angular/core';

/**
 * Site components a content page can include by writing their tag in its
 * markdown, on a line of its own (or inline, around the words to show until it
 * has drawn, for one that projects its content):
 *
 *     <reactome-species-stats view="counts">
 *     </reactome-species-stats>
 *
 * A content body is HTML set with innerHTML, which Angular never compiles, so a
 * component's own selector written there would be an inert element. Each tag
 * here is found after the body is drawn and the component made inside it, its
 * attributes passed as inputs. Loaded only when a page uses one.
 */
const COMPONENTS: Readonly<Record<string, () => Promise<Type<unknown>>>> = {
  'reactome-species-stats': () =>
    import('../shared/species-stats/species-stats.component').then((m) => m.SpeciesStatsComponent),
  'reactome-species-range': () =>
    import('../shared/species-stats/species-range.component').then((m) => m.SpeciesRangeComponent),
};

/** Whether a rendered body includes any of them. */
export function hasContentComponents(html: string): boolean {
  return Object.keys(COMPONENTS).some((tag) => html.includes(`<${tag}`));
}

/**
 * Makes each included component in `root`, attached to the application so it
 * is checked like any other view. The caller destroys what this returns when
 * the body goes.
 */
export async function mountContentComponents(
  root: HTMLElement,
  application: ApplicationRef,
  environmentInjector: EnvironmentInjector
): Promise<ComponentRef<unknown>[]> {
  const mounted: ComponentRef<unknown>[] = [];
  for (const [tag, load] of Object.entries(COMPONENTS)) {
    const hosts = [...root.querySelectorAll<HTMLElement>(tag)];
    if (!hosts.length) continue;
    const component = await load();
    for (const hostElement of hosts) {
      // Made once: a body drawn again replaces its elements, and these with it.
      if (hostElement.dataset['mounted']) continue;
      // Read before the component is made, which adds attributes of its own.
      const inputs = [...hostElement.attributes].map(({ name, value }) => [name, value] as const);
      // What the page wrote inside the tag, handed to the component to show
      // where it projects its content (a fallback while it loads); made inside
      // the host, the component would otherwise clear it.
      const written = [...hostElement.childNodes];
      hostElement.dataset['mounted'] = 'true';
      const ref = createComponent(component, {
        environmentInjector,
        hostElement,
        projectableNodes: [written],
      });
      for (const [name, value] of inputs) ref.setInput(name, value);
      application.attachView(ref.hostView);
      mounted.push(ref);
    }
  }
  return mounted;
}
