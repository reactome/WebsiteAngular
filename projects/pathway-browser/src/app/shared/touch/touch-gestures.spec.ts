import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DRAG_SLOP_PX, TouchGestureHandlers, listenForTouchGestures } from './touch-gestures';

/** A finger: its id, where it is, and where it went down (inside the view unless said). */
interface Finger {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly outside?: boolean;
}

describe('listenForTouchGestures', () => {
  let view: HTMLElement;
  /** Inside the view: a library listening there, as svg-pan-zoom on the svg. */
  let inside: HTMLElement;
  /** Elsewhere on the page. */
  let elsewhere: HTMLElement;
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
      dragStart: (from: { x: number; y: number }) => told.push(`dragStart ${from.x},${from.y}`),
      drag: (at: { x: number; y: number }) => told.push(`drag ${at.x},${at.y}`),
      dragEnd: () => told.push('dragEnd'),
    }),
  });

  const touchOf = ({ id, x, y, outside }: Finger) => ({
    identifier: id,
    clientX: x,
    clientY: y,
    target: outside ? elsewhere : inside,
  });

  /**
   * A touch event as a browser sends it: the fingers down now, the ones that
   * changed (by id), sent to the element where the first changed one went
   * down. Says whether it was prevented.
   */
  const send = (type: string, fingers: readonly Finger[], changed: readonly Finger[]) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: fingers.map(touchOf) });
    Object.defineProperty(event, 'changedTouches', { value: changed.map(touchOf) });
    (changed[0]?.outside ? elsewhere : inside).dispatchEvent(event);
    return event.defaultPrevented;
  };

  beforeEach(() => {
    view = document.createElement('div');
    inside = document.createElement('div');
    elsewhere = document.createElement('div');
    view.append(inside);
    document.body.append(view, elsewhere);
    reached = [];
    told = [];
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      inside.addEventListener(type, () => reached.push(type));
    }
  });

  afterEach(() => {
    stop();
    view.remove();
    elsewhere.remove();
  });

  const at = (id: number, x: number, y: number, outside = false): Finger => ({
    id,
    x,
    y,
    outside,
  });

  it('takes a pinch from its second finger until its last is lifted', () => {
    stop = listenForTouchGestures(view, handlers(false));
    const a = at(0, 100, 100);
    expect(send('touchstart', [a], [a])).toBe(false);
    const b = at(1, 140, 100);
    expect(send('touchstart', [a, b], [b])).toBe(true);
    const [a2, b2] = [at(0, 80, 100), at(1, 160, 100)];
    expect(send('touchmove', [a2, b2], [a2, b2])).toBe(true);
    const [a3, b3] = [at(0, 90, 110), at(1, 170, 110)];
    expect(send('touchmove', [a3, b3], [a3, b3])).toBe(true);
    // One finger up: the pinch is over, but the other finger's touches are its.
    expect(send('touchend', [a3], [b3])).toBe(true);
    const a4 = at(0, 60, 110);
    expect(send('touchmove', [a4], [a4])).toBe(true);
    // The last up goes on, so the library ends what the first finger began.
    expect(send('touchend', [], [a4])).toBe(false);

    expect(told).toEqual(['pinchStart 120,100', 'pinch 2 120,100', 'pinch 2 130,110', 'pinchEnd']);
    expect(reached).toEqual(['touchstart', 'touchend']);
  });

  it('leaves a tap alone, so it still clicks', () => {
    stop = listenForTouchGestures(view, handlers(true));
    const a = at(0, 10, 10);
    expect(send('touchstart', [a], [a])).toBe(false);
    const wobble = at(0, 10 + DRAG_SLOP_PX, 10);
    expect(send('touchmove', [wobble], [wobble])).toBe(false);
    expect(send('touchend', [], [wobble])).toBe(false);

    expect(told).toEqual([]);
    expect(reached).toEqual(['touchstart', 'touchmove', 'touchend']);
  });

  it('drags one finger once it moves past the slop, from where it went down', () => {
    stop = listenForTouchGestures(view, handlers(true));
    const steps = [at(0, 10, 10), at(0, 15, 10), at(0, 30, 25), at(0, 40, 35)];
    send('touchstart', [steps[0]], [steps[0]]);
    for (const step of steps.slice(1)) send('touchmove', [step], [step]);
    send('touchend', [], [at(0, 40, 35)]);

    expect(told).toEqual(['dragStart 10,10', 'drag 30,25', 'drag 40,35', 'dragEnd']);
  });

  it('leaves a drag to the library inside when it is not asked to drag', () => {
    stop = listenForTouchGestures(view, handlers(false));
    send('touchstart', [at(0, 10, 10)], [at(0, 10, 10)]);
    send('touchmove', [at(0, 60, 60)], [at(0, 60, 60)]);
    send('touchend', [], [at(0, 60, 60)]);

    expect(told).toEqual([]);
    expect(reached).toEqual(['touchstart', 'touchmove', 'touchend']);
  });

  it('stops a drag where it is when a second finger makes it a pinch', () => {
    stop = listenForTouchGestures(view, handlers(true));
    send('touchstart', [at(0, 10, 10)], [at(0, 10, 10)]);
    send('touchmove', [at(0, 40, 10)], [at(0, 40, 10)]);
    send('touchstart', [at(0, 40, 10), at(1, 80, 10)], [at(1, 80, 10)]);
    send('touchmove', [at(0, 20, 10), at(1, 100, 10)], [at(0, 20, 10), at(1, 100, 10)]);
    send('touchend', [], [at(0, 20, 10), at(1, 100, 10)]);

    expect(told).toEqual([
      'dragStart 10,10',
      'drag 40,10',
      // Again at the same place: the last step nothing, so nothing flings.
      'drag 40,10',
      'dragEnd',
      'pinchStart 60,10',
      'pinch 2 60,10',
      'pinchEnd',
    ]);
  });

  it('counts only the fingers that went down in the view', () => {
    stop = listenForTouchGestures(view, handlers(true));
    // A thumb resting on the page elsewhere, and a tap on the view.
    const thumb = at(9, 500, 500, true);
    send('touchstart', [thumb], [thumb]);
    const tap = at(0, 10, 10);
    expect(send('touchstart', [thumb, tap], [tap])).toBe(false);
    const moved = at(9, 520, 540, true);
    send('touchmove', [moved, tap], [moved]);
    expect(send('touchend', [moved], [tap])).toBe(false);

    expect(told).toEqual([]);
    expect(reached).toEqual(['touchstart', 'touchend']);
  });

  it('pinches again when a lifted finger goes back down', () => {
    stop = listenForTouchGestures(view, handlers(false));
    send('touchstart', [at(0, 100, 100), at(1, 140, 100)], [at(0, 100, 100), at(1, 140, 100)]);
    send('touchend', [at(0, 100, 100)], [at(1, 140, 100)]);
    const back = at(2, 200, 100);
    expect(send('touchstart', [at(0, 100, 100), back], [back])).toBe(true);
    send('touchmove', [at(0, 100, 100), at(2, 300, 100)], [at(2, 300, 100)]);

    expect(told).toEqual([
      'pinchStart 120,100',
      'pinchEnd',
      'pinchStart 150,100',
      'pinch 2 200,100',
    ]);
  });

  it('goes on with the two fingers left when one of three is lifted', () => {
    stop = listenForTouchGestures(view, handlers(false));
    const [a, b, c] = [at(0, 0, 0), at(1, 40, 0), at(2, 40, 40)];
    send('touchstart', [a, b], [a, b]);
    expect(send('touchstart', [a, b, c], [c])).toBe(true);
    expect(send('touchend', [b, c], [a])).toBe(true);
    send('touchmove', [b, at(2, 40, 80)], [at(2, 40, 80)]);

    expect(told).toEqual(['pinchStart 20,0', 'pinchEnd', 'pinchStart 40,20', 'pinch 2 40,40']);
  });

  it('forgets fingers lifted where it could not hear them', () => {
    stop = listenForTouchGestures(view, handlers(false));
    send('touchstart', [at(0, 0, 0), at(1, 40, 0)], [at(0, 0, 0), at(1, 40, 0)]);
    send('touchend', [at(0, 0, 0)], [at(1, 40, 0)]);
    // The other finger's end went to a node that has since been removed.
    const tap = at(5, 10, 10);
    expect(send('touchstart', [tap], [tap])).toBe(false);

    expect(reached).toEqual(['touchstart']);
  });

  it('stops listening when asked', () => {
    stop = listenForTouchGestures(view, handlers(true));
    stop();
    send('touchstart', [at(0, 0, 0), at(1, 40, 0)], [at(0, 0, 0), at(1, 40, 0)]);
    send('touchmove', [at(0, 0, 0), at(1, 80, 0)], [at(1, 80, 0)]);

    expect(told).toEqual([]);
    expect(reached).toEqual(['touchstart', 'touchmove']);
  });
});
