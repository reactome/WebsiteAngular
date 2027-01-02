// @vitest-environment node
//
// A caller's end (spec 040 T040, shared by content-node's uploads and the
// analysis service's fetches by address): aborted when the connection closes
// before the answer is written, or closed already when asked.
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { callerGone } from './caller-gone.ts';

/** A response as callerGone reads it: its close, and whether it finished or closed. */
function response(state: { writableFinished?: boolean; closed?: boolean } = {}) {
  return Object.assign(new EventEmitter(), state);
}

describe('callerGone', () => {
  it('aborts when the connection closes before the answer is written', () => {
    const res = response();
    const gone = callerGone({ res });
    expect(gone.aborted).toBe(false);
    res.emit('close');
    expect(gone.aborted).toBe(true);
  });

  it('does not abort when the answer was written before the close', () => {
    const res = response({ writableFinished: true });
    const gone = callerGone({ res });
    res.emit('close');
    expect(gone.aborted).toBe(false);
  });

  it('aborts at once for a connection closed already, whose close will not come again', () => {
    expect(callerGone({ res: response({ closed: true }) }).aborted).toBe(true);
    expect(callerGone({ res: response(), socket: { destroyed: true } }).aborted).toBe(true);
    expect(callerGone({ res: response(), socket: { destroyed: false } }).aborted).toBe(false);
  });
});
