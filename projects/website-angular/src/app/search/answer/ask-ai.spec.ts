import { beforeEach, describe, expect, it } from 'vitest';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SITE_PROFILES } from '../../../config/environments';
import { askAiAction, AskAiRequest, offersAskAi, startsAnswer } from './ask-ai';

const ORIGIN = 'https://beta.example.org';

describe('the Ask AI sparkle', () => {
  describe('what a click does', () => {
    it('asks about the text in the box, trimmed', () => {
      expect(askAiAction('  apoptosis ', ORIGIN)).toEqual({ kind: 'answer', query: 'apoptosis' });
    });

    it('opens the guest chat, not the chooser, when the box is empty', () => {
      expect(askAiAction('', ORIGIN)).toEqual({
        kind: 'chat',
        url: 'https://beta.example.org/chat/guest/',
      });
    });

    it('treats spaces alone as an empty box', () => {
      expect(askAiAction(' \n\t ', ORIGIN)?.kind).toBe('chat');
    });
  });

  describe('where it is shown', () => {
    it('is absent where the deployment offers no answer, as on the public site', () => {
      expect(offersAskAi(SITE_PROFILES.production)).toBe(false);
      expect(offersAskAi({})).toBe(false);
    });

    it('is shown where the answer is offered', () => {
      expect(offersAskAi(SITE_PROFILES.beta)).toBe(true);
      expect(offersAskAi(SITE_PROFILES.development)).toBe(true);
    });
  });

  describe('the request, from the sparkle to the search page', () => {
    const never = () => new Promise<boolean>(() => undefined);
    let request: AskAiRequest;
    beforeEach(() => {
      request = TestBed.inject(AskAiRequest);
    });

    it('is taken once, for the query asked about', () => {
      request.request('  apoptosis ', never);
      expect(request.pending()).toBe('apoptosis');
      expect(request.take('TP53')).toBe(false);
      expect(request.take('apoptosis')).toBe(true);
      // Spent: what a reload, Back or Forward sees.
      expect(request.pending()).toBeNull();
      expect(request.take('apoptosis')).toBe(false);
    });

    it('is set before the navigation starts, which may activate the page at once', () => {
      let seen: string | null = 'not navigated';
      request.request('apoptosis', () => {
        seen = request.pending();
        return never();
      });
      expect(seen).toBe('apoptosis');
    });

    it('is dropped once its navigation has ended and rendered, if nothing took it', async () => {
      // A cancelled navigation, or one the search page did not answer: the
      // request must not wait for a later visit to the same query.
      request.request('apoptosis', () => Promise.resolve(false));
      await Promise.resolve();
      await Promise.resolve();
      TestBed.inject(ApplicationRef).tick();
      expect(request.pending()).toBeNull();
    });

    it('drops only its own request, not a newer one', async () => {
      let finish: (ok: boolean) => void = () => undefined;
      request.request('apoptosis', () => new Promise<boolean>((resolve) => (finish = resolve)));
      request.request('TP53', never);
      finish(true);
      await Promise.resolve();
      await Promise.resolve();
      TestBed.inject(ApplicationRef).tick();
      expect(request.pending()).toBe('TP53');
    });

    it('is dropped by a plain search', () => {
      request.request('apoptosis', never);
      request.clear();
      expect(request.take('apoptosis')).toBe(false);
    });

    it('about the search on show, goes straight to the page and is never pending', () => {
      const heard: string[] = [];
      const sub = request.askedHere.subscribe((query) => heard.push(query));
      request.request('TP53', never);
      request.askHere(' apoptosis ');
      sub.unsubscribe();
      expect(heard).toEqual(['apoptosis']);
      expect(request.pending()).toBeNull();
    });
  });

  describe('starting the answer in the panel', () => {
    const panel = { available: true, query: 'apoptosis', askingFor: null };

    it('starts for a request about its query', () => {
      expect(startsAnswer({ ...panel, requested: { query: 'apoptosis' } })).toBe(true);
    });

    it('does not start without a request: the panel waits for its own button', () => {
      expect(startsAnswer({ ...panel, requested: null })).toBe(false);
    });

    it('does not start for a request about another query', () => {
      expect(startsAnswer({ ...panel, requested: { query: 'TP53' } })).toBe(false);
    });

    it('does not restart, and pay twice for, an answer already on its way', () => {
      expect(
        startsAnswer({ ...panel, requested: { query: 'apoptosis' }, askingFor: 'apoptosis' })
      ).toBe(false);
    });

    it('does not start where answers are not offered', () => {
      expect(startsAnswer({ ...panel, available: false, requested: { query: 'apoptosis' } })).toBe(
        false
      );
    });
  });
});
