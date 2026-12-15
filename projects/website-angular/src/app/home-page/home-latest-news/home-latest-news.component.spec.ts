import { describe, expect, it } from 'vitest';
import {
  ChangeDetectorRef,
  EnvironmentInjector,
  createEnvironmentInjector,
  runInInjectionContext,
  signal,
} from '@angular/core';
import { HomeLatestNewsComponent } from './home-latest-news.component';
import { NavOptionsService } from '../../../services/nav-options.service';
import { ContentService } from '../../../services/content.service';
import articleExcerpt, { EXCERPT_WORDS } from '../../../utils/articleExcerpt';

function component(): HomeLatestNewsComponent {
  const injector = createEnvironmentInjector(
    [
      { provide: NavOptionsService, useValue: { navOptions: signal({}) } },
      { provide: ContentService, useValue: {} },
      { provide: ChangeDetectorRef, useValue: { markForCheck: () => undefined } },
    ],
    null as unknown as EnvironmentInjector
  );
  return runInInjectionContext(injector, () => new HomeLatestNewsComponent());
}

describe('HomeLatestNewsComponent.summaryOf', () => {
  const summary = (excerpt: string) =>
    component().summaryOf({ title: 'A title', date: new Date(0), slug: 'a', tags: [], excerpt });
  /** The line for a story with this body, through the excerpt the news index writes (#951). */
  const ofStory = (title: string, body: string) =>
    component().summaryOf({
      title,
      date: new Date(0),
      slug: 'a',
      tags: [],
      excerpt: articleExcerpt(body),
    });

  it('prints no tag, and leaves out the title the story opens with', () => {
    expect(
      ofStory(
        'V98 Released',
        '## V98 Released\n\nTopics with new or revised pathways in this release include several'
      )
    ).toBe('Topics with new or revised pathways in this release include several');
  });

  it('shows an address written in angle brackets as the address', () => {
    // As the deprecated RESTful API announcement reads
    expect(
      ofStory(
        'An API',
        'It is available from our website at <https://reactome.org/ContentService/> and is designed'
      )
    ).toBe(
      'It is available from our website at https://reactome.org/ContentService/ and is designed'
    );
  });

  it('keeps prose with a less-than and a greater-than', () => {
    expect(ofStory('Enriched', 'Pathways enriched at p < 0.05 and q > 1 here')).toBe(
      'Pathways enriched at p < 0.05 and q > 1 here'
    );
  });

  it('prints no half of a link the excerpt was cut through', () => {
    // As V77's and V96's excerpts ended: the cut went through the link.
    const opening = Array.from({ length: 46 }, () => 'word').join(' ');
    expect(
      ofStory(
        'V77',
        `${opening} include [Maturation of the nucleoprotein](</PathwayBrowser/#R-HSA-1>) and more`
      )
    ).toBe(`${opening} include Maturation of the ...`);
  });

  it('reads the text of an excerpt written as HTML', () => {
    expect(summary('<p>Out now: <a href="/x">A &amp; B</a> are new.</p>')).toBe(
      'Out now: A & B are new.'
    );
  });

  // #951: the lead item's line is the index's excerpt, which ends in "..." only
  // when it was cut; this keeps that "..." and adds none of its own.
  describe('from the excerpt the news index writes', () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i + 1}`).join(' ');
    const ofBody = (body: string) => summary(articleExcerpt(body));

    it('ends in no "..." under the word limit', () => {
      expect(ofBody(`## A title\n\n${words(10)}`)).toBe(words(10));
    });

    it('ends in "..." over the word limit', () => {
      expect(ofBody(words(EXCERPT_WORDS + 5))).toBe(`${words(EXCERPT_WORDS)} ...`);
    });

    it('ends in no "..." at exactly the word limit', () => {
      expect(ofBody(words(EXCERPT_WORDS))).toBe(words(EXCERPT_WORDS));
    });

    it('ends in no "..." under the word limit, however long the tags are', () => {
      expect(ofBody(`<p title="${words(EXCERPT_WORDS)}">${words(10)}</p>`)).toBe(words(10));
    });
  });
});
