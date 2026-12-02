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
 * is taken once, by the search page for the query it was made for, during the
 * sparkle's own navigation, and a reload starts from nothing: the page shows
 * its ordinary invitation, one click away.
 *
 * Asked for this way, the answer is shown even when the search finds nothing:
 * the reader asked the AI, and a paid answer that the page then hid would be
 * the worst of both. A plain search that finds nothing is unchanged.
 */
import {
  afterNextRender,
  computed,
  EnvironmentInjector,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { Subject } from 'rxjs';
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
 * A request for an answer, from the sparkle to the search page.
 *
 * Root-scoped because the two never share an injector: the sparkle may be on
 * the home page.
 *
 * Single use, and only for the sparkle's own navigation. A request that
 * outlived it was found waiting on a page that had no panel to take it, and
 * Back then Forward to that query started a paid answer nobody had asked for
 * just then. So it is either taken by the search page while that navigation
 * activates it, or dropped once the navigation has finished and the page it
 * led to has rendered -- whichever way the navigation ended. Asking about the
 * query already on show navigates nowhere, so that goes to the page at once
 * (`askHere`) and is never pending at all.
 */
@Injectable({ providedIn: 'root' })
export class AskAiRequest {
  private readonly injector = inject(EnvironmentInjector);
  private readonly _pending = signal<{ query: string } | null>(null);
  private readonly here = new Subject<string>();

  /** The query an answer has been asked for and not yet taken, if any. */
  readonly pending = computed(() => this._pending()?.query ?? null);
  /** Asks the search page already showing this query, now. */
  readonly askedHere = this.here.asObservable();

  /**
   * Asks for an answer about `query` on the page `navigate` leads to, and
   * navigates. Dropped after that page has rendered, if it did not take it.
   *
   * Set before navigating, because the page takes it while the navigation
   * activates it, and that can happen before `navigate` returns.
   */
  request(query: string, navigate: () => Promise<boolean>): void {
    const asked = query.trim();
    if (!asked) return;
    const request = { query: asked };
    this._pending.set(request);
    const navigation = navigate();
    const drop = () =>
      afterNextRender(
        () => {
          // Only this request: a newer one belongs to a newer navigation.
          if (this._pending() === request) this._pending.set(null);
        },
        { injector: this.injector }
      );
    navigation.then(drop, drop);
  }

  /** Asks the search page showing `query` to answer it, with no navigation. */
  askHere(query: string): void {
    this._pending.set(null);
    const asked = query.trim();
    if (asked) this.here.next(asked);
  }

  /**
   * True, once, if an answer was asked for this query, and the request is
   * then spent. A request for another query is left alone.
   */
  take(query: string): boolean {
    if (this._pending()?.query !== query.trim()) return false;
    this._pending.set(null);
    return true;
  }

  /** Drops a request: the reader searched in the ordinary way instead. */
  clear(): void {
    this._pending.set(null);
  }
}

/**
 * A request handed from the search page to its panel. An object, so asking
 * twice about the same query is two requests, not one value set twice.
 */
export interface AskNow {
  readonly query: string;
}

/**
 * Whether the panel for `query` starts an answer for the request it was
 * handed.
 *
 * Not where answers are not offered, not for a request about another query,
 * and not when an answer for this query is already on its way (`askingFor`):
 * a second click mid-answer would only restart it, and pay twice.
 */
export function startsAnswer({
  available,
  query,
  requested,
  askingFor,
}: {
  available: boolean;
  query: string;
  requested: AskNow | null;
  askingFor: string | null;
}): boolean {
  const asked = query.trim();
  return available && requested !== null && requested.query === asked && askingFor !== asked;
}
