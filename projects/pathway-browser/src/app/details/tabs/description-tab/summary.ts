import { Classed, isEvent } from '../../../services/utils';

/**
 * The few lines a phone opens the details with (spec 034, FR-014, research R8):
 * a protein's function as UniProt states it, or an event's summation, at most
 * two sentences, without the references that follow each claim. Where the text
 * comes from is shown beside it: `uniprot` reads "From UniProt".
 */
export interface Summary {
  readonly source: 'uniprot' | 'reactome';
  readonly text: string;
}

/**
 * What a summary is read from: any graph object. A reference sequence carries
 * UniProt's comment lines; an event its summations. Both are read as unknown
 * and checked, because not every class that has a field of that name gives it
 * the same type.
 */
type Summarised = Classed & { readonly comment?: unknown; readonly summation?: unknown };

const SENTENCES = 2;

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/**
 * The summary of a reference entity (its UniProt `FUNCTION` comment) or of an
 * event (its first summation); none for anything else, and none where nothing
 * is left once the references are taken out.
 *
 * An entity is not summarised by its reference entity's function here: the
 * caller passes the reference entity it shows.
 */
export function summaryOf(obj: Summarised): Summary | undefined {
  if (isEvent(obj)) {
    const text = firstSummationText(obj.summation);
    const summary = text === undefined ? undefined : summationSummary(text);
    return summary === undefined ? undefined : { source: 'reactome', text: summary };
  }
  const comment = functionComment(obj.comment);
  const summary = comment === undefined ? undefined : functionSummary(comment);
  return summary === undefined ? undefined : { source: 'uniprot', text: summary };
}

/**
 * The text up to the end of its `count`th sentence; all of it if it has fewer.
 * A sentence ends at a full stop, then space, then a capital letter. Not after
 * "e.g.", "i.e.", "et al.", "cf." or "vs.", which a capital often follows
 * ("e.g. HSPB8"). A species' abbreviated genus is followed by a lower-case
 * name ("E. coli", "S. cerevisiae"), so it never ends one; a single capital
 * before the stop may ("polymerase I. It is present"), so it is not excepted.
 */
export function firstSentences(text: string, count: number): string {
  let found = 0;
  for (const stop of text.matchAll(/\.\s+(?=[A-Z])/g)) {
    const end = stop.index + 1;
    if (NOT_AN_END.test(text.slice(0, end))) continue;
    found += 1;
    if (found === count) return text.slice(0, end);
  }
  return text;
}

// Cased as written: "CF." (cystic fibrosis) and "VS." can end a sentence.
const NOT_AN_END = /(?:\b[Ee]\.g|\b[Ii]\.e|\bet al|\bcf|\bvs)\.$/;

/** The first comment line that states the function: `FUNCTION ` in the graph, `FUNCTION:` in UniProt's own text. */
function functionComment(comment: unknown): string | undefined {
  if (!isList(comment)) return undefined;
  return comment.find(
    (line): line is string => typeof line === 'string' && /^FUNCTION\b/.test(line)
  );
}

/**
 * UniProt's evidence: `(PubMed:…)`, a citation of a reference in the entry
 * `(Ref.8)`, `(By similarity)`, alone or several in one bracket, and the
 * `{ECO:…}` tags of an unreviewed entry. "(Probable)" is kept: it qualifies
 * the claim rather than citing it.
 */
const EVIDENCE = [
  /\s*\((?:(?:PubMed:\d+|Ref\.\d+|By similarity)(?:[,;]\s*)?)+\)/g,
  /\s*\{ECO:[^}]*\}/g,
];

function functionSummary(comment: string): string | undefined {
  let text = comment.replace(/^FUNCTION:?\s*/, '');
  for (const evidence of EVIDENCE) text = text.replace(evidence, '');
  // UniProt's text escapes as the summations do ("3'-&gt;5'"): the summary is plain text.
  return twoSentences(decodeEntities(text));
}

function firstSummationText(summation: unknown): string | undefined {
  if (!isList(summation)) return undefined;
  const [first] = summation;
  if (typeof first !== 'object' || first === null || !('text' in first)) return undefined;
  return typeof first.text === 'string' ? first.text : undefined;
}

/**
 * A summation is HTML. A tag that breaks the text (`<p>`, `<br>`) parts the
 * words either side; one inside a line (`<b>`, `<i>`, `<sup>`) is dropped, so
 * "<b>cell cycle</b>." stays "cell cycle.".
 */
const BREAKING_TAG = /<\/?(?:p|br|div|li|ul|ol|h[1-6]|table|tr|td|th|blockquote)\b[^>]*>/gi;

/**
 * Its references are cited in brackets: "(Matsuoka et al. 2000, Melchionna et
 * al. 2000)", "(reviewed in Poon 2016)", "(e.g., van Wijk and van Solinge
 * 2005)", "(Han et al, 2006a, b)", "(reviewed in Patterson et al)". The
 * details panel links the citations it can match to the summation's
 * references; here each such bracket goes, whether or not its reference is
 * matched: one with a name that ends in a year, or one that says "et al". A
 * bracket with a year but no name ("(residues 1700 to 2000)") or a residue
 * ("(Ser 1981)") is not a citation and stays.
 */
const BRACKET = /\s*\(([^()]*)\)/g;

function isCitation(inside: string): boolean {
  if (/\bet al\b/.test(inside)) return true;
  if (/^[A-Z][a-z]{2}[\s-]?\d+$/.test(inside)) return false;
  return /[A-Z][a-z]/.test(inside) && /\b(?:1[5-9]|20)\d{2}[a-z]?(?:,\s*[a-z])*$/.test(inside);
}

function summationSummary(html: string): string | undefined {
  const text = decodeEntities(html.replace(BREAKING_TAG, ' ').replace(/<[^>]*>/g, '')).replace(
    BRACKET,
    (bracket: string, inside: unknown) =>
      typeof inside === 'string' && isCitation(inside) ? '' : bracket
  );
  return twoSentences(text);
}

const ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);

function decodeEntities(text: string): string {
  return text.replace(/&(#\d+|[a-z]+);/g, (entity: string, name: unknown) => {
    if (typeof name !== 'string') return entity;
    if (!name.startsWith('#')) return ENTITIES.get(name) ?? entity;
    const code = Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

/**
 * What a removal leaves behind tidied (each removal takes the space before it;
 * a stop is doubled where a tag stood between two), then cut to two sentences;
 * none if no word is left.
 */
function twoSentences(text: string): string | undefined {
  const tidy = text
    .replace(/\s+/g, ' ')
    .replace(/(?<!\.)\.\.(?!\.)/g, '.')
    .trim();
  if (!/[A-Za-z0-9]/.test(tidy)) return undefined;
  return firstSentences(tidy, SENTENCES);
}
