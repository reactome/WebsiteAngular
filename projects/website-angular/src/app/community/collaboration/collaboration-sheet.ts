/**
 * The curators' list of pathways seeking reviewers, read from the Google Sheet
 * they keep it in (published as HTML).
 *
 * Columns are found by their header, not by position. The page read them by
 * position, and when the curators added a ProjectID column every field moved
 * one along: the PDF's file name showed as the pathway and the pathways were
 * grouped by their curator's name (#1416).
 */

interface SheetLink {
  text: string;
  href: string;
}

/** One pathway, every column of its row. */
export interface ReviewPathway {
  /** The sheet's own row number. */
  row: string;
  projectId: string;
  pathway: string;
  pathwayUrl: string | undefined;
  word: SheetLink | undefined;
  pdf: SheetLink | undefined;
  curator: string;
  topic: string;
  contact: SheetLink | undefined;
}

interface SheetCell {
  text: string;
  links: SheetLink[];
}

/** Each column, by a test on its header with the spaces and underscores taken out. */
const COLUMNS = {
  row: (h: string) => h === 'row',
  projectId: (h: string) => h === 'projectid',
  word: (h: string) => h.includes('word'),
  pdf: (h: string) => h.includes('pdf'),
  pathway: (h: string) => h.startsWith('pathway'),
  curator: (h: string) => h.startsWith('curator'),
  topic: (h: string) => h.startsWith('topic'),
  contact: (h: string) => h.startsWith('contact'),
} as const;

type Column = keyof typeof COLUMNS;

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&#39;': "'",
  '&quot;': '"',
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': ' ',
};

function decode(text: string): string {
  return text.replace(/&(?:amp|#39|quot|lt|gt|nbsp);/g, (entity) => ENTITIES[entity] ?? entity);
}

/** Google wraps every link in its own redirect; the address is its `q`. */
function unwrap(href: string): string {
  const raw = decode(href);
  const redirect = /^https:\/\/www\.google\.com\/url\?q=([^&]+)/.exec(raw);
  return redirect?.[1] ? decodeURIComponent(redirect[1]) : raw;
}

function cells(rowHtml: string): SheetCell[] {
  return [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((match) => {
    const html = match[1] ?? '';
    const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(
      (link) => ({
        href: unwrap(link[1] ?? ''),
        text: decode((link[2] ?? '').replace(/<[^>]+>/g, '')).trim(),
      })
    );
    return { text: decode(html.replace(/<[^>]+>/g, '')).trim(), links };
  });
}

const header = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');

/**
 * The sheet's pathways in the sheet's order. Throws when the header row or the
 * pathway column cannot be found: a list that cannot be read is said to be
 * unreadable, not shown scrambled.
 */
export function parseReviewSheet(html: string): ReviewPathway[] {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => cells(m[1] ?? ''));
  const headerAt = rows.findIndex(
    (row) =>
      row.some((cell) => COLUMNS.pathway(header(cell.text))) &&
      row.some((cell) => COLUMNS.topic(header(cell.text)))
  );
  const headerRow = rows[headerAt];
  if (!headerRow) throw new Error('The sheet has no header row naming Pathway and Topic');

  const index = new Map<Column, number>();
  const at = (row: SheetCell[], column: Column): SheetCell | undefined => {
    if (!index.has(column)) {
      index.set(
        column,
        headerRow.findIndex((cell) => COLUMNS[column](header(cell.text)))
      );
    }
    const i = index.get(column) ?? -1;
    return i < 0 ? undefined : row[i];
  };

  return rows.slice(headerAt + 1).flatMap((row) => {
    const pathway = at(row, 'pathway');
    if (!pathway?.text) return [];
    return [
      {
        row: at(row, 'row')?.text ?? '',
        projectId: at(row, 'projectId')?.text ?? '',
        pathway: pathway.text,
        pathwayUrl: pathway.links[0]?.href,
        word: at(row, 'word')?.links[0],
        pdf: at(row, 'pdf')?.links[0],
        curator: at(row, 'curator')?.text ?? '',
        topic: at(row, 'topic')?.text ?? '',
        contact: at(row, 'contact')?.links[0],
      },
    ];
  });
}
