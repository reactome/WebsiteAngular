import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ladderize, NewickError, parseNewick, pruneTo, rotateFirst, tipNames } from './newick';

const BUNDLED = path.join(__dirname, '../../../assets/stats/species_tree.nwk');
// Releases 98 and 99's own tree, from TimeTree: branch lengths and inner labels
// (the e2e suite's saved copy of the download site's file).
const RELEASE_98 = path.join(
  __dirname,
  '../../../../../../e2e/release-files/98/stats/species_tree.nwk'
);

describe('parseNewick', () => {
  it('reads tips, inner labels and lengths', () => {
    const tree = parseNewick("((A_b:1.5,C:2)'14':0.25,D:3e2);");
    expect(tipNames(tree)).toEqual(['A b', 'C', 'D']);
    expect(tree.children[0]?.name).toBe('14');
  });

  it("keeps a quoted label's underscores, and reads a doubled quote as one", () => {
    expect(tipNames(parseNewick("('a_b','it''s');"))).toEqual(['a_b', "it's"]);
  });

  it('reads a tree with neither branch lengths nor inner labels', () => {
    const tree = parseNewick('((A_b,(C,D)),E);');
    expect(tipNames(tree)).toEqual(['A b', 'C', 'D', 'E']);
    expect(tree.name).toBe('');
    expect(tree.children[0]?.name).toBe('');
    expect(tree.children[0]?.children[1]?.children.map((child) => child.name)).toEqual(['C', 'D']);
  });

  it('reads past whitespace and comments, with or without the closing semicolon', () => {
    expect(tipNames(parseNewick(' ( A [a comment] : 1 ,\n B ) '))).toEqual(['A', 'B']);
  });

  it.each([
    ['(A,B', /expected "," or "\)", found the end/],
    ['(A,,B);', /tip without a name/],
    ['(A:x,B);', /branch length/],
    ['(A,B);C', /text after the tree/],
    ["('A,B);", /unclosed quoted label/],
    ['(A[,B);', /unclosed comment/],
    ['', /tip without a name/],
  ])('refuses %j', (text, message) => {
    expect(() => parseNewick(text)).toThrow(NewickError);
    expect(() => parseNewick(text)).toThrow(message);
  });
});

/** The order the charts draw a tree's species in: ladderized, then human first. */
const drawn = (text: string) => tipNames(rotateFirst(ladderize(parseNewick(text)), 'Homo sapiens'));

describe('the bundled tree', () => {
  const text = readFileSync(BUNDLED, 'utf8');

  // The fallback for a release without its own tree: a copy of the statistics
  // generator's topology-only tree (reactome/statistics-generator#34), byte
  // for byte, so the two never quietly differ.
  it("is statistics-generator's species_tree.nwk", () => {
    expect(createHash('sha256').update(readFileSync(BUNDLED)).digest('hex')).toBe(
      'c5c68ff9281e061f37f7a04044ea1eee845c711f0ccac41d6f7c826ab6b0f8c7'
    );
  });

  // Ladderized as ggtree does (ties in reverse of the written order, so rat
  // above mouse), then rotated: human first, then outward through its relatives.
  it('is drawn human first, then outward through its relatives', () => {
    expect(drawn(text)).toEqual([
      'Homo sapiens',
      'Rattus norvegicus',
      'Mus musculus',
      'Sus scrofa',
      'Bos taurus',
      'Canis familiaris',
      'Gallus gallus',
      'Xenopus tropicalis',
      'Danio rerio',
      'Caenorhabditis elegans',
      'Drosophila melanogaster',
      'Schizosaccharomyces pombe',
      'Saccharomyces cerevisiae',
      'Dictyostelium discoideum',
      'Plasmodium falciparum',
    ]);
  });
});

describe("releases 98 and 99's tree", () => {
  const text = readFileSync(RELEASE_98, 'utf8');

  it('is drawn human first, the rest in their ladderized order', () => {
    expect(drawn(text)).toEqual([
      'Homo sapiens',
      'Mus musculus',
      'Rattus norvegicus',
      'Sus scrofa',
      'Bos taurus',
      'Canis familiaris',
      'Gallus gallus',
      'Xenopus tropicalis',
      'Danio rerio',
      'Caenorhabditis elegans',
      'Drosophila melanogaster',
      'Schizosaccharomyces pombe',
      'Saccharomyces cerevisiae',
      'Dictyostelium discoideum',
      'Plasmodium falciparum',
    ]);
  });

  // Release 98's ordered_release_stats.tsv, which the R script sorted by this
  // tree as ggtree ladderizes it.
  it('ladderizes to the order of release 98’s statistics', () => {
    expect(tipNames(ladderize(parseNewick(text)))).toEqual([
      'Mus musculus',
      'Rattus norvegicus',
      'Homo sapiens',
      'Sus scrofa',
      'Bos taurus',
      'Canis familiaris',
      'Gallus gallus',
      'Xenopus tropicalis',
      'Danio rerio',
      'Caenorhabditis elegans',
      'Drosophila melanogaster',
      'Schizosaccharomyces pombe',
      'Saccharomyces cerevisiae',
      'Dictyostelium discoideum',
      'Plasmodium falciparum',
    ]);
  });
});

describe('ladderize', () => {
  it('puts the larger clade on top and keeps ties in reverse of the written order', () => {
    expect(tipNames(ladderize(parseNewick('(A,(B,C));')))).toEqual(['C', 'B', 'A']);
    expect(tipNames(ladderize(parseNewick('((A,B),C);')))).toEqual(['B', 'A', 'C']);
    expect(tipNames(ladderize(parseNewick('(A,B,C);')))).toEqual(['C', 'B', 'A']);
  });
});

describe('rotateFirst', () => {
  it('moves the child holding the tip to the front at every node, the rest kept in order', () => {
    expect(tipNames(rotateFirst(parseNewick('(A,(B,(C,H)),D);'), 'H'))).toEqual([
      'H',
      'C',
      'B',
      'A',
      'D',
    ]);
  });

  it('keeps the shape: the same clades, only their order changed', () => {
    const rotated = rotateFirst(parseNewick('((A,B),(C,H));'), 'H');
    expect(rotated.children.map((child) => tipNames(child))).toEqual([
      ['H', 'C'],
      ['A', 'B'],
    ]);
  });

  it('leaves a tree without the tip as it was', () => {
    expect(tipNames(rotateFirst(parseNewick('((A,B),C);'), 'H'))).toEqual(['A', 'B', 'C']);
  });
});

describe('pruneTo', () => {
  const tree = parseNewick('((A,B),(C,(D,E)));');

  it('drops tips not kept and the nodes left with one child', () => {
    const pruned = pruneTo(tree, new Set(['A', 'D', 'E']));
    expect(pruned && tipNames(pruned)).toEqual(['A', 'D', 'E']);
    expect(pruned?.children.map((child) => tipNames(child))).toEqual([['A'], ['D', 'E']]);
  });

  it('is null when no tip is kept', () => {
    expect(pruneTo(tree, new Set(['Z']))).toBeNull();
  });
});
