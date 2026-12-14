/**
 * A stable id ("R-HSA-69620", "R-ICO-012449"), searched for whole: split on
 * its dashes it would search for "R HSA 69620", which finds nothing useful.
 */
const STABLE_ID = /^R-[A-Z]{3}-\d+(\.\d+)?$/;

/** A page's file extension, which says nothing of what the reader wanted. */
const EXTENSION = /\.(html?|php|jsp|aspx?|do)$/i;

/** A part of the address decoded, or as it is when it is not valid encoding. */
function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/**
 * The words of an address that is not a page, to fill the not-found page's
 * search box: "documentation/user-guide/analysis.html" searches for
 * "documentation user guide analysis". Each part of the path is decoded, a
 * page's file extension dropped, and the rest split on - _ . and spaces;
 * a stable id stays whole.
 */
export function pathWords(path: string): string {
  return path
    .split('/')
    .map(decoded)
    .flatMap((part) => {
      const word = part.trim();
      if (STABLE_ID.test(word)) return [word];
      return word.replace(EXTENSION, '').split(/[-_.\s]+/);
    })
    .filter((word) => word.length > 0)
    .join(' ');
}
