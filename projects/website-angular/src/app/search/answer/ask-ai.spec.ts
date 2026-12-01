import { describe, expect, it } from 'vitest';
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

  describe('starting the answer on the search page', () => {
    const panel = { available: true, askingFor: null };

    it('starts once for the query asked about, and not again', () => {
      const request = new AskAiRequest();
      request.request('apoptosis');
      expect(startsAnswer(request, { ...panel, query: 'apoptosis' })).toBe(true);
      // Spent: what a reload or Back sees, since nothing put it back.
      expect(request.pending()).toBeNull();
      expect(startsAnswer(request, { ...panel, query: 'apoptosis' })).toBe(false);
    });

    it('does not start without a request: the panel waits for its own button', () => {
      expect(startsAnswer(new AskAiRequest(), { ...panel, query: 'apoptosis' })).toBe(false);
    });

    it('leaves a request for another query waiting for the page to catch up', () => {
      const request = new AskAiRequest();
      request.request('TP53');
      expect(startsAnswer(request, { ...panel, query: 'apoptosis' })).toBe(false);
      expect(request.pending()).toBe('TP53');
      expect(startsAnswer(request, { ...panel, query: 'TP53' })).toBe(true);
    });

    it('is dropped by a plain search', () => {
      const request = new AskAiRequest();
      request.request('apoptosis');
      request.clear();
      expect(startsAnswer(request, { ...panel, query: 'apoptosis' })).toBe(false);
    });

    it('does not restart an answer already on its way for the query', () => {
      const request = new AskAiRequest();
      request.request('apoptosis');
      expect(startsAnswer(request, { ...panel, query: 'apoptosis', askingFor: 'apoptosis' })).toBe(
        false
      );
      expect(request.pending()).toBeNull();
    });

    it('does not start where answers are not offered', () => {
      const request = new AskAiRequest();
      request.request('apoptosis');
      expect(startsAnswer(request, { ...panel, available: false, query: 'apoptosis' })).toBe(false);
    });
  });
});
