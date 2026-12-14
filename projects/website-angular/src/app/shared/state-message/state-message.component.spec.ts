import { Input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { StateMessageComponent } from './state-message.component';
import { stateWords, type StateSituation } from './state-words';

const SITUATIONS: StateSituation[] = [
  'not-found',
  'unavailable',
  'slow',
  'not-accepted',
  'failed',
  'still-waiting',
  'no-results',
  'no-identifiers',
  'part-failed',
];

// contracts/messages.md: words a message must not use.
const FORBIDDEN = [/\bentity\b/i, /^error$/i, /\b[1-5]\d\d\b/, /please try again later/i];

describe('the state words', () => {
  it('say a service that is down is unavailable, and offer to try again and go home', () => {
    expect(stateWords('unavailable', { thing: 'this pathway' })).toEqual({
      heading: "This pathway isn't available just now",
      sentence:
        'The service that provides it is not answering. This usually passes within a few minutes.',
      role: 'alert',
      retry: true,
      home: true,
    });
  });

  it('name the kind and the id of what does not exist, and offer to search for it', () => {
    const words = stateWords('not-found', { kind: 'pathway', id: 'R-HSA-0000001' });
    expect(words.heading).toBe('Reactome has no pathway R-HSA-0000001');
    expect(words.search).toBe('R-HSA-0000001');
    expect(words.retry).toBe(false);
    // A page that cannot tell the kind does not fall back to "entity".
    expect(stateWords('not-found', { id: 'R-HSA-0000001' }).heading).toBe(
      'Reactome has no object R-HSA-0000001'
    );
  });

  it('agree with a plural thing', () => {
    const subject = { thing: 'the search results', plural: true };
    expect(stateWords('unavailable', subject).heading).toBe(
      "The search results aren't available just now"
    );
    expect(stateWords('slow', subject).heading).toBe('The search results are taking too long');
    expect(stateWords('still-waiting', subject).sentence).toBe(
      'The search results are taking longer than usual.'
    );
  });

  it('keep the analysis form its own reason for refusing the data', () => {
    const reason = 'The analysis service could not read the submitted data.';
    expect(stateWords('not-accepted', { reason }).sentence).toBe(reason);
  });

  it('announce failures as alerts, and waits and answers of nothing as status', () => {
    const roles = Object.fromEntries(SITUATIONS.map((s) => [s, stateWords(s).role]));
    expect(roles).toEqual({
      'not-found': 'status',
      unavailable: 'alert',
      slow: 'alert',
      'not-accepted': 'alert',
      failed: 'alert',
      'still-waiting': 'status',
      'no-results': 'status',
      'no-identifiers': 'status',
      'part-failed': 'alert',
    });
  });

  it('never use the words the contract rules out', () => {
    for (const situation of SITUATIONS) {
      const words = stateWords(situation, { thing: 'this pathway', query: 'TP53', part: 'x' });
      for (const text of [words.heading ?? '', words.sentence]) {
        for (const forbidden of FORBIDDEN) expect(text, situation).not.toMatch(forbidden);
      }
    }
  });

  it('give a part of a page no heading of its own', () => {
    expect(stateWords('part-failed', { part: 'some proteins' })).toMatchObject({
      sentence: "Some proteins couldn't be loaded, so this is incomplete. Try again later.",
    });
    expect(stateWords('part-failed').heading).toBeUndefined();
  });
});

describe('the state message', () => {
  // Signal inputs are made known to JIT by the CLI's own transform, which these
  // specs run without (vitest.config.ts): unmarked, every input reads as unset.
  // So they are marked here as that transform marks them.
  const inputs = ['situation', 'thing', 'plural', 'kind', 'id', 'query', 'part', 'reason'];
  for (const name of [...inputs, 'offerRetry', 'offerHome', 'level']) {
    const options = { alias: name, required: name === 'situation', isSignal: true };
    const mark: unknown = Input(options);
    if (typeof mark !== 'function') throw new Error('Input() gave no decorator');
    Reflect.apply(mark, undefined, [StateMessageComponent.prototype, name]);
  }

  function render(inputs: Record<string, unknown>) {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(StateMessageComponent);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    const native: unknown = fixture.nativeElement;
    if (!(native instanceof HTMLElement)) throw new Error('nothing rendered');
    return { fixture, element: native };
  }

  it('is announced, with its heading at the level asked for', () => {
    const { element } = render({ situation: 'unavailable', thing: 'the analysis', level: 1 });
    const message = element.querySelector('[role]');
    expect(message?.getAttribute('role')).toBe('alert');
    expect(element.querySelector('h1')?.textContent).toBe("The analysis isn't available just now");
  });

  it('asks again in place when Try again is pressed', () => {
    const { fixture, element } = render({ situation: 'slow', thing: 'this pathway' });
    let asked = 0;
    fixture.componentInstance.retry.subscribe(() => asked++);
    const button = element.querySelector('button');
    expect(button?.textContent).toBe('Try again');
    button?.click();
    expect(asked).toBe(1);
  });

  it('links a search for the id that was not found, and home', () => {
    const { element } = render({ situation: 'not-found', kind: 'person', id: '141896' });
    const links = [...element.querySelectorAll('a')].map((a) => [
      a.textContent,
      a.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Search for 141896', '/content/query?q=141896'],
      ['Home', '/'],
    ]);
    expect(element.querySelector('button')).toBeNull();
  });

  it('offers nothing while it is still waiting, and lets the page turn a step off', () => {
    const waiting = render({ situation: 'still-waiting', thing: 'this pathway' });
    expect(waiting.element.querySelector('[role]')?.getAttribute('role')).toBe('status');
    expect(waiting.element.querySelectorAll('a, button')).toHaveLength(0);
    TestBed.resetTestingModule();
    const embedded = render({ situation: 'unavailable', offerHome: false });
    expect(embedded.element.querySelectorAll('a')).toHaveLength(0);
    expect(embedded.element.querySelectorAll('button')).toHaveLength(1);
  });
});
