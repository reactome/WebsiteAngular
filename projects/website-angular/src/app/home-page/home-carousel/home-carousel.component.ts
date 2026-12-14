import { DOCUMENT, NgOptimizedImage } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { Rotation } from './rotation';
import { PHONE, type Slide } from './slides';

/** How far a finger travels sideways before it counts as a swipe, in pixels. */
const SWIPE = 40;

/**
 * The hero's pathway illustrations, one at a time: the release's featured
 * pathway, then the top-level pathways' illustrations. A carousel as the APG
 * describes one (region, slides, a pause button first, arrows, dots); the
 * logic is Rotation's. Null slides: the news is still on its way, and the
 * panel holds the picture's place.
 */
@Component({
  selector: 'app-home-carousel',
  standalone: true,
  imports: [NgOptimizedImage, MatIcon],
  templateUrl: './home-carousel.component.html',
  styleUrl: './home-carousel.component.scss',
  host: {
    role: 'region',
    'aria-roledescription': 'carousel',
    'aria-label': 'Pathway illustrations',
    '(mouseenter)': 'rotation.hover(true)',
    '(mouseleave)': 'rotation.hover(false)',
    '(focusin)': 'rotation.focus(true)',
    '(focusout)': 'focusOut($event)',
    '(pointerdown)': 'engaged.set(true)',
    '(keydown.arrowleft)': 'back()',
    '(keydown.arrowright)': 'forward()',
  },
})
export class HomeCarouselComponent {
  readonly slides = input<Slide[] | null>(null);

  /** Pictures that failed to load: their slides are left out, the featured one's too. */
  private readonly failed = signal<ReadonlySet<string>>(new Set());
  readonly shown = computed(() => (this.slides() ?? []).filter((s) => !this.failed().has(s.stId)));
  /**
   * The slide whose picture is asked for first: the first given, which is the
   * featured pathway's. Fixed while slides drop out, so no picture's priority
   * changes after it is drawn.
   */
  readonly first = computed(() => this.slides()?.[0]?.stId);

  readonly rotation = new Rotation(
    (i) => this.labelOf(i),
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  /** The media query under which a featured pathway's smaller picture is asked for. */
  readonly phone = PHONE;

  /**
   * Slides whose pictures have been asked for: the one on show, and the next.
   * On a wider screen the next comes with it, as it always has; on a phone,
   * only once it may soon be shown, so the page loads one picture.
   */
  private readonly wanted = signal<ReadonlySet<string>>(new Set());
  /** A finger on it, which may swipe or tap to the next slide. */
  readonly engaged = signal(false);
  /** A phone's width, kept up to date as the window changes. */
  private readonly onPhone = signal(false);

  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);

  private swipeFrom: { x: number; y: number } | null = null;

  constructor() {
    effect(() => {
      const count = this.shown().length;
      untracked(() => this.rotation.setCount(count));
    });
    effect(() => {
      const slides = this.shown();
      const r = this.rotation;
      // The next, before it is shown: on a wider screen at once; on a phone
      // when a turn is near, or the reader is at the controls (the pointer
      // over them, focus in them, a finger on them).
      const ahead = !this.onPhone() || r.turnNear() || r.hovered() || r.focused() || this.engaged();
      const ids = [r.index(), ...(ahead ? [r.next()] : [])].flatMap((i) => slides[i]?.stId ?? []);
      const wanted = this.wanted();
      if (ids.some((id) => !wanted.has(id))) this.wanted.set(new Set([...wanted, ...ids]));
    });
    this.turnOnlyWhenSeen();
    this.followWidth();
    inject(DestroyRef).onDestroy(() => this.rotation.destroy());
  }

  /** Whether the screen is a phone's, now and as the window changes. */
  private followWidth() {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia(PHONE);
    const update = () => this.onPhone.set(query.matches);
    update();
    query.addEventListener('change', update);
    inject(DestroyRef).onDestroy(() => query.removeEventListener('change', update));
  }

  /** Held while the tab is hidden or the carousel is scrolled out of view. */
  private turnOnlyWhenSeen() {
    const document = this.document;
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let inView = true;
    const update = () => this.rotation.see(inView && !document.hidden);
    document.addEventListener('visibilitychange', update);
    let observer: IntersectionObserver | undefined;
    afterNextRender(() => {
      if (typeof IntersectionObserver !== 'function') return;
      observer = new IntersectionObserver((entries) => {
        inView = entries.some((e) => e.isIntersecting);
        update();
      });
      observer.observe(host);
    });
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', update);
      observer?.disconnect();
    });
  }

  /** The one on show, and any asked for before, which stay loaded. */
  loads(slide: Slide, index: number) {
    return index === this.rotation.index() || this.wanted().has(slide.stId);
  }

  labelOf(index: number) {
    const slide = this.shown()[index];
    return `${index + 1} of ${this.shown().length}: ${slide?.name ?? ''}`;
  }

  forward() {
    this.keepingFocus(() => this.rotation.forward());
  }

  back() {
    this.keepingFocus(() => this.rotation.back());
  }

  go(index: number) {
    this.keepingFocus(() => this.rotation.go(index));
  }

  failedToLoad(slide: Slide) {
    this.keepingFocus(() => this.failed.set(new Set([...this.failed(), slide.stId])));
  }

  /**
   * A change of slide, with focus kept on the pictures: the slide it leaves
   * turns inert (or is gone), which would drop focus to the page, so focus
   * moves to the new slide's picture.
   */
  private keepingFocus(change: () => void) {
    const stage = this.stage().nativeElement;
    const inside = stage.contains(this.document.activeElement);
    change();
    if (!inside) return;
    afterNextRender(
      () =>
        stage.querySelector<HTMLElement>('.home-carousel-slide--current a')?.focus({
          preventScroll: true,
        }),
      { injector: this.injector }
    );
  }

  /** Focus left the carousel, not moved inside it. */
  focusOut(event: FocusEvent) {
    const host = event.currentTarget as HTMLElement | null;
    if (!host?.contains(event.relatedTarget as Node | null)) this.rotation.focus(false);
  }

  swipeStart(event: PointerEvent) {
    this.swipeFrom = event.pointerType === 'mouse' ? null : { x: event.clientX, y: event.clientY };
  }

  swipeCancel() {
    this.swipeFrom = null;
  }

  swipeEnd(event: PointerEvent) {
    const from = this.swipeFrom;
    this.swipeFrom = null;
    if (!from) return;
    const dx = event.clientX - from.x;
    // Mostly up or down is a scroll of the page, not a swipe.
    if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(event.clientY - from.y)) return;
    if (dx < 0) this.forward();
    else this.back();
  }
}
