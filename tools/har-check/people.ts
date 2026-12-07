/**
 * Placeholder people in the e2e recordings.
 *
 * The recordings in e2e/har are real ContentService answers, and those name
 * real people. This repository is public, and its test data names
 * placeholder people only. What is replaced, by where it was found:
 *
 * - every Person, and the same fields with no class (the contents pages'
 *   `authors`, `reviewers`, `editors`, `person`): `Person <dbId>`,
 *   firstname "Placeholder", initial "P", an ORCID-shaped iD made from the
 *   dbId that no one has, a placeholder project; contact details dropped;
 * - every InstanceEdit's name ("Surname, I, date"): its authors'
 *   placeholders, the date kept;
 * - a Book's displayName, which starts with its authors: rebuilt from their
 *   placeholders, its year and its title;
 * - an icon's curator and designer, and an expression dataset's citations:
 *   fixed placeholders;
 * - outside JSON: an SBML file's vCard creators, a static citation's author
 *   list, and an event's PDF, which lists its authors and reviewers in a form
 *   nothing here can rewrite, so the whole document is a placeholder one.
 *
 * Keyed by dbId, so one person is the same placeholder in every answer and
 * every recording, and a re-recording gives them the same one again. The
 * shape is kept -- the same keys, types, ids and order -- so a page draws
 * as it did; only the values of the name fields change.
 *
 * Free text that cites people (summations, paper titles, an edit's note) is
 * not rewritten: it is not a name field, and the site shows it as text.
 *
 * Used by the recorder (scrub-people.ts, run by scripts/record-e2e.mjs) and
 * by the check that refuses a recording with a real name (people.spec.ts).
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

const PLACEHOLDER_FIRSTNAME = 'Placeholder';
const PLACEHOLDER_INITIAL = 'P';
const PLACEHOLDER_PROJECT = 'Placeholder project';
/**
 * An iD shaped like ORCID's for each person, from their dbId, so two people's
 * links stay apart. ORCID issues none beginning 0000-0000.
 */
const placeholderOrcid = (dbId: number): string =>
  `0000-${String(dbId)
    .padStart(12, '0')
    .replace(/(\d{4})(\d{4})(\d{4})/, '$1-$2-$3')}`;
/** An iD for someone with no dbId here (an icon's curator). */
const PLACEHOLDER_ORCID = placeholderOrcid(0);
const PLACEHOLDER_CITATION = 'Placeholder citation';
const PLACEHOLDER_EMAIL = 'placeholder@example.org';
const PLACEHOLDER_CURATOR = 'Placeholder Curator';
const PLACEHOLDER_DESIGNER = 'Placeholder Designer';
const PLACEHOLDER_URL = 'https://example.org/';
/** An icon's people, as the search and icon answers give them. */
const ICON_PEOPLE: Record<string, string> = {
  iconCuratorName: PLACEHOLDER_CURATOR,
  iconCuratorOrcidId: PLACEHOLDER_ORCID,
  iconDesignerName: PLACEHOLDER_DESIGNER,
  iconDesignerUrl: PLACEHOLDER_URL,
};
/** An InstanceEdit none of whose authors is in the answer. */
const UNKNOWN_AUTHOR = 'Person 0, P';

const placeholderSurname = (dbId: number): string => `Person ${dbId}`;
const placeholderName = (dbId: number): string =>
  `${placeholderSurname(dbId)}, ${PLACEHOLDER_INITIAL}`;

/** Keys of a Person that never hold a name: ids, class and links. */
const PERSON_KEYS_KEPT = new Set([
  '@id',
  'dbId',
  'className',
  'schemaClass',
  'count',
  'publications',
  'affiliation',
  'stId',
]);

/** Contact details: dropped, never placeholdered. */
const PERSON_KEYS_DROPPED = new Set(['eMailAddress', 'email']);

export const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const classOf = (value: JsonObject): string | undefined => {
  const named = value['schemaClass'] ?? value['className'];
  return typeof named === 'string' ? named : undefined;
};

/**
 * A person: a Person, or the same fields with no class, as the contents
 * pages' answers list contributors (`{dbId, displayName, surname, …}`).
 */
const isPerson = (value: JsonObject): boolean => {
  const kind = classOf(value);
  return (
    kind === 'Person' ||
    (kind === undefined &&
      'dbId' in value &&
      ['surname', 'firstname', 'initial', 'orcidId', 'eMailAddress'].some((key) => key in value))
  );
};

/** An InstanceEdit, or the same fields with no class. */
const isEdit = (value: JsonObject): boolean => {
  const kind = classOf(value);
  return (
    kind === 'InstanceEdit' ||
    (kind === undefined && typeof value['dateTime'] === 'string' && Array.isArray(value['author']))
  );
};

/** An edit's date and time, at the end of its displayName. */
const EDIT_DATE = /\d{4}-\d\d-\d\d( \d\d:\d\d:\d\d(\.\d+)?)?$/;

/** Every object in a document, depth first. */
function* objects(value: Json): Generator<JsonObject> {
  if (Array.isArray(value)) {
    for (const one of value) yield* objects(one);
  } else if (isObject(value)) {
    yield value;
    for (const one of Object.values(value)) yield* objects(one);
  }
}

/**
 * The dbId each person in a document goes by, under the `@id` Jackson wrote
 * them with the first time: later mentions are only `{"@ref": …}`.
 */
function peopleByRef(doc: Json): Map<string, number> {
  const byRef = new Map<string, number>();
  for (const one of objects(doc)) {
    const ref = one['@id'];
    const dbId = one['dbId'];
    if (isPerson(one) && typeof ref === 'string' && typeof dbId === 'number') {
      byRef.set(ref, dbId);
    }
  }
  return byRef;
}

/** The dbId of an edit's author, written out or by reference. */
function authorId(author: Json, byRef: Map<string, number>): number | undefined {
  if (typeof author === 'number') return author;
  if (!isObject(author)) return undefined;
  const dbId = author['dbId'];
  if (typeof dbId === 'number') return dbId;
  const ref = author['@ref'];
  return typeof ref === 'string' ? byRef.get(ref) : undefined;
}

function scrubPerson(person: JsonObject): void {
  const dbId = person['dbId'];
  // A Person with no dbId and no name (a count by class, say) has nothing to hide.
  const id = typeof dbId === 'number' ? dbId : Number(dbId) || 0;
  for (const [key, value] of Object.entries(person)) {
    if (PERSON_KEYS_KEPT.has(key)) continue;
    if (PERSON_KEYS_DROPPED.has(key)) {
      delete person[key];
      continue;
    }
    if (Array.isArray(value)) {
      // Names in a list: each one a placeholder.
      person[key] = value.map((one) => (typeof one === 'string' ? placeholderName(id) : one));
      continue;
    }
    if (typeof value !== 'string') continue;
    person[key] =
      key === 'surname'
        ? placeholderSurname(id)
        : key === 'firstname'
          ? PLACEHOLDER_FIRSTNAME
          : key === 'initial'
            ? PLACEHOLDER_INITIAL
            : key === 'orcidId'
              ? placeholderOrcid(id)
              : key === 'project'
                ? PLACEHOLDER_PROJECT
                : placeholderName(id);
  }
}

function scrubEdit(edit: JsonObject, byRef: Map<string, number>): void {
  const name = edit['displayName'];
  if (typeof name !== 'string') return;
  const authors = edit['author'];
  const ids = (Array.isArray(authors) ? authors : [])
    .map((one) => authorId(one, byRef))
    .filter((one): one is number => one !== undefined);
  const names = ids.length ? ids.map(placeholderName).join(', ') : UNKNOWN_AUTHOR;
  const date = EDIT_DATE.exec(name)?.[0];
  edit['displayName'] = date ? `${names}, ${date}` : names;
}

/**
 * A Book's displayName, which Java starts with its authors: rebuilt from
 * their placeholders, the year and the title, never searched for their
 * names (a title word can be a surname, and a first name would be missed).
 */
function scrubBook(book: JsonObject, byRef: Map<string, number>): void {
  const authors = book['author'];
  if (typeof book['displayName'] !== 'string' || !Array.isArray(authors)) return;
  const names = authors
    .map((one) => authorId(one, byRef))
    .filter((one): one is number => one !== undefined)
    .map(placeholderName);
  const year = book['year'];
  const title = book['title'];
  book['displayName'] = [
    names.length ? names.join(', ') : UNKNOWN_AUTHOR,
    typeof year === 'number' ? `(${year})` : '',
    typeof title === 'string' ? title : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function scrubIcon(icon: JsonObject): void {
  for (const [key, placeholder] of Object.entries(ICON_PEOPLE)) {
    if (typeof icon[key] === 'string') icon[key] = placeholder;
  }
}

/** An expression dataset's citations ("Surname A, Surname B, … et al"). */
function scrubCitations(dataset: JsonObject): void {
  const citations = dataset['citation'];
  if (Array.isArray(citations)) {
    dataset['citation'] = citations.map((one) =>
      typeof one === 'string' ? PLACEHOLDER_CITATION : one
    );
  }
}

/** Puts placeholders in place of every person a parsed answer names, in place. */
function scrubDocument(doc: Json): void {
  const byRef = peopleByRef(doc);
  for (const one of objects(doc)) {
    if (isPerson(one)) scrubPerson(one);
    else if (isEdit(one)) scrubEdit(one, byRef);
    else if (classOf(one) === 'Book') scrubBook(one, byRef);
    scrubIcon(one);
    scrubCitations(one);
  }
}

/** JSON text parsed, or undefined when it is not JSON. */
export function parseJson(text: string): Json | undefined {
  try {
    // What JSON.parse returns is JSON by definition: this names it, it checks nothing.
    return JSON.parse(text) as Json;
  } catch {
    return undefined;
  }
}

/**
 * An answer's text with placeholder people, or the text unchanged -- byte for
 * byte -- when it is not JSON or names nobody.
 */
export function scrubText(text: string): string {
  const doc = parseJson(text);
  if (doc === undefined) return text;
  const before = JSON.stringify(doc);
  scrubDocument(doc);
  const after = JSON.stringify(doc);
  if (after === before) return text;
  // Written out again, a number can change (1.0 is 1; a long integer loses
  // digits), and the page would read a value the server never sent.
  if (numbers(after).join() !== numbers(text).join()) {
    throw new Error('placing people would change a number in this answer: rewrite it by hand');
  }
  return after;
}

/** The numbers in JSON text, as written, strings left out. */
const numbers = (text: string): string[] =>
  text.replace(/"(?:[^"\\]|\\.)*"/g, '""').match(/-?\d+(\.\d+)?([eE][-+]?\d+)?/g) ?? [];

/** A minimal PDF of one page, its offsets right, that says what it is. */
function placeholderPdf(): string {
  const lines = [
    'A placeholder for a recorded event document.',
    'The document the service sent names the people who wrote and reviewed',
    'the event, and this repository is public, so the recording keeps this',
    'in its place (tools/har-check/people.ts). A test of the download sees',
    'a PDF of its own size; one that reads the document has to stub it.',
    'It is kept well over the 1000 bytes the download test asks of a PDF.',
  ];
  const text = lines.map((line, i) => `BT /F1 11 Tf 72 ${720 - i * 16} Td (${line}) Tj ET`);
  const stream = text.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

export const PLACEHOLDER_PDF = placeholderPdf();

/** An event's document: a PDF that names its authors and reviewers. */
const EVENT_DOCUMENT = /\/ContentService\/exporter\/document\//;
/** A static citation: "Surname AB, Surname CD. Title. Journal …". */
const STATIC_CITATION = /\/ContentService\/citation\/static\//;
const CITED_AUTHORS = /^Person \d+ P(, Person \d+ P)*$/;
/** A vCard name or address, any case, attributes and all: `<vCard:Family>…</vCard:Family>`. */
const VCARD = /<(vcard):(family|given|fn|email)(\s[^>]*)?>([^<]*)<\/\1:\2>/gi;
/** What a vCard field holds once it is a placeholder; Family is numbered. */
const VCARD_PLACEHOLDER: Record<string, string> = {
  given: PLACEHOLDER_FIRSTNAME,
  fn: 'Placeholder Person',
  email: PLACEHOLDER_EMAIL,
};

/** A static citation with its authors, up to the first ". ", as placeholders. */
function scrubCitation(text: string): string {
  const end = text.indexOf('. ');
  if (end < 0) return text;
  const authors = text.slice(0, end);
  if (CITED_AUTHORS.test(authors)) return text;
  const count = authors.split(', ').length;
  const names = Array.from({ length: count }, (_, i) => `Person ${i + 1} P`).join(', ');
  return names + text.slice(end);
}

/** An SBML file's creators (vCard), numbered in the order they are written. */
function scrubVcards(text: string): string {
  let family = 0;
  return text.replace(
    VCARD,
    (_, prefix: string, field: string, attributes: string | undefined) =>
      `<${prefix}:${field}${attributes ?? ''}>${
        field.toLowerCase() === 'family'
          ? `Person ${++family}`
          : (VCARD_PLACEHOLDER[field.toLowerCase()] ?? PLACEHOLDER_FIRSTNAME)
      }</${prefix}:${field}>`
  );
}

/**
 * A recorded body, as the backend sent it for `url`, with placeholder people:
 * the same bytes when it names nobody.
 */
export function scrubBody(url: string, body: Buffer): Buffer {
  if (EVENT_DOCUMENT.test(url)) {
    return body.toString('latin1') === PLACEHOLDER_PDF
      ? body
      : Buffer.from(PLACEHOLDER_PDF, 'latin1');
  }
  const text = body.toString('utf8');
  // Not text: no JSON, citation or vCard in it to rewrite.
  if (!Buffer.from(text, 'utf8').equals(body)) return body;
  let scrubbed = scrubText(text);
  if (STATIC_CITATION.test(url)) scrubbed = scrubCitation(scrubbed);
  if (scrubbed.includes('<vCard:')) scrubbed = scrubVcards(scrubbed);
  return scrubbed === text ? body : Buffer.from(scrubbed, 'utf8');
}

const SURNAME = /^Person \d+$/;
const NAME = /^Person \d+(, P)?$/;
/** An edit's name: one placeholder or more, then the date if it had one. */
const EDIT_NAME = /^Person \d+, P(, Person \d+, P)*(, \d{4}-\d\d-\d\d( \d\d:\d\d:\d\d(\.\d+)?)?)?$/;

const PERSON_VALUES: Record<string, (value: string) => boolean> = {
  surname: (value) => SURNAME.test(value),
  displayName: (value) => NAME.test(value),
  name: (value) => NAME.test(value),
  firstname: (value) => value === PLACEHOLDER_FIRSTNAME,
  initial: (value) => value === PLACEHOLDER_INITIAL,
  project: (value) => value === PLACEHOLDER_PROJECT,
};

/** Anything shaped like an edit's name ("Surname, I, 2001-02-03"), wherever it is. */
const LOOKS_LIKE_EDIT = /^[^,]{1,80}, [\p{Lu}][\p{L}.\- ]{0,10}, \d{4}-\d\d-\d\d/u;

/**
 * Where a parsed answer names someone other than a placeholder: a path for
 * each Person field, or InstanceEdit name, that is not a placeholder's. A
 * Person field this does not know is refused too, so a new one is looked at
 * before it is let through. Paths only, never the value.
 */
function realPeople(doc: Json): string[] {
  const found: string[] = [];
  const walk = (value: Json, at: string): void => {
    if (Array.isArray(value)) {
      value.forEach((one, i) => walk(one, `${at}[${i}]`));
      return;
    }
    if (!isObject(value)) return;
    const person = isPerson(value);
    const edit = isEdit(value);
    const dbId = value['dbId'];
    const id = typeof dbId === 'number' ? dbId : Number(dbId) || 0;
    for (const [key, one] of Object.entries(value)) {
      // A field with no value names nobody.
      if (person && !PERSON_KEYS_KEPT.has(key) && one !== null) {
        const allowed =
          key === 'orcidId'
            ? (orcid: string) => orcid === placeholderOrcid(id)
            : PERSON_VALUES[key];
        const strings = Array.isArray(one) ? one : [one];
        // A key this does not know, or a value that is not a placeholder's:
        // a new field is looked at before it is let through.
        if (
          PERSON_KEYS_DROPPED.has(key) ||
          allowed === undefined ||
          strings.some((name) => typeof name !== 'string' || !allowed(name))
        ) {
          found.push(`${at}.${key}`);
        }
      }
      if (edit && key === 'displayName' && typeof one === 'string') {
        if (!EDIT_NAME.test(one)) found.push(`${at}.${key}`);
      } else if (typeof one === 'string' && LOOKS_LIKE_EDIT.test(one) && !EDIT_NAME.test(one)) {
        found.push(`${at}.${key}`);
      }
      if (key === 'citation' && Array.isArray(one)) {
        if (one.some((cited) => cited !== PLACEHOLDER_CITATION)) found.push(`${at}.${key}`);
      }
      const iconPerson = ICON_PEOPLE[key];
      if (iconPerson !== undefined && typeof one === 'string' && one !== iconPerson) {
        found.push(`${at}.${key}`);
      }
      walk(one, `${at}.${key}`);
    }
  };
  walk(doc, '$');
  return found;
}

/** `realPeople` for an answer's text; nothing for text that is not JSON. */
export function realPeopleInText(text: string): string[] {
  const doc = parseJson(text);
  return doc === undefined ? [] : realPeople(doc);
}

/**
 * Where a recorded body for `url` names someone other than a placeholder:
 * JSON paths, `vCard:Family` and the like, `authors`, or `document`. A body
 * kept with no request to say what it answered (`url` empty) is checked by
 * what it holds.
 */
export function realPeopleInBody(url: string, body: Buffer): string[] {
  if (EVENT_DOCUMENT.test(url)) {
    return body.toString('latin1') === PLACEHOLDER_PDF ? [] : ['document'];
  }
  const text = body.toString('utf8');
  const found = realPeopleInText(text);
  if (STATIC_CITATION.test(url) && !CITED_AUTHORS.test(text.slice(0, text.indexOf('. ')))) {
    found.push('authors');
  }
  for (const [, , field = '', , value = ''] of text.matchAll(VCARD)) {
    const kind = field.toLowerCase();
    const placeholder =
      kind === 'family' ? /^Person \d+$/.test(value) : value === VCARD_PLACEHOLDER[kind];
    if (!placeholder) found.push(`vCard:${field}`);
  }
  return found;
}
