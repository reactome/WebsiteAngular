import { effect, signal, type Injector, type Signal } from '@angular/core';

/**
 * "Long enough to wonder" (specs/038-site-quality, Assumptions): after this
 * long a page still waiting says so, rather than showing only a spinner.
 */
export const STILL_WAITING_AFTER = 10_000;

/**
 * True once `pending` has stayed true for `after` milliseconds, and false
 * again the moment it is not: the cue for the `still-waiting` message
 * (contracts/messages.md, "Still waiting"). The answer, or a failure, replaces
 * the message by ending the wait.
 *
 * One timer for every page that waits (the detail page, the Pathway Browser,
 * search), each passing what it already knows of its own load. Called in an
 * injection context, or given an injector; the timer goes with the caller.
 */
export function stillWaiting(
  pending: () => boolean,
  options: { after?: number; injector?: Injector } = {}
): Signal<boolean> {
  const after = options.after ?? STILL_WAITING_AFTER;
  const waited = signal(false);
  effect(
    (onCleanup) => {
      waited.set(false);
      if (!pending()) return;
      const timer = setTimeout(() => waited.set(true), after);
      onCleanup(() => clearTimeout(timer));
    },
    options.injector ? { injector: options.injector } : {}
  );
  return waited.asReadonly();
}
