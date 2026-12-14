export interface ExternalLink {
  label: string;
  link: string;
}

export interface NavLink extends ExternalLink {
  external?: boolean;
  dropdownLinks?: Record<string, NavLink>;
}

export interface NavOption extends NavLink {
  icon?: string;
  /** The heading the footer gives this menu, where it differs from the header's `label`. */
  footerLabel?: string;
}

// [routerLink] treats its whole input as a path, so a link like
// "/PathwayBrowser?analysisTab=species" gets URL-encoded verbatim instead of
// being parsed into a route + query params. Split it up front so templates
// can bind [routerLink]="linkPath(x)" [queryParams]="linkQueryParams(x)".
// Also normalizes a missing leading slash, since nav-options.json entries are
// inconsistent about including one and a relative routerLink resolves
// against the current route rather than the app root.
export function linkPath(link: string): string {
  const [path = link] = link.split('?');
  return path.startsWith('/') ? path : '/' + path;
}

export function linkQueryParams(link: string): Record<string, string> {
  const query = link.split('?')[1];
  if (!query) return {};
  const params: Record<string, string> = {};
  for (const pair of query.split('&')) {
    const [key, value] = pair.split('=');
    if (key) params[decodeURIComponent(key)] = decodeURIComponent(value ?? '');
  }
  return params;
}
