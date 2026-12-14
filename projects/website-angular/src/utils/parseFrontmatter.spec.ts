import { describe, expect, it } from 'vitest';
import parseFrontmatter from './parseFrontmatter';

const front = (lines: string) => parseFrontmatter(`---\n${lines}\n---\nThe body.\n`).frontmatter;

describe('parseFrontmatter', () => {
  // A FAQ question's title showed its backslashes: ...the \"Immune\" category.
  it('undoes the escapes in a double-quoted value', () => {
    expect(front(String.raw`title: "the \"Immune\" category, a \\ and a\nline"`)['title']).toBe(
      'the "Immune" category, a \\ and a\nline'
    );
  });

  it("makes a single-quoted value's doubled quote one", () => {
    expect(front("title: 'Reactome''s spotlight'")['title']).toBe("Reactome's spotlight");
  });

  it('keeps an unquoted value as written', () => {
    expect(front(String.raw`title: A \"plain\" title`)['title']).toBe(
      String.raw`A \"plain\" title`
    );
  });

  it('unquotes list items as it does values', () => {
    expect(front(`tags:\n  - "a \\"b\\""\n  - 'c''d'`)['tags']).toEqual(['a "b"', "c'd"]);
  });

  // The spotlight's short form for the home page (#1365), as Tina's text box
  // and the add-article skill write it: Markdown over several lines.
  it('reads a literal block over several lines and paragraphs', () => {
    const matter = front(
      'title: "A spotlight"\nsummary: |-\n  First line: with a colon.\n  Second line.\n\n  Second paragraph.\ndate: "2026-12-14"'
    );
    expect(matter['summary']).toBe('First line: with a colon.\nSecond line.\n\nSecond paragraph.');
    expect(matter['date']).toBe('2026-12-14');
  });

  // As Tina saves them (js-yaml's safeDump): an emoji as a YAML-only escape,
  // paragraphs as \n inside one double-quoted line.
  it('reads the escapes Tina writes that JSON has no word for', () => {
    expect(front(String.raw`summary: "Gene \U0001F9EC here\n\nNext paragraph"`)['summary']).toBe(
      'Gene \u{1F9EC} here\n\nNext paragraph'
    );
  });

  it('reads a block with an indentation digit, keeping the extra spaces', () => {
    const matter = front(
      'summary: |2-\n    Indented first line.\n  Second line.\ndate: "2026-12-14"'
    );
    expect(matter['summary']).toBe('  Indented first line.\nSecond line.');
    expect(matter['date']).toBe('2026-12-14');
  });
});
