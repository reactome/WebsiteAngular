import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ladderize, NewickError, parseNewick, pruneTo, tipNames } from './newick';

const BUNDLED = path.join(__dirname, '../../../assets/stats/species_tree.nwk');

describe('parseNewick', () => {
  it('reads tips, inner labels and lengths', () => {
    const tree = parseNewick("((A_b:1.5,C:2)'14':0.25,D:3e2);");
    expect(tipNames(tree)).toEqual(['A b', 'C', 'D']);
    expect(tree.children[0]?.name).toBe('14');
  });

  it("keeps a quoted label's underscores, and reads a doubled quote as one", () => {
    expect(tipNames(parseNewick("('a_b','it''s');"))).toEqual(['a_b', "it's"]);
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

describe('the bundled tree', () => {
  const text = readFileSync(BUNDLED, 'utf8');

  // The fallback for a release without its own tree: a copy of the statistics
  // generator's, byte for byte, so the two never quietly differ.
  it("is statistics-generator's species_tree.nwk", () => {
    expect(createHash('sha256').update(readFileSync(BUNDLED)).digest('hex')).toBe(
      '9c29e5391f5c0a90bebc7baa40f3508384b80b509bda478e9c7eb70916f69fce'
    );
  });

  // Release 98's ordered_release_stats.tsv, which the R script sorted by this
  // tree as ggtree ladderizes it: the order the charts' rows must take.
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
