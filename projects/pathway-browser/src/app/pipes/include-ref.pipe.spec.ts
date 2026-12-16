import { beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { IncludeRefPipe } from './include-ref.pipe';
import { DomSanitizer } from '@angular/platform-browser';
import type { SafeHtml } from '@angular/platform-browser';
import type { LiteratureReference } from '../model/graph/publication/literature-reference.model';

// This spec previously imported the pipe and asserted nothing -- both lines of
// its body were commented out -- so it passed without exercising anything. The
// pipe turns author-year citations in summation text into links, which is worth
// covering: it builds regular expressions from curator-entered names.
//
// The sanitizer is stubbed to return the HTML unchanged so the linking itself
// can be asserted rather than a SafeHtml wrapper.
const sanitizer = {
  bypassSecurityTrustHtml: (value: string) => value as unknown as SafeHtml,
} as DomSanitizer;

const reference = (over: Partial<LiteratureReference> = {}) =>
  ({
    // An article, as every recorded one says it is: the pipe links nothing else.
    schemaClass: 'LiteratureReference',
    url: 'https://example.org/paper',
    year: 2005,
    author: [{ surname: 'Smith', initial: 'A' }],
    ...over,
  }) as LiteratureReference;

describe('IncludeRefPipe', () => {
  let pipe: IncludeRefPipe;

  beforeEach(() => {
    // The pipe takes its DomSanitizer through inject(), so it is built inside
    // an injection context with the stub supplied there.
    TestBed.configureTestingModule({
      providers: [{ provide: DomSanitizer, useValue: sanitizer }],
    });
    pipe = TestBed.runInInjectionContext(() => new IncludeRefPipe());
  });

  it('links a single-author citation', () => {
    const out = pipe.transform('as shown by Smith A. 2005 in vitro', [reference()]);
    expect(out).toContain('<a href="https://example.org/paper">Smith A. 2005</a>');
  });

  it('links an "et al" citation', () => {
    const out = pipe.transform('Smith A. et al, 2005 reported', [reference()]);
    expect(out).toContain('<a href="https://example.org/paper">');
    expect(out).toContain('et al');
  });

  it('links a two-author citation joined by "and"', () => {
    const out = pipe.transform('Smith A. and Jones B. 2005 found', [
      reference({
        author: [
          { surname: 'Smith', initial: 'A' },
          { surname: 'Jones', initial: 'B' },
        ],
      } as Partial<LiteratureReference>),
    ]);
    expect(out).toContain('<a href="https://example.org/paper">Smith A. and Jones B. 2005</a>');
  });

  it('leaves text alone when nothing matches', () => {
    expect(pipe.transform('no citations here', [reference()])).toBe('no citations here');
  });

  it('ignores references without a url', () => {
    const out = pipe.transform('Smith A. 2005', [reference({ url: undefined })]);
    expect(out).toBe('Smith A. 2005');
  });

  // #1439: "(… reviewed by Gray Jr. et al. 2008)" stayed plain text: the
  // generational suffix sits between the surname and "et al", where the
  // pattern allowed only initials.
  it('links a citation whose surname carries a suffix', () => {
    for (const suffix of ['Jr.', 'Jr', 'Sr.', 'II', 'III']) {
      const out = pipe.transform(`reviewed by Smith ${suffix} et al. 2005)`, [reference()]);
      expect(out, suffix).toContain(
        `<a href="https://example.org/paper">Smith ${suffix} et al. 2005</a>`
      );
    }
  });

  it('links a two-author citation whose first surname carries a suffix', () => {
    const out = pipe.transform('Smith Jr. and Jones 2005 found', [
      reference({
        author: [
          { surname: 'Smith', initial: 'A' },
          { surname: 'Jones', initial: 'B' },
        ],
      } as Partial<LiteratureReference>),
    ]);
    expect(out).toContain('<a href="https://example.org/paper">Smith Jr. and Jones 2005</a>');
  });

  // A surname is curated text, not a pattern: one with a regular-expression
  // character either broke the match or matched other text.
  it('matches a surname literally', () => {
    const dotted = reference({
      author: [{ surname: 'St. Smith', initial: 'A' }],
    } as Partial<LiteratureReference>);
    expect(pipe.transform('StX Smith et al. 2005', [dotted])).toBe('StX Smith et al. 2005');
    expect(pipe.transform('St. Smith et al. 2005', [dotted])).toContain('<a href=');
    const bracketed = reference({
      author: [{ surname: 'Smith (A)', initial: 'A' }],
    } as Partial<LiteratureReference>);
    expect(() => pipe.transform('Smith (A) 2005', [bracketed])).not.toThrow();
    expect(pipe.transform('Smith (A) 2005', [bracketed])).toContain('<a href=');
  });
});
