/**
 * Placeholder people in the e2e recordings.
 *
 * The recordings in e2e/har are real ContentService answers, and those name
 * real people: every Person (authors of the cited papers, the curators and
 * reviewers of each event), the people the contents pages list (the same
 * fields with no class: `authors`, `reviewers`, `editors`, `person`), every
 * InstanceEdit, whose displayName is its authors' names and a date, a
 * Book's displayName, which starts with its authors, and an icon's curator
 * and designer. This repository is public, and its test data names
 * placeholder people only. So every person becomes `Person <dbId>`
 * (firstname "Placeholder", initial "P"), every InstanceEdit's name is
 * rebuilt from its authors' placeholders, its date kept, a Book's authors
 * are swapped for theirs in its displayName, and an icon's people become
 * fixed placeholders.
 *
 * Keyed by dbId, so one person is the same placeholder in every answer and
 * every recording, and a re-recording gives them the same one again. The
 * shape is kept -- the same keys, types, ids and order -- so a page draws
 * as it did; only the values of the name fields change.
 *
 * Free text that cites people (summations, paper titles, an edit's note) is
 * not rewritten: it is not a name field, and the site shows it as text.
 * Neither is a Book's displayName checked: once its authors are
 * placeholders, nothing says which words were theirs.
 *
 * Used by the recorder (scrub-people.ts, run by scripts/record-e2e.mjs) and
 * by the check that refuses a recording with a real name (people.spec.ts).
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export const PLACEHOLDER_FIRSTNAME = 'Placeholder';
export const PLACEHOLDER_INITIAL = 'P';
export const PLACEHOLDER_PROJECT = 'Placeholder project';
/** Shaped like an ORCID iD, and not one: its check digit should be 1. */
export const PLACEHOLDER_ORCID = '0000-0000-0000-0000';
export const PLACEHOLDER_CURATOR = 'Placeholder Curator';
export const PLACEHOLDER_DESIGNER = 'Placeholder Designer';
export const PLACEHOLDER_URL = 'https://example.org/';
/** An icon's people, as the search and icon answers give them. */
const ICON_PEOPLE: Record<string, string> = {
  iconCuratorName: PLACEHOLDER_CURATOR,
  iconCuratorOrcidId: PLACEHOLDER_ORCID,
  iconDesignerName: PLACEHOLDER_DESIGNER,
  iconDesignerUrl: PLACEHOLDER_URL,
};
/** An InstanceEdit none of whose authors is in the answer. */
const UNKNOWN_AUTHOR = 'Person 0, P';

export const placeholderSurname = (dbId: number): string => `Person ${dbId}`;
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
      typeof value['dbId'] === 'number' &&
      typeof value['surname'] === 'string')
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

/** Each person's surname, by dbId, before any is replaced. */
function surnames(doc: Json): Map<number, string> {
  const found = new Map<number, string>();
  for (const one of objects(doc)) {
    const dbId = one['dbId'];
    const surname = one['surname'];
    if (isPerson(one) && typeof dbId === 'number' && typeof surname === 'string' && surname) {
      found.set(dbId, surname);
    }
  }
  return found;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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
  const id = typeof dbId === 'number' ? dbId : 0;
  for (const [key, value] of Object.entries(person)) {
    if (PERSON_KEYS_KEPT.has(key)) continue;
    if (PERSON_KEYS_DROPPED.has(key)) {
      delete person[key];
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
              ? PLACEHOLDER_ORCID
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
 * A Book's displayName with its authors' placeholders for their surnames:
 * Java writes the authors first, then the year and title.
 */
function scrubBook(book: JsonObject, byRef: Map<string, number>, known: Map<number, string>): void {
  const name = book['displayName'];
  const authors = book['author'];
  if (typeof name !== 'string' || !Array.isArray(authors)) return;
  let scrubbed = name;
  for (const author of authors) {
    const dbId = authorId(author, byRef);
    const surname = dbId === undefined ? undefined : known.get(dbId);
    if (dbId === undefined || surname === undefined) continue;
    const word = new RegExp(`(?<![\\p{L}])${escape(surname)}(?![\\p{L}])`, 'gu');
    scrubbed = scrubbed.replace(word, placeholderSurname(dbId));
  }
  book['displayName'] = scrubbed;
}

function scrubIcon(icon: JsonObject): void {
  for (const [key, placeholder] of Object.entries(ICON_PEOPLE)) {
    if (typeof icon[key] === 'string') icon[key] = placeholder;
  }
}

/** Puts placeholders in place of every person a parsed answer names, in place. */
export function scrubDocument(doc: Json): void {
  const byRef = peopleByRef(doc);
  const known = surnames(doc);
  // Books first: their names are found by the surnames they replace.
  for (const one of objects(doc)) {
    if (classOf(one) === 'Book') scrubBook(one, byRef, known);
  }
  for (const one of objects(doc)) {
    const kind = classOf(one);
    if (isPerson(one)) scrubPerson(one);
    else if (kind === 'InstanceEdit') scrubEdit(one, byRef);
    scrubIcon(one);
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
  return after === before ? text : after;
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
  orcidId: (value) => value === PLACEHOLDER_ORCID,
  project: (value) => value === PLACEHOLDER_PROJECT,
};

/**
 * Where a parsed answer names someone other than a placeholder: a path for
 * each Person field, or InstanceEdit name, that is not a placeholder's. A
 * Person field this does not know is refused too, so a new one is looked at
 * before it is let through. Paths only, never the value.
 */
export function realPeople(doc: Json): string[] {
  const found: string[] = [];
  const walk = (value: Json, at: string): void => {
    if (Array.isArray(value)) {
      value.forEach((one, i) => walk(one, `${at}[${i}]`));
      return;
    }
    if (!isObject(value)) return;
    const kind = classOf(value);
    const person = isPerson(value);
    for (const [key, one] of Object.entries(value)) {
      if (person && !PERSON_KEYS_KEPT.has(key)) {
        const allowed = PERSON_VALUES[key];
        if (PERSON_KEYS_DROPPED.has(key) || (typeof one === 'string' && !allowed?.(one))) {
          found.push(`${at}.${key}`);
        }
      }
      if (kind === 'InstanceEdit' && key === 'displayName' && typeof one === 'string') {
        if (!EDIT_NAME.test(one)) found.push(`${at}.${key}`);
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
