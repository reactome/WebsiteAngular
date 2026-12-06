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
  /** Fewer than two fingers are left. */
  pinchEnd(): void;
  /** One finger has moved past `DRAG_SLOP_PX` from `from`, where it went down. */
  dragStart?(from: ClientPoint): void;
  /** The dragging finger is now at `at`. */
  drag?(at: ClientPoint): void;
  /** The dragging finger is lifted. */
  dragEnd?(): void;
}

/**
 * How far a finger moves before it drags rather than taps, in px: a tap that
 * wobbles is still a tap, and selects.
 */
export const DRAG_SLOP_PX = 10;

/** What the fingers are doing. */
type Gesture =
  /** None down. */
  | { readonly kind: 'idle' }
  /** One down at `from`, not yet moved past the slop. */
  | { readonly kind: 'press'; readonly from: ClientPoint }
  /** One down and dragging. */
  | { readonly kind: 'drag' }
  /** Two down, `apart` px apart when the pinch started. */
  | { readonly kind: 'pinch'; readonly apart: number }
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
 * In the capture phase, so a pinch's touches are taken before a library
 * listening inside `element` (svg-pan-zoom on the illustration's svg) sees
 * them: it would pan by the first finger instead. From the second finger down
 * until the last is lifted, the touches are the pinch's alone, and the browser
 * does not zoom the page with them. The last finger's `touchend` goes on, so
 * such a library ends the pan the first finger began.
 *
 * A single finger's touches go on as they were: no default is prevented, so a
 * tap still clicks; the element's `touch-action` keeps a drag from scrolling.
 */
export function listenForTouchGestures(
  element: HTMLElement,
  handlers: TouchGestureHandlers
): () => void {
  let gesture: Gesture = { kind: 'idle' };

  /** The event is the pinch's: no one else gets it, nor the browser. */
  const take = (event: TouchEvent) => {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  };

  const startPinch = (event: TouchEvent, a: Touch, b: Touch) => {
    if (gesture.kind === 'drag') handlers.dragEnd?.();
    gesture = { kind: 'pinch', apart: Math.max(distance(a, b), 1) };
    handlers.pinchStart(between(a, b));
    take(event);
  };

  const start = (event: TouchEvent) => {
    const [a, b] = [event.touches[0], event.touches[1]];
    if (gesture.kind === 'pinch' || gesture.kind === 'after-pinch') {
      take(event);
    } else if (a && b) {
      startPinch(event, a, b);
    } else if (a && gesture.kind === 'idle') {
      gesture = { kind: 'press', from: pointOf(a) };
    }
  };

  const move = (event: TouchEvent) => {
    const [a, b] = [event.touches[0], event.touches[1]];
    if (gesture.kind === 'pinch') {
      if (a && b) handlers.pinch(distance(a, b) / gesture.apart, between(a, b));
      take(event);
    } else if (gesture.kind === 'after-pinch') {
      take(event);
    } else if (a && b) {
      // A second finger the start missed (it went down outside the element).
      startPinch(event, a, b);
    } else if (a && gesture.kind === 'press' && handlers.drag) {
      const at = pointOf(a);
      if (Math.hypot(at.x - gesture.from.x, at.y - gesture.from.y) > DRAG_SLOP_PX) {
        handlers.dragStart?.(gesture.from);
        handlers.drag(at);
        gesture = { kind: 'drag' };
      }
    } else if (a && gesture.kind === 'drag') {
      handlers.drag?.(pointOf(a));
    }
  };

  const end = (event: TouchEvent) => {
    const left = event.touches.length;
    if (gesture.kind === 'pinch' || gesture.kind === 'after-pinch') {
      if (gesture.kind === 'pinch' && left < 2) handlers.pinchEnd();
      if (left === 0) {
        gesture = { kind: 'idle' };
        // Not taken: whatever began with the first finger ends with the last.
        return;
      }
      if (left < 2) gesture = { kind: 'after-pinch' };
      take(event);
    } else if (left === 0) {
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
