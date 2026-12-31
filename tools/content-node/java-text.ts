/**
 * Java's text semantics, as the content service reproduces them (spec 014,
 * research R1 layer 1): the hashes Java's collections order by, and Tomcat's
 * header text. Moved unchanged from service.ts. String.trim and split,
 * Double's grammar, and Base64, UTF-8 and URL decoding, which an analysis
 * needs too, moved on to tools/java-compat (spec 040 T025), and so did case
 * folding by Java's own table and Character.isWhitespace (T032a), and
 * Spring's whitespace trim with Integer and Long parsing (T033d).
 */
import { JavaHashMap } from '../java-compat/java-hashmap.ts';

/** Long.hashCode, as an int: the value's two halves XORed. */
function longHash(value: number) {
  const big = BigInt.asUintN(64, BigInt(value));
  return Number(BigInt.asIntN(32, big ^ (big >> 32n)));
}

/**
 * graph-core's DatabaseObject.hashCode: dbId, then stId, then displayName,
 * 31 apart, 0 for a missing one. Equal objects (the same three) are one.
 */
function databaseObjectHash({
  dbId,
  stId,
  displayName,
}: {
  dbId: number | null;
  stId: string | null;
  displayName: string | null;
}) {
  let result = dbId == null ? 0 : longHash(dbId);
  result = (Math.imul(31, result) + (stId == null ? 0 : JavaHashMap.stringHash(stId))) | 0;
  return (
    (Math.imul(31, result) + (displayName == null ? 0 : JavaHashMap.stringHash(displayName))) | 0
  );
}

/** A java.util.HashSet of DatabaseObjects, in its iteration order. */
export function databaseObjectSet<T extends { properties: Record<string, unknown> }>(
  objects: T[]
): T[] {
  const byKey = new Map<string, T>();
  const keyOf = (object: T) => {
    const { dbId, stId, displayName } = object.properties;
    return JSON.stringify([dbId ?? null, stId ?? null, displayName ?? null]);
  };
  const set = new JavaHashMap<string, boolean>({
    hash: (key: string) => {
      // As keyOf wrote them: the graph's dbId, stId and displayName, or null.
      const [dbId, stId, displayName] = JSON.parse(key) as [
        number | null,
        string | null,
        string | null,
      ];
      return databaseObjectHash({ dbId, stId, displayName });
    },
  });
  for (const object of objects) {
    const key = keyOf(object);
    if (!byKey.has(key)) byKey.set(key, object);
    set.set(key, true);
  }
  // Every key in the set was put in byKey first.
  return [...set.keys()].map((key) => byKey.get(key) as T);
}

/** A java.util.HashSet of these strings, added in this order, as its iteration order. */
export function hashSetOf(items: Iterable<string>) {
  const map = new JavaHashMap();
  for (const item of items) map.set(item, true);
  return map;
}

/** A header value as Tomcat writes it: past Latin-1 a '?', a control character a space. */
export function tomcatHeader(text: string) {
  return [...text]
    .map((char) => {
      // One character of the text, so it has a code point.
      const code = char.codePointAt(0) as number;
      if (code > 0xff) return '?';
      return (code < 0x20 && char !== '\t') || code === 0x7f ? ' ' : char;
    })
    .join('');
}
