/**
 * Newick, the tree format of the release's `species_tree.nwk`, read as far as
 * the statistics charts need: the shape and the tips' names. Branch lengths and
 * inner labels are optional (release 98's tree, from TimeTree, has both; the
 * statistics generator's topology-only tree has neither); lengths are read
 * past, not kept: the charts draw a cladogram, as the generator's R script did
 * (`branch.length = "none"`).
 */
export interface NewickNode {
  /** A tip's species name, with underscores read as spaces; an inner node's label, or ''. */
  readonly name: string;
  readonly children: readonly NewickNode[];
}

export class NewickError extends Error {
  override readonly name = 'NewickError';
}

/** Parses one Newick tree. Throws a `NewickError` on anything malformed. */
export function parseNewick(text: string): NewickNode {
  let at = 0;

  const fail = (what: string): never => {
    throw new NewickError(`${what} at character ${at + 1}`);
  };

  // Whitespace, and [comments], which some writers put after a label.
  const skip = () => {
    for (;;) {
      while (at < text.length && /\s/.test(text.charAt(at))) at++;
      if (text.charAt(at) !== '[') return;
      const end = text.indexOf(']', at);
      if (end < 0) fail('an unclosed comment');
      at = end + 1;
    }
  };

  const label = (): string => {
    skip();
    if (text.charAt(at) === "'") {
      // Quoted: taken as written, a doubled quote standing for one.
      let value = '';
      at++;
      for (;;) {
        if (at >= text.length) fail('an unclosed quoted label');
        const char = text.charAt(at++);
        if (char !== "'") value += char;
        else if (text.charAt(at) === "'") {
          value += "'";
          at++;
        } else return value;
      }
    }
    const start = at;
    while (at < text.length && !/[\s(),:;[\]']/.test(text.charAt(at))) at++;
    // Unquoted, an underscore is a space (the format's rule, and the R script's gsub).
    return text.slice(start, at).replace(/_/g, ' ');
  };

  const length = () => {
    skip();
    if (text.charAt(at) !== ':') return;
    at++;
    skip();
    const match = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(at));
    if (!match) fail('a branch length that is not a number');
    else at += match[0].length;
  };

  const node = (): NewickNode => {
    skip();
    const children: NewickNode[] = [];
    if (text.charAt(at) === '(') {
      at++;
      for (;;) {
        children.push(node());
        skip();
        const char = text.charAt(at);
        if (char === ',') at++;
        else if (char === ')') {
          at++;
          break;
        } else fail(`expected "," or ")", found ${char ? `"${char}"` : 'the end'}`);
      }
    }
    const name = label();
    if (!children.length && !name) fail('a tip without a name');
    length();
    return { name, children };
  };

  const tree = node();
  skip();
  if (text.charAt(at) === ';') at++;
  skip();
  if (at < text.length) fail('text after the tree');
  return tree;
}

/** The tips' names, left to right as written. */
export function tipNames(tree: NewickNode): string[] {
  return tree.children.length ? tree.children.flatMap(tipNames) : [tree.name];
}

function tipCount(tree: NewickNode): number {
  return tree.children.length ? tree.children.reduce((sum, child) => sum + tipCount(child), 0) : 1;
}

/**
 * The tree cut to the named tips: other tips dropped, and an inner node left
 * with one child replaced by that child. Null when none of the tips is named.
 */
export function pruneTo(tree: NewickNode, keep: ReadonlySet<string>): NewickNode | null {
  if (!tree.children.length) return keep.has(tree.name) ? tree : null;
  const children = tree.children
    .map((child) => pruneTo(child, keep))
    .filter((child): child is NewickNode => child !== null);
  if (!children.length) return null;
  const [only] = children;
  if (children.length === 1 && only) return only;
  return { name: tree.name, children };
}

/**
 * The tree ladderized as the R script draws it (`ggtree(ladderize = TRUE)`):
 * at every node the children ordered by how many tips they hold, smallest at
 * the bottom, ties as written. Children are listed here top first, so the
 * largest comes first and tied ones in reverse.
 *
 * Checked against release 98: the order this gives is the order of the
 * release's `ordered_release_stats.tsv`, which the script sorted by its tree.
 */
export function ladderize(tree: NewickNode): NewickNode {
  if (!tree.children.length) return tree;
  const bottomFirst = tree.children
    .map((child, index) => ({ child: ladderize(child), size: tipCount(child), index }))
    .sort((a, b) => a.size - b.size || a.index - b.index);
  return { name: tree.name, children: bottomFirst.reverse().map(({ child }) => child) };
}

/**
 * The tree rotated so the named tip comes first: at every node, the child that
 * holds it moved to the front, the others left in their order. A rotation
 * changes how the tree is drawn, not what it says. Unchanged without the tip.
 */
export function rotateFirst(tree: NewickNode, tip: string): NewickNode {
  if (!tree.children.length) return tree;
  const holds = (node: NewickNode): boolean =>
    node.children.length ? node.children.some(holds) : node.name === tip;
  const children = tree.children.map((child) => rotateFirst(child, tip));
  const at = children.findIndex(holds);
  const held = children[at];
  if (at <= 0 || !held) return { name: tree.name, children };
  return { name: tree.name, children: [held, ...children.slice(0, at), ...children.slice(at + 1)] };
}
