/**
 * What measure-weight.ts measures and how it writes it down (spec 034,
 * research "Measuring"): the eight pages of the spec's table, the bytes that
 * crossed the wire for each, and the table in data-weight.md that keeps one
 * column per run.
 *
 * Nothing here opens a browser, so the arithmetic and the table are checked
 * by weight.spec.ts without one.
 */
import { parseArgs } from 'node:util';

/** One page of the spec's table: its row label and its path on the site. */
export interface Page {
  readonly label: string;
  readonly path: string;
  /** The results page: its path takes an analysis token. */
  readonly analysis?: true;
}

/** The spec's eight pages, in the order of its table (5 Dec 2026). */
export const PAGES: readonly Page[] = [
  { label: 'Home', path: '/' },
  { label: 'Search for TP53', path: '/content/query?q=TP53' },
  { label: 'Detail page, a protein (TP53)', path: '/content/detail/R-HSA-69488' },
  { label: 'Detail page, a pathway', path: '/content/detail/R-HSA-109581' },
  { label: 'Pathway Browser, an illustration', path: '/PathwayBrowser/R-HSA-109581' },
  { label: 'Pathway Browser, a diagram', path: '/PathwayBrowser/R-HSA-6804756' },
  { label: 'Analysis form', path: '/PathwayBrowser?analysisTab=qualitative' },
  { label: 'Analysis results', path: '/PathwayBrowser/R-HSA-5663202?analysis=', analysis: true },
];

/**
 * The few UniProt accessions a results page is made from when no token is
 * given: a small qualitative run, enough to colour the pathway the results
 * page opens on.
 */
export const SAMPLE_IDENTIFIERS = ['P04637', 'P38398', 'P01116', 'P00533', 'Q00987', 'P31749'];

/** A megabyte as the spec counts it: 1,048,576 bytes. */
export const MB = 1_048_576;

/** One response as the DevTools protocol reported it. */
export interface Response {
  readonly url: string;
  readonly type: string;
  /** Bytes on the wire, headers included (`encodedDataLength`). */
  readonly bytes: number;
}

/** A page's measurement: every finished response, and the largest. */
export interface Weight {
  readonly requests: number;
  readonly bytes: number;
  readonly largest: readonly Response[];
}

/**
 * The weight of one page: a response counts once it has both its headers and
 * its end (the 5 Dec script's rule), so one that failed or never finished is
 * left out.
 */
export function weigh(responses: readonly Partial<Response>[], largest = 12): Weight {
  const finished = responses.filter(
    (r): r is Response => typeof r.url === 'string' && typeof r.bytes === 'number'
  );
  return {
    requests: finished.length,
    bytes: finished.reduce((sum, r) => sum + r.bytes, 0),
    largest: [...finished].sort((a, b) => b.bytes - a.bytes).slice(0, largest),
  };
}

/** A table cell: megabytes to two places, and the request count. */
export function cell(weight: Pick<Weight, 'requests' | 'bytes'>): string {
  return `${(weight.bytes / MB).toFixed(2)} MB (${weight.requests})`;
}

/** Splits a Markdown table row into its trimmed cells. */
function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

/** A table laid out as Prettier lays it out: padded, the first column left-aligned. */
function layout(rows: readonly (readonly string[])[]): string[] {
  const widths = (rows[0] ?? []).map((_, i) =>
    Math.max(3, ...rows.map((row) => (row[i] ?? '').length))
  );
  const line = (row: readonly string[]) =>
    `| ${widths.map((w, i) => (i === 0 ? (row[i] ?? '').padEnd(w) : (row[i] ?? '').padStart(w))).join(' | ')} |`;
  const rule = `| ${widths.map((w, i) => (i === 0 ? '-'.repeat(w) : '-'.repeat(w - 1) + ':')).join(' | ')} |`;
  const [head, ...body] = rows;
  return [line(head ?? []), rule, ...body.map(line)];
}

/**
 * The Markdown with `column` set to `values` (row label to cell) in its first
 * table: replaced if a column of that name is there, added on the right if
 * not, and a row added for a page the table lacks. Without a table, one is
 * added at the end. Everything outside the table is kept as it is.
 */
export function setColumn(
  markdown: string,
  column: string,
  values: ReadonlyMap<string, string>
): string {
  const lines = markdown.split('\n');
  // A line in a fenced code block is never the table, though it starts with a bar.
  let fenced = false;
  const start = lines.findIndex((l) => {
    if (/^\s*(```|~~~)/.test(l)) fenced = !fenced;
    return !fenced && l.trimStart().startsWith('|');
  });
  let end = start;
  while (end !== -1 && end < lines.length && (lines[end] ?? '').trimStart().startsWith('|')) end++;
  const table =
    start === -1
      ? [['Page']]
      : lines
          .slice(start, end)
          .filter((_, i) => i !== 1)
          .map(cells);
  const head = table[0] ?? ['Page'];
  let at = head.indexOf(column);
  if (at === -1) {
    at = head.length;
    head.push(column);
  }
  const body = table.slice(1);
  for (const [label, value] of values) {
    let row = body.find((r) => r[0] === label);
    if (!row) {
      row = [label];
      body.push(row);
    }
    row[at] = value;
  }
  const rows = [head, ...body].map((row) => head.map((_, i) => row[i] ?? ''));
  const laid = layout(rows);
  if (start === -1)
    return `${markdown.replace(/\n*$/, '')}${markdown.trim() ? '\n\n' : ''}${laid.join('\n')}\n`;
  return [...lines.slice(0, start), ...laid, ...lines.slice(end)].join('\n');
}

/** The command line, checked: an unknown flag or a bad origin is refused. */
export interface Options {
  /** The site's origin, nothing after it: `https://site.example`. */
  readonly origin: string;
  readonly token: string | undefined;
  readonly column: string;
  readonly out: string;
  readonly json: string | undefined;
  /** An address the origin's host name is resolved to, its certificate then not checked. */
  readonly mapTo: string | undefined;
}

export function options(args: readonly string[], today: string, out: string): Options {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      token: { type: 'string' },
      column: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'string' },
      'map-to': { type: 'string' },
    },
  });
  if (positionals.length !== 1)
    throw new Error('give the site origin, and only it, as the argument');
  const url = new URL(positionals[0] ?? '');
  if (!/^https?:$/.test(url.protocol) || url.pathname !== '/' || url.search || url.hash)
    throw new Error(`not an origin: ${positionals[0]}`);
  return {
    origin: url.origin,
    token: values.token,
    column: values.column ?? `Measured ${today}`,
    out: values.out ?? out,
    json: values.json,
    mapTo: values['map-to'],
  };
}

/** The analysis token in an AnalysisService answer, or why there is none. */
export function tokenOf(answer: unknown): string {
  if (typeof answer === 'object' && answer !== null && 'summary' in answer) {
    const summary: unknown = answer.summary;
    if (typeof summary === 'object' && summary !== null && 'token' in summary) {
      const token: unknown = summary.token;
      if (typeof token === 'string' && token) return token;
    }
  }
  throw new Error('the analysis answered without a token');
}
