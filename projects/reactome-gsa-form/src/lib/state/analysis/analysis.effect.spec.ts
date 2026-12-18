import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Actions } from '@ngrx/effects';
import { Action } from '@ngrx/store';
import { EMPTY, Observable, Subject, merge, of, throwError } from 'rxjs';
import {
  AnalysisEffects,
  MAX_SUBMISSIONS,
  OVERLOADED_RETRY_MS,
  STILL_BUSY,
} from './analysis.effect';
import { analysisActions } from './analysis.actions';
import { AnalysisService } from '../../services/analysis.service';
import { Method } from '../method/method.state';

const busy = () => throwError(() => new HttpErrorResponse({ status: 503 }));

const submission = analysisActions.load({
  method: { name: 'PADOG', description: '', parameters: [], data_types: [] } satisfies Method,
  datasets: [],
  parameters: [],
  reportsRequired: false,
});

/**
 * The effects with ReactomeGSA stood in for, and the store's loop closed: each
 * action an effect answers with is dispatched again, as the store does.
 */
function harness(submit: () => Observable<string>) {
  const actions = new Subject<Action>();
  const dispatched: Action[] = [];
  const service = {
    submitQuery: vi.fn(submit),
    getAnalysisLoadingStatus: vi.fn(() => of({ status: 'running', id: 'a1', description: '' })),
    cancelAnalysis: vi.fn(() => EMPTY),
  };
  TestBed.configureTestingModule({
    providers: [
      AnalysisEffects,
      { provide: Actions, useValue: new Actions(actions) },
      { provide: AnalysisService, useValue: service },
    ],
  });
  const effects = TestBed.inject(AnalysisEffects);
  const dispatch = (action: Action) => {
    dispatched.push(action);
    actions.next(action);
  };
  const subscription = merge(
    effects.analysisLoad$,
    effects.loadOverloaded$,
    effects.loadSuccessToGetLoadingStatus$,
    effects.getLoadingStatus$
  ).subscribe(dispatch);
  return { service, dispatched, dispatch, stop: () => subscription.unsubscribe() };
}

describe('submitting an analysis while ReactomeGSA is busy', () => {
  let stop = () => {};
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    stop();
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('sends nothing more once cancelled during the wait', () => {
    const run = harness(busy);
    stop = run.stop;
    run.dispatch(submission);
    expect(run.dispatched.at(-1)?.type).toBe(analysisActions.loadOverloaded.type);

    run.dispatch(analysisActions.cancel({ analysisId: '' }));
    vi.advanceTimersByTime(10 * OVERLOADED_RETRY_MS);

    expect(run.service.submitQuery).toHaveBeenCalledTimes(1);
  });

  it('starts no polling when cancelled while the submission is out', () => {
    const answer = new Subject<string>();
    const run = harness(() => answer);
    stop = run.stop;
    run.dispatch(submission);

    run.dispatch(analysisActions.cancel({ analysisId: '' }));
    answer.next('a1');
    answer.complete();
    vi.advanceTimersByTime(10_000);

    expect(run.service.getAnalysisLoadingStatus).not.toHaveBeenCalled();
    expect(run.dispatched.map((action) => action.type)).not.toContain(
      analysisActions.loadSuccess.type
    );
  });

  it(`gives up after ${MAX_SUBMISSIONS} submissions, saying why`, () => {
    const run = harness(busy);
    stop = run.stop;
    run.dispatch(submission);
    vi.advanceTimersByTime(60 * OVERLOADED_RETRY_MS);

    expect(run.service.submitQuery).toHaveBeenCalledTimes(MAX_SUBMISSIONS);
    expect(run.dispatched.at(-1)).toEqual(
      analysisActions.loadFailure({ error: new Error(STILL_BUSY) })
    );
  });

  it('submits again a minute later, and goes on once accepted', () => {
    let answers = 0;
    const run = harness(() => (answers++ === 0 ? busy() : of('a1')));
    stop = run.stop;
    run.dispatch(submission);

    vi.advanceTimersByTime(OVERLOADED_RETRY_MS - 1);
    expect(run.service.submitQuery).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);

    expect(run.service.submitQuery).toHaveBeenCalledTimes(2);
    expect(run.service.getAnalysisLoadingStatus).toHaveBeenCalledWith('a1');
  });
});
