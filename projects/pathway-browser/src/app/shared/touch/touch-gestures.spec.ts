import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ClientPoint,
  DRAG_SLOP_PX,
  TouchGestureHandlers,
  listenForTouchGestures,
} from './touch-gestures';

/** A touch event with the fingers still down at `fingers`, as a browser sends it. */
function touch(type: string, fingers: readonly ClientPoint[]): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', {
    value: fingers.map(({ x, y }) => ({ clientX: x, clientY: y })),
  });
  return event;
}

describe('listenForTouchGestures', () => {
  let view: HTMLElement;
  /** Inside the view: a library listening there, as svg-pan-zoom on the svg. */
  let inside: HTMLElement;
  /** What reached the library inside. */
  let reached: string[];
  /** What the handlers were told. */
  let told: string[];
  let stop: () => void;

  const handlers = (drags: boolean): TouchGestureHandlers => ({
    pinchStart: (c) => told.push(`pinchStart ${c.x},${c.y}`),
    pinch: (scale, c) => told.push(`pinch ${scale} ${c.x},${c.y}`),
    pinchEnd: () => told.push('pinchEnd'),
    ...(drags && {
      dragStart: (from: ClientPoint) => told.push(`dragStart ${from.x},${from.y}`),
      drag: (at: ClientPoint) => told.push(`drag ${at.x},${at.y}`),
      dragEnd: () => told.push('dragEnd'),
    }),
  });

  /** Sends `event` to the library's element, and says whether it was prevented. */
  const send = (event: Event) => {
    inside.dispatchEvent(event);
    return event.defaultPrevented;
  };

  beforeEach(() => {
    view = document.createElement('div');
    inside = document.createElement('div');
    view.append(inside);
    document.body.append(view);
    reached = [];
    told = [];
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      inside.addEventListener(type, () => reached.push(type));
    }
  });

  afterEach(() => {
    stop();
    view.remove();
  });

  it('takes a pinch from its second finger until its last is lifted', () => {
    stop = listenForTouchGestures(view, handlers(false));
    expect(send(touch('touchstart', [{ x: 100, y: 100 }]))).toBe(false);
    expect(
      send(
        touch('touchstart', [
          { x: 100, y: 100 },
          { x: 140, y: 100 },
        ])
      )
    ).toBe(true);
    expect(
      send(
        touch('touchmove', [
          { x: 80, y: 100 },
          { x: 160, y: 100 },
        ])
      )
    ).toBe(true);
    expect(
      send(
        touch('touchmove', [
          { x: 90, y: 110 },
          { x: 170, y: 110 },
        ])
      )
    ).toBe(true);
    // One finger up: the pinch is over, but the other finger's touches are its.
    expect(send(touch('touchend', [{ x: 90, y: 110 }]))).toBe(true);
    expect(send(touch('touchmove', [{ x: 60, y: 110 }]))).toBe(true);
    // The last up goes on, so the library ends what the first finger began.
    expect(send(touch('touchend', []))).toBe(false);

    expect(told).toEqual(['pinchStart 120,100', 'pinch 2 120,100', 'pinch 2 130,110', 'pinchEnd']);
    expect(reached).toEqual(['touchstart', 'touchend']);
  });

  it('leaves a tap alone, so it still clicks', () => {
    stop = listenForTouchGestures(view, handlers(true));
    expect(send(touch('touchstart', [{ x: 10, y: 10 }]))).toBe(false);
    expect(send(touch('touchmove', [{ x: 10 + DRAG_SLOP_PX, y: 10 }]))).toBe(false);
    expect(send(touch('touchend', []))).toBe(false);

    expect(told).toEqual([]);
    expect(reached).toEqual(['touchstart', 'touchmove', 'touchend']);
  });

  it('drags one finger once it moves past the slop, from where it went down', () => {
    stop = listenForTouchGestures(view, handlers(true));
    send(touch('touchstart', [{ x: 10, y: 10 }]));
    send(touch('touchmove', [{ x: 15, y: 10 }]));
    send(touch('touchmove', [{ x: 30, y: 25 }]));
    send(touch('touchmove', [{ x: 40, y: 35 }]));
    send(touch('touchend', []));

    expect(told).toEqual(['dragStart 10,10', 'drag 30,25', 'drag 40,35', 'dragEnd']);
  });

  it('leaves a drag to the library inside when it is not asked to drag', () => {
    stop = listenForTouchGestures(view, handlers(false));
    send(touch('touchstart', [{ x: 10, y: 10 }]));
    send(touch('touchmove', [{ x: 60, y: 60 }]));
    send(touch('touchend', []));

    expect(told).toEqual([]);
    expect(reached).toEqual(['touchstart', 'touchmove', 'touchend']);
  });

  it('ends a drag when a second finger makes it a pinch', () => {
    stop = listenForTouchGestures(view, handlers(true));
    send(touch('touchstart', [{ x: 10, y: 10 }]));
    send(touch('touchmove', [{ x: 40, y: 10 }]));
    send(
      touch('touchstart', [
        { x: 40, y: 10 },
        { x: 80, y: 10 },
      ])
    );
    send(
      touch('touchmove', [
        { x: 20, y: 10 },
        { x: 100, y: 10 },
      ])
    );
    send(touch('touchend', []));

    expect(told).toEqual([
      'dragStart 10,10',
      'drag 40,10',
      'dragEnd',
      'pinchStart 60,10',
      'pinch 2 60,10',
      'pinchEnd',
    ]);
  });

  it('stops listening when asked', () => {
    stop = listenForTouchGestures(view, handlers(true));
    stop();
    send(
      touch('touchstart', [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
      ])
    );
    send(
      touch('touchmove', [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
      ])
    );

    expect(told).toEqual([]);
    expect(reached).toEqual(['touchstart', 'touchmove']);
  });
});
