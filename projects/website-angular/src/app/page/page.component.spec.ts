import { TestBed } from '@angular/core/testing';
import { ChangeDetectorRef, ElementRef } from '@angular/core';
import { ActivatedRoute, UrlSegment } from '@angular/router';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { PageComponent } from './page.component';
import { ContentService, type PageContent } from '../../services/content.service';
import { StatsService } from '../../services/stats.service';
import { PageHead } from '../../utils/page-head';

/** A content page as getPage gives it, cut down. */
const page = (title: string): PageContent =>
  ({ title, description: `About ${title}.`, body: `The ${title} page.` }) as PageContent;

/** Long enough for the page's own awaits (marked) to settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('PageComponent, going from one page to another', () => {
  function open() {
    const url = new Subject<UrlSegment[]>();
    const answers = new Map<string, Subject<PageContent | null>>();
    const set = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: ActivatedRoute, useValue: { url, snapshot: { data: {}, fragment: null } } },
        {
          provide: ContentService,
          useValue: {
            getPage: (_type: string, slug: string) => {
              const answer = new Subject<PageContent | null>();
              answers.set(slug, answer);
              return answer;
            },
          },
        },
        { provide: StatsService, useValue: {} },
        { provide: PageHead, useValue: { set, notFound: vi.fn() } },
        { provide: ElementRef, useValue: new ElementRef(document.createElement('div')) },
        { provide: ChangeDetectorRef, useValue: { markForCheck: () => undefined } },
      ],
    });
    const component = TestBed.runInInjectionContext(() => new PageComponent());
    component.ngOnInit();
    const go = (slug: string) => url.next([new UrlSegment('about', {}), new UrlSegment(slug, {})]);
    return { component, go, answers, set };
  }

  it("drops the first page's answer when it comes after the second's", async () => {
    const { component, go, answers, set } = open();
    go('a');
    go('b');
    answers.get('b')?.next(page('B'));
    await settle();
    // The first page's answer, late.
    answers.get('a')?.next(page('A'));
    await settle();
    expect(component.page?.title).toBe('B');
    expect(set.mock.calls.map(([fields]: [{ title: string }]) => fields.title)).toEqual([
      'B · Reactome',
    ]);
    expect(String(component.renderedContent)).toContain('The B page.');
    expect(String(component.renderedContent)).not.toContain('The A page.');
  });
});
