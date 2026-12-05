import { computed, signal } from '@angular/core';

/** How long a slide shows before the next, while the carousel turns by itself. */
export const SLIDE_MS = 7_000;

/**
 * How long before a turn the next slide's picture is asked for: long enough
 * for a phone to fetch one (about 250 KB at the phone's quality), short
 * enough that a reader who reads the first slide and leaves never fetches it.
 */
export const AHEAD_MS = 2_500;

/**
 * Which slide a carousel shows, and whether it turns by itself: the carousel's
 * logic, apart from its template so a unit test can drive it.
 *
 * It turns by itself (WCAG 2.2.2, and the APG's auto-rotating carousel):
 *  - only while playing: not under `prefers-reduced-motion`, and not once the
 *    visitor has used any control, for the rest of the visit, unless they ask
 *    for it again with Play;
 *  - never while the pointer is over it or focus is inside it, nor while
 *    nobody can see it (scrolled away, or its tab hidden), when each turn
 *    would only fetch a picture nobody looks at;
 *  - and its turns are never announced: only a visitor's own moves are.
 */
export class Rotation {
  /** The slide on show. */
  readonly index = signal(0);
  /** How many slides there are. */
  readonly count = signal(0);
  /** Turning by itself when nothing holds it: the pause/play button's state. */
  readonly playing = signal(true);
  /** The pointer over it, or focus inside it. */
  readonly hovered = signal(false);
  readonly focused = signal(false);
  /** Out of view, or its tab hidden: nobody would see it turn. */
  readonly unseen = signal(false);
  /** What a screen reader is told: set by a visitor's move, never by a turn. */
  readonly announcement = signal('');

  readonly turning = computed(
    () => this.playing() && this.count() > 1 && !this.hovered() && !this.focused() && !this.unseen()
  );
  /** The slide after this one, which loads before it is shown. */
  readonly next = computed(() => (this.count() ? (this.index() + 1) % this.count() : 0));
  /** A turn is due within AHEAD_MS: the next slide's picture should be on its way. */
  readonly turnNear = signal(false);

  private timer: ReturnType<typeof setTimeout> | undefined;
  private ahead: ReturnType<typeof setTimeout> | undefined;

  constructor(
    /** "n of N: name", for the announcement. */
    private readonly label: (index: number) => string,
    reducedMotion = false
  ) {
    if (reducedMotion) this.playing.set(false);
  }

  /** The slides changed: keep the index on one of them. */
  setCount(count: number) {
    this.count.set(count);
    if (this.index() >= count) this.index.set(0);
    this.sync();
  }

  /** The visitor's moves: each stops the turning for the visit, and is announced. */
  forward() {
    this.go(this.index() + 1);
  }

  back() {
    this.go(this.index() - 1);
  }

  go(index: number) {
    const count = this.count();
    if (!count) return;
    this.playing.set(false);
    this.index.set(((index % count) + count) % count);
    this.announcement.set(this.label(this.index()));
    this.sync();
  }

  /** The pause/play button. Play turns at once, though the pointer or focus is still on the button. */
  toggle() {
    if (this.playing()) {
      this.playing.set(false);
    } else {
      this.playing.set(true);
      this.hovered.set(false);
      this.focused.set(false);
    }
    this.sync();
  }

  hover(on: boolean) {
    this.hovered.set(on);
    this.sync();
  }

  focus(on: boolean) {
    this.focused.set(on);
    this.sync();
  }

  see(visible: boolean) {
    this.unseen.set(!visible);
    this.sync();
  }

  /** Stops the timer for good: the carousel is gone. */
  destroy() {
    this.clear();
    this.playing.set(false);
  }

  /** A turn, a full interval after the last move or the last hold ended. */
  private sync() {
    this.clear();
    if (!this.turning()) return;
    this.ahead = setTimeout(() => {
      this.ahead = undefined;
      this.turnNear.set(true);
    }, SLIDE_MS - AHEAD_MS);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.index.set(this.next());
      this.sync();
    }, SLIDE_MS);
  }

  private clear() {
    clearTimeout(this.timer);
    clearTimeout(this.ahead);
    this.timer = undefined;
    this.ahead = undefined;
    this.turnNear.set(false);
  }
}
