import { describe, expect, it } from 'vitest';
import articleExcerpt, { EXCERPT_WORDS, firstPathwayLink } from './articleExcerpt';

// The excerpts of the news index and listing (#951): "..." only when cut, and
// the body rendered first, so a reader is never shown its Markdown.
describe('articleExcerpt', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i + 1}`).join(' ');

  it('keeps a body under the word limit whole, rendered, with no "..."', () => {
    expect(articleExcerpt(`## A title\n\n${words(10)}\n`)).toBe(
      `<h2>A title</h2>\n<p>${words(10)}</p>\n`
    );
  });

  it('cuts a body over the word limit, ending it in "..."', () => {
    // The heading's two words count, as a reader sees them; "##" is not one.
    expect(articleExcerpt(`## A title\n\n${words(EXCERPT_WORDS)}`)).toBe(
      `<h2>A title</h2>\n<p>${words(EXCERPT_WORDS - 2)} ...</p>`
    );
  });

  it('keeps a body of exactly the word limit whole, with no "..."', () => {
    expect(articleExcerpt(words(EXCERPT_WORDS))).toBe(`<p>${words(EXCERPT_WORDS)}</p>\n`);
  });

  it('keeps a body under the word limit whole however long its tags are', () => {
    const body = `<p><img src="/a/long/path.png" alt="${words(EXCERPT_WORDS)}"> ${words(10)}</p>`;
    expect(articleExcerpt(body)).toBe(body);
  });

  it('leaves no Markdown behind where the cut goes through a link or bold words', () => {
    // As the V98 announcement's opening: a cut inside a link's name left
    // `[Developmental Cell Lineages of` written out, and one inside bold an
    // unpaired `**`.
    const link = '[A pathway with a long name](</content/detail/R-HSA-9820460>)';
    const excerpt = articleExcerpt(`${words(EXCERPT_WORDS - 2)} ${link} and **bold words** after`);
    expect(excerpt).toBe(
      `<p>${words(EXCERPT_WORDS - 2)} <a href="/content/detail/R-HSA-9820460">A pathway ...</a></p>`
    );
    const bold = articleExcerpt(`${words(EXCERPT_WORDS - 1)} **bold words** after`);
    expect(bold).toBe(`<p>${words(EXCERPT_WORDS - 1)} <strong>bold ...</strong></p>`);
    for (const shown of [excerpt, bold]) {
      expect(shown).not.toContain('**');
      expect(shown).not.toContain('](');
    }
  });
});

describe('firstPathwayLink, the featured pathway in an announcement', () => {
  it("reads the first Pathway Browser link's pathway and text, by stable id or by number", () => {
    expect(
      firstPathwayLink(
        articleExcerpt(
          'New: [Signaling by A &amp; B](</content/detail/R-HSA-1>) and ' +
            '[Cell *lineages*](</PathwayBrowser/#R-HSA-9820460>), [C](</PathwayBrowser/#2>)'
        )
      )
    ).toEqual({ name: 'Cell lineages', stId: 'R-HSA-9820460' });
    expect(firstPathwayLink(articleExcerpt('[A & B](</PathwayBrowser/#9006934>)'))).toEqual({
      name: 'A & B',
      stId: 'R-HSA-9006934',
    });
    expect(firstPathwayLink(articleExcerpt('No pathway here.'))).toBeNull();
  });

  it('passes over a linked picture, which has no text, for the next link', () => {
    // As the V58 announcement opens: its illustration, linked to a pathway.
    const body =
      '**[![An illustration](/uploads/a.png)](</PathwayBrowser/#R-HSA-8862803>)**\n\n' +
      'New: [FBXL7 down-regulates AURKA](</PathwayBrowser/#R-HSA-8854050>) and ' +
      '[Keratinization](</PathwayBrowser/#R-HSA-6805567>).';
    expect(firstPathwayLink(articleExcerpt(body))).toEqual({
      name: 'FBXL7 down-regulates AURKA',
      stId: 'R-HSA-8854050',
    });
    expect(
      firstPathwayLink(articleExcerpt('[![A picture](/a.png)](</PathwayBrowser/#R-HSA-1>)'))
    ).toBeNull();
  });
});
