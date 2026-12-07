import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AHEAD_MS, Rotation, SLIDE_MS } from './rotation';

const label = (i: number) => `${i + 1} of 3`;

function rotation(reducedMotion = false) {
  const r = new Rotation(label, reducedMotion);
  r.setCount(3);
  return r;
}

describe('the homepage carousel', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('turns by itself every interval, round from the last slide to the first', () => {
    const r = rotation();
    vi.advanceTimersByTime(SLIDE_MS - 1);
    expect(r.index()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(r.index()).toBe(1);
    vi.advanceTimersByTime(SLIDE_MS * 2);
    expect(r.index()).toBe(0);
  });

  it('wraps forward and back', () => {
    const r = rotation();
    r.back();
    expect(r.index()).toBe(2);
    r.forward();
    expect(r.index()).toBe(0);
    r.go(5);
    expect(r.index()).toBe(2);
    expect(r.next()).toBe(0);
  });

  it('stops turning, for good, once the visitor moves it', () => {
    const r = rotation();
    r.forward();
    expect(r.playing()).toBe(false);
    vi.advanceTimersByTime(SLIDE_MS * 5);
    expect(r.index()).toBe(1);
  });

  it("announces the visitor's moves and never its own turns", () => {
    const r = rotation();
    vi.advanceTimersByTime(SLIDE_MS);
    expect(r.index()).toBe(1);
    expect(r.announcement()).toBe('');
    r.forward();
    expect(r.announcement()).toBe('3 of 3');
  });

  it('holds while the pointer is over it or focus is in it, and goes on after', () => {
    const r = rotation();
    // Two intervals: three would come round to the first of three slides again.
    r.hover(true);
    vi.advanceTimersByTime(SLIDE_MS * 2);
    expect(r.index()).toBe(0);
    r.hover(false);
    r.focus(true);
    vi.advanceTimersByTime(SLIDE_MS * 2);
    expect(r.index()).toBe(0);
    r.focus(false);
    vi.advanceTimersByTime(SLIDE_MS);
    expect(r.index()).toBe(1);
  });

  it('holds while nobody can see it: out of view, or the tab hidden', () => {
    const r = rotation();
    r.see(false);
    vi.advanceTimersByTime(SLIDE_MS * 2);
    expect(r.index()).toBe(0);
    r.see(true);
    vi.advanceTimersByTime(SLIDE_MS);
    expect(r.index()).toBe(1);
  });

  it('pauses and plays from its button; Play turns though the pointer is on the button', () => {
    const r = rotation();
    r.toggle();
    expect(r.playing()).toBe(false);
    vi.advanceTimersByTime(SLIDE_MS * 2);
    expect(r.index()).toBe(0);
    r.hover(true);
    r.toggle();
    expect(r.turning()).toBe(true);
    vi.advanceTimersByTime(SLIDE_MS);
    expect(r.index()).toBe(1);
  });

  it('never turns by itself under reduced motion; the controls still move it', () => {
    const r = rotation(true);
    expect(r.playing()).toBe(false);
    vi.advanceTimersByTime(SLIDE_MS * 5);
    expect(r.index()).toBe(0);
    r.forward();
    expect(r.index()).toBe(1);
  });

  it('does not turn with one slide, and keeps its index on a slide when slides go', () => {
    const r = new Rotation(label);
    r.setCount(1);
    expect(r.turning()).toBe(false);
    r.setCount(3);
    r.go(2);
    r.setCount(2);
    expect(r.index()).toBe(0);
  });

  it('says a turn is near AHEAD_MS before each one, and not while held', () => {
    const r = rotation();
    vi.advanceTimersByTime(SLIDE_MS - AHEAD_MS - 1);
    expect(r.turnNear()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(r.turnNear()).toBe(true);
    expect(r.index()).toBe(0);
    vi.advanceTimersByTime(AHEAD_MS);
    expect(r.index()).toBe(1);
    expect(r.turnNear()).toBe(false);
    vi.advanceTimersByTime(SLIDE_MS - AHEAD_MS);
    expect(r.turnNear()).toBe(true);
    // Held, no turn is near; nor after a move, which stops the turning.
    r.hover(true);
    expect(r.turnNear()).toBe(false);
    vi.advanceTimersByTime(SLIDE_MS * 2);
    expect(r.turnNear()).toBe(false);
    r.hover(false);
    r.forward();
    vi.advanceTimersByTime(SLIDE_MS * 2);
    expect(r.turnNear()).toBe(false);
  });

  it('stops for good when destroyed', () => {
    const r = rotation();
    r.destroy();
    vi.advanceTimersByTime(SLIDE_MS * 2);
    expect(r.index()).toBe(0);
  });
});
