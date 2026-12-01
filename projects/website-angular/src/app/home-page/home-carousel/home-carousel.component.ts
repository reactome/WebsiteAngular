import { NgOptimizedImage } from '@angular/common';
import { Component, computed, effect, input, OnDestroy, signal } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { Rotation } from './rotation';
import type { Slide } from './slides';

/** How far a finger travels sideways before it counts as a swipe, in pixels. */
const SWIPE = 40;

/**
 * The hero's pathway illustrations, one at a time: the release's featured
 * pathway, then the top-level pathways' illustrations. A carousel as the APG
 * describes one (region, slides, a pause button, arrows, dots); the logic is
 * Rotation's. Null slides: the news is still on its way, and the panel holds
 * the picture's place.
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
    '(keydown.arrowleft)': 'rotation.back()',
    '(keydown.arrowright)': 'rotation.forward()',
  },
})
export class HomeCarouselComponent implements OnDestroy {
  readonly slides = input<Slide[] | null>(null);

  /** Pictures that failed to load: their slides are left out. */
  private readonly failed = signal<ReadonlySet<string>>(new Set());
  readonly shown = computed(() => (this.slides() ?? []).filter((s) => !this.failed().has(s.stId)));

  readonly rotation = new Rotation(
    (i) => this.labelOf(i),
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  /** Slides whose pictures have been asked for: the one on show and the next, as they come. */
  private readonly wanted = signal<ReadonlySet<string>>(new Set());

  private swipeFrom: { x: number; y: number } | null = null;

  constructor() {
    effect(() => this.rotation.setCount(this.shown().length));
    effect(() => {
      const slides = this.shown();
      const ids = [this.rotation.index(), this.rotation.next()].flatMap(
        (i) => slides[i]?.stId ?? []
      );
      const wanted = this.wanted();
      if (ids.some((id) => !wanted.has(id))) this.wanted.set(new Set([...wanted, ...ids]));
    });
  }

  ngOnDestroy() {
    this.rotation.destroy();
  }

  /** The one on show, the next, and any shown before, which stay loaded. */
  loads(slide: Slide, index: number) {
    return (
      index === this.rotation.index() ||
      index === this.rotation.next() ||
      this.wanted().has(slide.stId)
    );
  }

  labelOf(index: number) {
    const slide = this.shown()[index];
    return `${index + 1} of ${this.shown().length}: ${slide?.name ?? ''}`;
  }

  failedToLoad(slide: Slide) {
    // The featured pathway's slide stays: it is what the release announced.
    if (slide.release) return;
    this.failed.set(new Set([...this.failed(), slide.stId]));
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
    if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(event.clientY - from.y)) return;
    if (dx < 0) this.rotation.forward();
    else this.rotation.back();
  }
}
