import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STILL_WAITING_AFTER, stillWaiting } from './still-waiting';

/** A load the test starts and ends, and whether the page would say it is still waiting. */
function waiting(pendingAtFirst: boolean) {
  const pending = signal(pendingAtFirst);
  const injector = TestBed.inject(Injector);
  const still = stillWaiting(pending, { injector });
  TestBed.tick();
  const set = (value: boolean) => {
    pending.set(value);
    TestBed.tick();
  };
  return { still, set };
}

describe('still waiting', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('is the contract’s 10 seconds', () => {
    expect(STILL_WAITING_AFTER).toBe(10_000);
  });

  it('says so only once a load has been pending for 10 seconds', () => {
    const { still } = waiting(true);
    vi.advanceTimersByTime(STILL_WAITING_AFTER - 1);
    expect(still()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(still()).toBe(true);
  });

  it('stops saying so the moment the answer, or a failure, arrives', () => {
    const { still, set } = waiting(true);
    vi.advanceTimersByTime(STILL_WAITING_AFTER);
    expect(still()).toBe(true);
    set(false);
    expect(still()).toBe(false);
  });

  it('never says so for an answer that came in time', () => {
    const { still, set } = waiting(true);
    vi.advanceTimersByTime(STILL_WAITING_AFTER - 1);
    set(false);
    vi.advanceTimersByTime(STILL_WAITING_AFTER * 3);
    expect(still()).toBe(false);
  });

  it('counts a new load, a retry say, from its own start', () => {
    const { still, set } = waiting(false);
    vi.advanceTimersByTime(STILL_WAITING_AFTER * 2);
    expect(still()).toBe(false);
    set(true);
    vi.advanceTimersByTime(STILL_WAITING_AFTER - 1);
    expect(still()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(still()).toBe(true);
  });

  it('leaves no timer behind when the page goes', () => {
    waiting(true);
    expect(vi.getTimerCount()).toBe(1);
    TestBed.resetTestingModule();
    expect(vi.getTimerCount()).toBe(0);
  });
});
