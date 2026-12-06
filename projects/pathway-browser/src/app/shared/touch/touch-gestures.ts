/** A place on the screen, in client (viewport) px. */
export interface ClientPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * What a view does with a finger's gestures (spec 034, FR-021). The pinch's are
 * required; a view whose own library already moves it on a one-finger drag (the
 * illustration's svg-pan-zoom) leaves the drag's out, and the touches it does
 * not take reach that library as before.
 */
export interface TouchGestureHandlers {
  /** Two fingers are down: a pinch starts, about the point between them. */
  pinchStart(centre: ClientPoint): void;
  /**
   * The fingers moved: `scale` is their distance over their distance when the
   * pinch started, and `centre` the point between them now.
   */
  pinch(scale: number, centre: ClientPoint): void;
  /** One of the pinch's two fingers is lifted. */
  pinchEnd(): void;
  /** One finger has moved past `DRAG_SLOP_PX` from `from`, where it went down. */
  dragStart?(from: ClientPoint): void;
  /** The dragging finger is now at `at`. */
  drag?(at: ClientPoint): void;
  /** The dragging finger is lifted, or a second finger made the drag a pinch. */
  dragEnd?(): void;
}

/**
 * How far a finger moves before it drags rather than taps, in px: a tap that
 * wobbles is still a tap, and selects. Chrome's own tap slop on a touch screen
 * is about 15 px, so a finger that drags here no longer clicks as well.
 */
export const DRAG_SLOP_PX = 15;

/** What the fingers in the element are doing. */
type Gesture =
  /** None down. */
  | { readonly kind: 'idle' }
  /** One down at `from`, not yet moved past the slop. */
  | { readonly kind: 'press'; readonly id: number; readonly from: ClientPoint }
  /** One down and dragging, last at `at`. */
  | { readonly kind: 'drag'; readonly id: number; at: ClientPoint }
  /** Two down, `apart` px apart when the pinch started. */
  | { readonly kind: 'pinch'; readonly ids: readonly [number, number]; readonly apart: number }
  /** A pinch has ended with a finger still down: its touches are the pinch's. */
  | { readonly kind: 'after-pinch' };

function pointOf(touch: Touch): ClientPoint {
  return { x: touch.clientX, y: touch.clientY };
}

function between(a: Touch, b: Touch): ClientPoint {
  return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
}

function distance(a: Touch, b: Touch): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

/**
 * Listens for a pinch, and for a one-finger drag if `handlers` takes one, on
 * `element`, and returns what stops listening.
 *
 * Only the fingers that went down in `element` count: a thumb resting on the
 * page outside it neither makes a tap a pinch nor moves the view.
 *
 * In the capture phase, so a pinch's touches are taken before a library
 * listening inside `element` (svg-pan-zoom on the illustration's svg) sees
 * them: it would pan by the first finger instead. From the second finger down
 * until the last is lifted, the touches are the pinch's alone, and the browser
 * does not zoom the page with them; a finger put down again while one is left
 * starts a new pinch. The last finger's `touchend` goes on, so such a library
 * ends the pan the first finger began.
 *
 * A single finger's touches go on as they were: no default is prevented, so a
 * tap still clicks; the element's `touch-action` keeps a drag from scrolling.
 */
export function listenForTouchGestures(
  element: HTMLElement,
  handlers: TouchGestureHandlers
): () => void {
  let gesture: Gesture = { kind: 'idle' };

  /** The fingers down now that went down in `element`. */
  const fingersIn = (event: TouchEvent): Touch[] =>
    Array.from(event.touches).filter(
      (touch) => touch.target instanceof Node && element.contains(touch.target)
    );

  /** The finger `id` among `fingers`. */
  const finger = (fingers: readonly Touch[], id: number) =>
    fingers.find((touch) => touch.identifier === id);

  /** The event is the pinch's: no one else gets it, nor the browser. */
  const take = (event: TouchEvent) => {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  };

  const startPinch = (event: TouchEvent, a: Touch, b: Touch) => {
    if (gesture.kind === 'drag') {
      // Stopped where it is, so a library that flings on a fast last step
      // (FoamTree) does not fling under the pinch.
      handlers.drag?.(gesture.at);
      handlers.dragEnd?.();
    }
    gesture = {
      kind: 'pinch',
      ids: [a.identifier, b.identifier],
      apart: Math.max(distance(a, b), 1),
    };
    handlers.pinchStart(between(a, b));
    take(event);
  };

  /**
   * Forgets fingers lifted where this element did not hear it (their node was
   * removed, say): a gesture whose fingers are all gone is over.
   */
  const heal = (fingers: readonly Touch[]) => {
    if (gesture.kind === 'press' || gesture.kind === 'drag') {
      if (finger(fingers, gesture.id)) return;
      if (gesture.kind === 'drag') handlers.dragEnd?.();
    } else if (gesture.kind === 'pinch') {
      if (finger(fingers, gesture.ids[0]) || finger(fingers, gesture.ids[1])) return;
      handlers.pinchEnd();
    } else if (gesture.kind === 'after-pinch') {
      if (fingers.length > 0) return;
    }
    gesture = { kind: 'idle' };
  };

  const start = (event: TouchEvent) => {
    const fingers = fingersIn(event);
    // This touch's own start: before it, only the fingers already down.
    const before = fingers.filter(
      (touch) => !Array.from(event.changedTouches).some((t) => t.identifier === touch.identifier)
    );
    heal(before);
    const [a, b] = fingers;
    if (gesture.kind === 'pinch') {
      take(event);
    } else if (a && b) {
      startPinch(event, a, b);
    } else if (gesture.kind === 'after-pinch') {
      take(event);
    } else if (a && gesture.kind === 'idle') {
      gesture = { kind: 'press', id: a.identifier, from: pointOf(a) };
    }
  };

  const move = (event: TouchEvent) => {
    const fingers = fingersIn(event);
    if (gesture.kind === 'pinch') {
      const a = finger(fingers, gesture.ids[0]);
      const b = finger(fingers, gesture.ids[1]);
      if (a && b) handlers.pinch(distance(a, b) / gesture.apart, between(a, b));
      take(event);
    } else if (gesture.kind === 'after-pinch') {
      take(event);
    } else if (gesture.kind === 'press' && handlers.drag) {
      const touch = finger(fingers, gesture.id);
      if (!touch) return;
      const at = pointOf(touch);
      if (Math.hypot(at.x - gesture.from.x, at.y - gesture.from.y) > DRAG_SLOP_PX) {
        handlers.dragStart?.(gesture.from);
        handlers.drag(at);
        gesture = { kind: 'drag', id: gesture.id, at };
      }
    } else if (gesture.kind === 'drag') {
      const touch = finger(fingers, gesture.id);
      if (!touch) return;
      gesture.at = pointOf(touch);
      handlers.drag?.(gesture.at);
    }
  };

  const end = (event: TouchEvent) => {
    const fingers = fingersIn(event);
    if (gesture.kind === 'pinch' || gesture.kind === 'after-pinch') {
      if (
        gesture.kind === 'pinch' &&
        !(finger(fingers, gesture.ids[0]) && finger(fingers, gesture.ids[1]))
      ) {
        handlers.pinchEnd();
        const [a, b] = fingers;
        // A third finger was down: the pinch goes on with the two left.
        gesture = { kind: 'after-pinch' };
        if (a && b) {
          startPinch(event, a, b);
          return;
        }
      }
      if (fingers.length === 0) {
        gesture = { kind: 'idle' };
        // Not taken: whatever began with the first finger ends with the last.
        return;
      }
      take(event);
    } else if (
      (gesture.kind === 'press' || gesture.kind === 'drag') &&
      !finger(fingers, gesture.id)
    ) {
      if (gesture.kind === 'drag') handlers.dragEnd?.();
      gesture = { kind: 'idle' };
    }
  };

  const options: AddEventListenerOptions = { capture: true, passive: false };
  element.addEventListener('touchstart', start, options);
  element.addEventListener('touchmove', move, options);
  element.addEventListener('touchend', end, options);
  element.addEventListener('touchcancel', end, options);
  return () => {
    element.removeEventListener('touchstart', start, options);
    element.removeEventListener('touchmove', move, options);
    element.removeEventListener('touchend', end, options);
    element.removeEventListener('touchcancel', end, options);
  };
}
