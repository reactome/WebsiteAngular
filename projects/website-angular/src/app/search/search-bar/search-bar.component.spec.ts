import { beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ChangeDetectorRef, Component } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { fittingPlaceholder, PLACEHOLDERS, SearchBarComponent } from './search-bar.component';
import { AskAiRequest } from '../answer/ask-ai';

/**
 * The bar's own handling of the sparkle's request, on the real class: a plain
 * search must drop a request the sparkle made and the page has not yet taken.
 * Navigation is held, so the request is still pending when the reader acts.
 */
describe('SearchBarComponent and the Ask AI request', () => {
  let bar: SearchBarComponent;
  let request: AskAiRequest;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        // Constructed directly, as in search.component.spec.ts: no host view.
        { provide: ChangeDetectorRef, useValue: { markForCheck: () => undefined } },
      ],
    });
    const router = TestBed.inject(Router);
    router.navigateByUrl = () => new Promise<boolean>(() => undefined);
    request = TestBed.inject(AskAiRequest);
    bar = TestBed.runInInjectionContext(() => new SearchBarComponent());
    bar.text.set('apoptosis');
  });

  it('asks, with text in the box', () => {
    bar.onAskAi();
    expect(request.pending()).toBe('apoptosis');
  });

  it('drops the request when Enter then runs a plain search', () => {
    bar.onAskAi();
    bar.onSubmit(new Event('submit'));
    expect(request.pending()).toBeNull();
  });

  it('drops the request when a suggestion is picked instead', () => {
    bar.onAskAi();
    bar.selectSuggestion('apoptosis');
    expect(request.pending()).toBeNull();
  });
});

/**
 * The arrow keys, heard on the window: the bar holds them back only to step
 * through its open suggestions. In the header of every page on a phone-width
 * window (spec 034), holding them back always stopped every page scrolling.
 */
describe('SearchBarComponent and the arrow keys', () => {
  let bar: SearchBarComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ChangeDetectorRef, useValue: { markForCheck: () => undefined } },
      ],
    });
    bar = TestBed.runInInjectionContext(() => new SearchBarComponent());
  });

  const key = (name: string) => new KeyboardEvent('keydown', { key: name, cancelable: true });

  it('leaves them to the page while no suggestions are open', () => {
    for (const [press, name] of [
      [bar.onKeyDownArrowDown.bind(bar), 'ArrowDown'],
      [bar.onKeyDownArrowUp.bind(bar), 'ArrowUp'],
    ] as const) {
      const event = key(name);
      press(event);
      expect(event.defaultPrevented, name).toBe(false);
    }
    bar.suggestions = ['apoptosis'];
    const closed = key('ArrowDown');
    bar.onKeyDownArrowDown(closed);
    expect(closed.defaultPrevented, 'suggestions loaded but closed').toBe(false);
  });

  it('steps through the open suggestions, and keeps the page still', () => {
    bar.suggestions = ['apoptosis', 'autophagy'];
    bar.showSuggestions.set(true);
    const down = key('ArrowDown');
    bar.onKeyDownArrowDown(down);
    expect(down.defaultPrevented).toBe(true);
    expect(bar.text()).toBe('apoptosis');
    const up = key('ArrowUp');
    bar.onKeyDownArrowUp(up);
    expect(up.defaultPrevented).toBe(true);
    expect(bar.text()).toBe('autophagy');
  });
});

@Component({ template: '' })
class SearchPageStub {}

/**
 * Whether the sparkle navigates or asks the page on show: only the very same
 * search -- query and filters -- is asked in place.
 */
describe('SearchBarComponent and the search already on show', () => {
  let router: Router;
  let request: AskAiRequest;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'content/query', component: SearchPageStub }]),
        { provide: ChangeDetectorRef, useValue: { markForCheck: () => undefined } },
      ],
    });
    router = TestBed.inject(Router);
    request = TestBed.inject(AskAiRequest);
  });

  async function barOn(url: string): Promise<SearchBarComponent> {
    await router.navigateByUrl(url);
    // Held from here, so a request made for a navigation stays visible.
    router.navigateByUrl = () => new Promise<boolean>(() => undefined);
    const bar = TestBed.runInInjectionContext(() => new SearchBarComponent());
    bar.text.set('apoptosis');
    return bar;
  }

  it('asks the page in place for the same search', async () => {
    const bar = await barOn('/content/query?q=apoptosis');
    const heard: string[] = [];
    const sub = request.askedHere.subscribe((query) => heard.push(query));
    bar.onAskAi();
    sub.unsubscribe();
    expect(heard).toEqual(['apoptosis']);
    expect(request.pending()).toBeNull();
  });

  it('navigates when the filters differ, though the query is the same', async () => {
    const bar = await barOn('/content/query?q=apoptosis&species=Homo%20sapiens');
    const heard: string[] = [];
    const sub = request.askedHere.subscribe((query) => heard.push(query));
    bar.onAskAi();
    sub.unsubscribe();
    expect(heard).toEqual([]);
    expect(request.pending()).toBe('apoptosis');
  });
});

/** The hint the box shows: the longest that fits whole (spec 034, T044). */
describe('fittingPlaceholder', () => {
  // 10px a character: easy to reason about, and the order is all that matters.
  const width = (text: string) => text.length * 10;

  it('shows the whole hint where it fits', () => {
    expect(fittingPlaceholder(1000, width)).toBe('Search proteins, pathways, complexes');
  });

  it('shows a hint exactly as wide as the room', () => {
    expect(fittingPlaceholder(width('Search proteins, pathways'), width)).toBe(
      'Search proteins, pathways'
    );
  });

  it('falls back to the next shorter hint, whole, never one cut short', () => {
    expect(fittingPlaceholder(width('Search proteins, pathways') - 1, width)).toBe(
      'Search Reactome'
    );
  });

  it('says "Search" where nothing fits', () => {
    expect(fittingPlaceholder(0, width)).toBe('Search');
  });

  it('lists its hints longest first', () => {
    const lengths = PLACEHOLDERS.map((hint) => hint.length);
    expect([...lengths].sort((a, b) => b - a)).toEqual(lengths);
  });
});
