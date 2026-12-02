import { beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ChangeDetectorRef, Component } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { SearchBarComponent } from './search-bar.component';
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
