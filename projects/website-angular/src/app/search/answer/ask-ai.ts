/**
 * The search bar's "Ask AI" sparkle: what it does, and how its request reaches
 * the answer panel on the search page.
 *
 * With text in the box it opens the search page for that text and starts the
 * React-to-Me answer there at once -- the click on the sparkle is the reader's
 * opt-in, standing in for the click on the panel's own button. With an empty
 * box there is nothing to answer, so it opens the guest chat instead.
 *
 * The request travels in memory, not in the URL. A `?ai=1` would make the
 * address itself start a paid answer: a reload would ask again, a shared or
 * bookmarked link would ask for everyone who opens it, and a crawler that runs
 * scripts would ask for every such link it found -- which is exactly what the
 * opt-in exists to prevent (`specs/005-search-page-answers/research.md`, D5).
 * Router state is no better: Angular writes it into `history.state` and hands
 * it back on a reload and on Back, so it would re-ask there too. Held here, it
 * is taken once, by the panel for the query it was made for, and a reload
 * starts from nothing: the page shows its ordinary invitation, one click away.
 */
import { Injectable, signal } from '@angular/core';
import type { SiteProfile } from '../../../config/environments';
import { GUEST_CHAT_PATH, guestChatUrl } from './chat-handoff';

/** What the sparkle says, as its accessible name and its tooltip. */
export const ASK_AI_LABEL = 'Ask AI about this';
/** What it says with nothing in the box, where it opens the chat instead. */
export const OPEN_CHAT_LABEL = 'Ask AI in a new chat';

/** What a click on the sparkle does, given what is in the box. */
export type AskAiAction = { kind: 'answer'; query: string } | { kind: 'chat'; url: string };

/**
 * An answer for the text, or the guest chat when there is no text. Spaces
 * alone are no text: they would search for nothing.
 *
 * Null only if the chat's address fails the same origin and path check the
 * hand-off applies, which for this fixed path means something is badly wrong;
 * doing nothing is then the safe answer.
 */
export function askAiAction(text: string, origin: string): AskAiAction | null {
  const query = text.trim();
  if (query) return { kind: 'answer', query };
  const url = guestChatUrl(GUEST_CHAT_PATH, origin);
  return url ? { kind: 'chat', url } : null;
}

/**
 * Whether a deployment shows the sparkle: only where it offers the answer, the
 * same switch the answer panel uses. Absent means off, as on the public site.
 */
export function offersAskAi(profile: Pick<SiteProfile, 'searchAnswerEndpoint'>): boolean {
  return !!profile.searchAnswerEndpoint;
}

/**
 * A request for an answer, from the sparkle to the search page's panel.
 *
 * Root-scoped because the two never share an injector: the sparkle may be on
 * the home page, and the panel's own `AnswerService` is scoped to the panel.
 */
@Injectable({ providedIn: 'root' })
export class AskAiRequest {
  private readonly _pending = signal<string | null>(null);
  /** The query an answer has been asked for and not yet started, if any. */
  readonly pending = this._pending.asReadonly();

  request(query: string): void {
    this._pending.set(query.trim() || null);
  }

  /**
   * True, once, if an answer was asked for this query, and the request is
   * then spent. A request for another query is left alone: the panel can see
   * the request a moment before the page has moved on to its query.
   */
  take(query: string): boolean {
    const pending = this._pending();
    if (pending === null || pending !== query.trim()) return false;
    this._pending.set(null);
    return true;
  }

  /** Drops a request: the reader searched in the ordinary way instead. */
  clear(): void {
    this._pending.set(null);
  }
}

/**
 * Whether the panel for `query` starts an answer now, spending the request if
 * it is for this query.
 *
 * Not where answers are not offered, and not when one for this query is
 * already on its way (`askingFor`), where asking again would only restart it.
 */
export function startsAnswer(
  request: AskAiRequest,
  { available, query, askingFor }: { available: boolean; query: string; askingFor: string | null }
): boolean {
  if (!available || !request.take(query)) return false;
  return askingFor !== query.trim();
}
