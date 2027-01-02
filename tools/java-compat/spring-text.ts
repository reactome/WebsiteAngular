/**
 * A text body and its Content-Type as Spring 5.3 reads them (spec 040
 * T032a, research R6): MediaType.parseMediaType, a mapping's `consumes`,
 * and StringHttpMessageConverter's charset. Moved unchanged from
 * tools/content-node/body.ts. It reads Java's charsets (java-charsets.ts),
 * so it is not one of the browser-safe modules (boundaries.spec.ts).
 */
import { javaParseDouble, javaTrim } from './java-strings.ts';
import { javaCharset, knownCharset, readerFor } from './java-charsets.ts';

/**
 * A media type as Spring's MimeTypeUtils and MediaType read one: type and
 * subtype lower-cased, the parameters by name as LinkedCaseInsensitiveMap
 * keeps them (a name given again in another case moves to the end, under
 * its last spelling).
 */
export interface MediaType {
  type: string;
  subtype: string;
  parameters: [name: string, value: string][];
}

/** HTTP's separators, which no token may hold (MimeType.TOKEN). */
const SEPARATORS = '()<>@,;:\\"/[]?={} \t';

/** MimeType.checkToken: the message for the first character no token may hold. */
function tokenProblem(token: string): string | undefined {
  for (let at = 0; at < token.length; at += 1) {
    const code = token.charCodeAt(at);
    if (code <= 0x1f || code >= 0x7f || SEPARATORS.includes(token.charAt(at)))
      return `Invalid token character '${token.charAt(at)}' in token "${token}"`;
  }
  return undefined;
}

const isQuoted = (value: string) =>
  value.length >= 2 &&
  ((value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'")));
const unquote = (value: string) => (isQuoted(value) ? value.slice(1, -1) : value);

/** Charset.forName's legal names: a letter or digit, then those and - + : _ . */
const LEGAL_CHARSET = /^[A-Za-z0-9][A-Za-z0-9\-+:_.]*$/;

/**
 * MediaType.parseMediaType(text) as Spring 5.3 reads it, or the message of
 * the InvalidMediaTypeException it throws: "Invalid mime type" for what
 * MimeTypeUtils refuses -- no '/', a token holding a separator, an empty
 * parameter, a charset Java does not know -- and "Invalid media type" for a
 * quality MediaType refuses after it. Only `charset` and `q` in that case
 * are read as such, as Spring compares them.
 */
export function mediaType(text: string): MediaType | string {
  const mime = (why: string) => `Invalid mime type "${text}": ${why}`;
  if (text === '') return mime("'mimeType' must not be empty");
  const index = text.indexOf(';');
  let full = javaTrim(index >= 0 ? text.slice(0, index) : text);
  if (full === '') return mime("'mimeType' must not be empty");
  if (full === '*') full = '*/*';
  const slash = full.indexOf('/');
  if (slash === -1) return mime("does not contain '/'");
  if (slash === full.length - 1) return mime("does not contain subtype after '/'");
  const type = full.slice(0, slash);
  const subtype = full.slice(slash + 1);
  if (type === '*' && subtype !== '*')
    return mime("wildcard type is legal only in '*/*' (all mime types)");
  const given = givenParameters(text, index);
  if (type === '') return mime("'type' must not be empty");
  const problem = tokenProblem(type) ?? tokenProblem(subtype);
  if (problem) return mime(problem);
  const parameters: [string, string][] = [];
  for (const [name, value] of given) {
    if (name === '') return mime("'parameter' must not be empty");
    if (value === '') return mime("'value' must not be empty");
    const invalid = tokenProblem(name);
    if (invalid) return mime(invalid);
    if (name === 'charset') {
      const charset = unquote(value);
      if (!LEGAL_CHARSET.test(charset)) return mime(charset);
      if (!knownCharset(charset)) return mime(`unsupported charset '${charset}'`);
    } else if (!isQuoted(value)) {
      const token = tokenProblem(value);
      if (token) return mime(token);
    }
    const same = parameters.findIndex(([known]) => known.toLowerCase() === name.toLowerCase());
    if (same >= 0) parameters.splice(same, 1);
    parameters.push([name, value]);
  }
  // MediaType's own check, once MimeType has taken every parameter.
  const quality = parameters.find(([name]) => name === 'q');
  if (quality) {
    const value = unquote(quality[1]);
    const media = (why: string) => `Invalid media type "${text}": ${why}`;
    const number = javaParseDouble(value);
    if (number === undefined) return media(`For input string: "${value}"`);
    if (!(number >= 0 && number <= 1))
      return media(`Invalid quality value "${value}": should be between 0.0 and 1.0`);
  }
  return { type: type.toLowerCase(), subtype: subtype.toLowerCase(), parameters };
}

/**
 * The parameters as MimeTypeUtils.parseMimeType first collects them, from
 * `index`, the first ';': a ';' inside quotes not ending one, and a name
 * given again in exactly the same spelling taking the later value in the
 * earlier place (a LinkedHashMap, case-sensitive). With no ';' at all the
 * whole text is read once as a parameter, as Spring reads it; a '=' there is
 * in the type or subtype, refused as a token by mediaType. Its `charset` is
 * the one MimeType.getCharset gives, which a later `Charset` replacing it
 * among mediaType's parameters does not change.
 */
export function givenParameters(text: string, index: number): Map<string, string> {
  const given = new Map<string, string>();
  do {
    let next = index + 1;
    let quoted = false;
    while (next < text.length) {
      const char = text.charAt(next);
      if (char === ';' && !quoted) break;
      if (char === '"') quoted = !quoted;
      next += 1;
    }
    const parameter = javaTrim(text.slice(index + 1, next));
    const at = parameter.indexOf('=');
    if (at >= 0) given.set(javaTrim(parameter.slice(0, at)), javaTrim(parameter.slice(at + 1)));
    index = next;
  } while (index < text.length);
  return given;
}

/** MediaType.toString: type/subtype, then each parameter as `;name=value`. */
export function mediaTypeText(media: MediaType): string {
  return `${media.type}/${media.subtype}${media.parameters.map(([name, value]) => `;${name}=${value}`).join('')}`;
}

/**
 * Whether Spring takes a Content-Type for a mapping's `consumes`: undefined
 * if so, else the 415's message. The header is read as mediaType reads it,
 * and only the types named are taken, as each includes it: `text/*` is not
 * text/plain. No header at all is "Content type ''".
 */
export function consumesProblem(
  header: string | undefined,
  consumable: readonly (readonly [type: string, subtype: string])[]
): string | undefined {
  if (!header) return "Content type '' not supported";
  const media = mediaType(header);
  if (typeof media === 'string') return media;
  if (consumable.some(([type, subtype]) => media.type === type && media.subtype === subtype))
    return undefined;
  return `Content type '${mediaTypeText(media)}' not supported`;
}

/** Whether Spring takes a Content-Type for `consumes = "text/plain"` (consumesProblem). */
export function plainTextProblem(header: string | undefined): string | undefined {
  return consumesProblem(header, [['text', 'plain']]);
}

/**
 * A text/plain body as StringHttpMessageConverter reads it: in the header's
 * charset, else UTF-8 -- Spring Boot gives the converter UTF-8 as its default,
 * not the class's own ISO-8859-1 (measured: Java reads C3 A9 as "é") -- a
 * malformed sequence read as U+FFFD. The charset is the parameter named
 * exactly `charset`, unquoted, as Spring finds it: `Charset=` names none.
 * Undefined where this cannot read the body as Java would (readerFor).
 */
export function plainText(body: Buffer, header?: string): string | undefined {
  const charset = javaCharset(plainTextCharset(header));
  return charset ? readerFor(charset, body, true)?.(body) : undefined;
}

/**
 * The charset a text/plain Content-Type names for Spring, or UTF-8: the
 * value of the last parameter spelt exactly `charset`, which MimeType
 * resolves as it first reads the parameters and keeps even where a later
 * `Charset` then replaces it in the parameters (measured on Spring 5.3.24,
 * JDK 11: `charset=ISO-8859-1;Charset=UTF-8` reads ISO-8859-1).
 */
function plainTextCharset(header?: string) {
  const own =
    header && typeof mediaType(header) === 'object'
      ? givenParameters(header, header.indexOf(';')).get('charset')
      : undefined;
  return own === undefined ? 'UTF-8' : unquote(own);
}

/**
 * Node's own answer, a 415, for a body in a charset Java reads and this
 * cannot: no Java message, since Java answers the request.
 */
export function unreadableCharset(header?: string) {
  const charset = javaCharset(plainTextCharset(header));
  return `This service cannot read a body in ${charset?.name ?? plainTextCharset(header)}`;
}
