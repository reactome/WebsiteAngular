import {
  Component,
  AfterViewInit,
  OnDestroy,
  ElementRef,
  PLATFORM_ID,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { isPlatformBrowser } from '@angular/common';
import { withReportCheck } from './analysis-description';
import { withNamedGraphFields } from './content-description';
import { DarkService } from '../../../../pathway-browser/src/app/services/dark.service';

/** The Swagger UI bundle's global, loaded as a script: the options this page gives it. */
declare const SwaggerUIBundle: (options: {
  domNode: HTMLElement;
  url?: string;
  spec?: unknown;
  deepLinking: boolean;
  plugins?: (() => SwaggerPlugin)[];
}) => unknown;

/** What of Swagger UI's plugin system the page uses: a component wrapped. */
interface SwaggerPlugin {
  wrapComponents: Record<
    string,
    (
      original: unknown,
      system: {
        React: { createElement(type: unknown, props: object, ...children: unknown[]): unknown };
      }
    ) => (props: Record<string, unknown>) => unknown
  >;
}

/** An Immutable map, as Swagger UI hands an operation's properties to its components. */
function isImmutableMap(value: unknown): value is { set(key: string, value: unknown): unknown } {
  return (
    typeof value === 'object' && value !== null && 'set' in value && typeof value.set === 'function'
  );
}

/**
 * An operation's path drawn as text, not as a link: the path sits inside the
 * button that opens the operation, and a link inside a button is two controls
 * in one, which a keyboard or a screen reader cannot tell apart (axe's
 * nested-interactive, 126 on the Content Service page; spec 038, T011). Deep
 * linking stays on: the address still follows the operation opened, and a link
 * to one still opens it; only the link drawn round the path goes.
 */
const PATH_AS_TEXT = (): SwaggerPlugin => ({
  wrapComponents: {
    OperationSummaryPath:
      (original, { React }) =>
      (props) =>
        React.createElement(original, {
          ...props,
          operationProps: isImmutableMap(props['operationProps'])
            ? props['operationProps'].set('isDeepLinkingEnabled', false)
            : props['operationProps'],
        }),
  },
});

/**
 * A heading over the operations, for a screen reader's list of headings, not
 * drawn: Swagger UI heads its page with an h1 and each group of operations with
 * an h3, so the outline skipped a level (axe's heading-order; spec 038, T012).
 * Styled in place: the component's own styles do not reach what Swagger UI draws.
 */
const OPERATIONS_HEADING = (): SwaggerPlugin => ({
  wrapComponents: {
    operations:
      (original, { React }) =>
      (props) =>
        React.createElement(
          'div',
          {},
          React.createElement('h2', { style: VISUALLY_HIDDEN }, 'Operations'),
          React.createElement(original, props)
        ),
  },
});

const VISUALLY_HIDDEN = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
};

/**
 * Each service's description, under its own root. The content service's is the
 * one generated from the shared contract (spec 016, T028), which says what each
 * answer holds; the analysis service's is still its own.
 */
const DESCRIPTIONS: Record<string, string> = {
  ContentService: 'ContentService/openapi.json',
  AnalysisService: 'AnalysisService/v3/api-docs',
};

@Component({
  selector: 'app-swagger-page',
  templateUrl: './swagger-page.component.html',
  styleUrl: './swagger-page.component.scss',
})
export class SwaggerPageComponent implements AfterViewInit, OnDestroy {
  private route = inject(ActivatedRoute);

  readonly swaggerContainer = viewChild.required<ElementRef<HTMLDivElement>>('swaggerContainer');

  private serviceName = '';
  private isBrowser: boolean;

  constructor() {
    const platformId = inject(PLATFORM_ID);

    this.isBrowser = isPlatformBrowser(platformId);
    // Swagger UI draws its own dark theme under `html.dark-mode`; without it,
    // its light theme's dark grey text sat on the site's dark page at 1.5:1
    // (spec 038, T010). The class follows the site's theme while this page is
    // open, and goes with it (ngOnDestroy).
    if (this.isBrowser) {
      const dark = inject(DarkService);
      effect(() => document.documentElement.classList.toggle('dark-mode', dark.isDark()));
    }
    const name: unknown = this.route.snapshot.data['serviceName'];
    this.serviceName = typeof name === 'string' && name !== '' ? name : 'ContentService';
  }

  ngAfterViewInit() {
    if (!this.isBrowser) return;
    void this.loadSwaggerUI().catch((error) =>
      console.error('Could not load the Swagger UI', error)
    );
  }

  private async loadSwaggerUI() {
    await this.loadCss('assets/swagger-ui/swagger-ui.css');
    await this.loadScript('assets/swagger-ui/swagger-ui-bundle.js');

    // The spec comes from the origin we are served from, and from nowhere else.
    // Every public host (beta, release, reactome.org, the curator site)
    // reverse-proxies its own /AnalysisService and /ContentService, so
    // same-origin always resolves -- and where it does not, a visible failure is
    // the right outcome. Showing someone another deployment's API docs while
    // they believe they are reading this one's is worse than showing nothing.
    //
    // It also sidesteps a real trap: dev.reactome.org sits behind
    // mod_auth_openidc, which 302s /AnalysisService/v3/api-docs to Keycloak, and
    // that login response carries no Access-Control-Allow-Origin, so the browser
    // blocks the cross-origin XHR even for a logged-in user.
    //
    // ngAfterViewInit returns early off-browser, so window is always defined by
    // the time this runs.
    const url = `${window.location.origin}/${DESCRIPTIONS[this.serviceName] ?? `${this.serviceName}/v3/api-docs`}`;
    // The analysis service's description is Java's, written before a report
    // needed a person's check: read here and given with the report amended
    // (spec 031, T026). Where it cannot be read, Swagger UI is given the
    // address, and shows its own failure.
    //
    // The content service's is given with each graph class's fields naming the
    // graph classes they hold rather than following them, which Swagger UI could
    // not resolve without freezing the page (content-description.ts).
    const spec =
      this.serviceName === 'AnalysisService'
        ? await this.amended(url, withReportCheck)
        : this.serviceName === 'ContentService'
          ? await this.amended(url, withNamedGraphFields)
          : undefined;
    SwaggerUIBundle({
      domNode: this.swaggerContainer().nativeElement,
      ...(spec === undefined ? { url } : { spec }),
      // Follows `#/{tag}/{operationId}` in the address, so a link to one
      // operation opens it rather than the top of a 98-operation page.
      deepLinking: true,
      plugins: [PATH_AS_TEXT, OPERATIONS_HEADING],
    });
  }

  /** The service's description, amended for this page, or undefined. */
  private async amended(url: string, amend: (description: unknown) => unknown): Promise<unknown> {
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!response.ok) return undefined;
      return amend(await response.json());
    } catch {
      return undefined;
    }
  }

  private loadScript(src: string): Promise<void> {
    if (document.querySelector(`script[src="${src}"]`)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
      document.head.appendChild(script);
    });
  }

  private loadCss(href: string): Promise<void> {
    if (document.querySelector(`link[href="${href}"]`)) return Promise.resolve();
    return new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = () => resolve();
      document.head.appendChild(link);
    });
  }

  ngOnDestroy() {
    if (this.isBrowser) document.documentElement.classList.remove('dark-mode');
    this.swaggerContainer().nativeElement.innerHTML = '';
  }
}
