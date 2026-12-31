/**
 * The ids in a text/plain request body, split as the controllers split them
 * (spec 014, research R1 layer 2). Moved unchanged from service.ts. The
 * body's Content-Type and charset as Spring reads them moved on to
 * tools/java-compat (spring-text.ts, java-charsets.ts), which the analysis
 * service shares (spec 040 T032a).
 */
import { javaTrim } from '../java-compat/java-strings.ts';
import { JavaHashMap } from '../java-compat/java-hashmap.ts';

/**
 * A text/plain body of ids as the controllers split it: String.split on , ;
 * newline or tab -- trailing empty strings dropped, as Java's split drops
 * them -- each trimmed.
 */
export function plainIds(body: string): string[] {
  const parts = body.split(/,|;|\n|\t/);
  if (parts.length > 1) while (parts.length && parts.at(-1) === '') parts.pop();
  return parts.map((part) => javaTrim(part));
}

/**
 * The ids in getOrthologies' body: String.split on , ; newline or tab --
 * trailing empty strings dropped, as Java's split drops them -- each trimmed;
 * more than twenty, the first twenty collected into a HashSet, in its order.
 */
export function orthologyIds(body: string): string[] {
  const ids = plainIds(body);
  if (ids.length <= 20) return ids;
  const set = new JavaHashMap<string, boolean>();
  for (const id of ids.slice(0, 20)) set.set(id, true);
  return [...set.keys()];
}
