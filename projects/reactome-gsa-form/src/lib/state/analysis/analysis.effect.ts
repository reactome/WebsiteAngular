import { Actions, createEffect, ofType } from '@ngrx/effects';

import {
  catchError,
  delayWhen,
  filter,
  map,
  mergeMap,
  of,
  switchMap,
  takeUntil,
  tap,
  timer,
} from 'rxjs';
import { AnalysisService } from '../../services/analysis.service';
import { analysisActions } from './analysis.actions';
import { Action } from '@ngrx/store';
import { Injectable, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';

/** How long the form waits to submit again after ReactomeGSA answers 503, busy. */
export const OVERLOADED_RETRY_MS = 60_000;

/**
 * How many times one analysis is submitted while ReactomeGSA answers 503: the
 * first submission and four more, a minute apart, so four minutes for the
 * service to scale up, as the form tells the reader it is doing. Past that the
 * service is more likely down than scaling, and a form left open would
 * otherwise submit the analysis again every minute for as long as it is open.
 */
export const MAX_SUBMISSIONS = 5;

/** What the reader is shown when ReactomeGSA is still busy after the last submission. */
export const STILL_BUSY =
  `ReactomeGSA is still too busy to start the analysis after ${MAX_SUBMISSIONS} attempts. ` +
  'Please try again later.';

@Injectable()
export class AnalysisEffects {
  private actions$ = inject(Actions);
  private analysisService = inject(AnalysisService);

  /** A cancel -- the reader's, closing the form or restarting -- stops what is under way. */
  private readonly cancelled$ = this.actions$.pipe(ofType(analysisActions.cancel));

  /**
   * What ends a wait to submit again: a cancel, or a submission of its own --
   * a fresh one, whose count starts again at 1, or the retry the wait itself
   * sends, which ends it as it is sent.
   */
  private readonly retryOvertaken$ = this.actions$.pipe(
    ofType(analysisActions.cancel, analysisActions.load)
  );

  analysisLoad$ = createEffect(() =>
    this.actions$.pipe(
      ofType(analysisActions.load),
      switchMap(({ method, parameters, datasets, reportsRequired, attempt = 1 }) =>
        this.analysisService.submitQuery(method, parameters, datasets).pipe(
          tap(() => (this.reportsRequired = reportsRequired)),
          map((analysisId) => analysisActions.loadSuccess({ analysisId })),
          catchError((error: unknown) => {
            if (!(error instanceof HttpErrorResponse && error.status === 503))
              return of(analysisActions.loadFailure({ error }));
            return of(
              attempt < MAX_SUBMISSIONS
                ? analysisActions.loadOverloaded({
                    method,
                    parameters,
                    datasets,
                    reportsRequired,
                    attempt,
                  })
                : analysisActions.loadFailure({ error: new Error(STILL_BUSY) })
            );
          }),
          // Cancelled while the request is out, its answer starts nothing:
          // neither the polling of a submitted analysis nor a later retry.
          takeUntil(this.cancelled$)
        )
      )
    )
  );

  loadOverloaded$ = createEffect(() =>
    this.actions$.pipe(
      ofType(analysisActions.loadOverloaded),
      switchMap(({ method, parameters, datasets, reportsRequired, attempt }) =>
        timer(OVERLOADED_RETRY_MS).pipe(
          map(() =>
            analysisActions.load({
              method,
              parameters,
              datasets,
              reportsRequired,
              attempt: attempt + 1,
            })
          ),
          takeUntil(this.retryOvertaken$)
        )
      )
    )
  );

  loadSuccessToGetLoadingStatus$ = createEffect(() =>
    this.actions$.pipe(
      ofType(analysisActions.loadSuccess),
      map(({ analysisId }) => analysisActions.getLoadingStatus({ analysisId }))
    )
  );

  getLoadingStatus$ = createEffect(() =>
    this.actions$.pipe(
      ofType(analysisActions.getLoadingStatus, analysisActions.cancel),
      switchMap(({ analysisId, type }) =>
        type === analysisActions.cancel.type
          ? this.analysisService.cancelAnalysis(analysisId)
          : this.analysisService.getAnalysisLoadingStatus(analysisId).pipe(
              mergeMap((status) => {
                const actions: Action[] = [analysisActions.setLoadingStatus({ status })];
                if (status.status === 'failed')
                  actions.push(
                    analysisActions.getLoadingStatusError({ error: status.description })
                  );
                else if (status.status !== 'complete')
                  actions.push(analysisActions.getLoadingStatus({ analysisId }));
                return actions;
              }),
              delayWhen((action) =>
                action.type === analysisActions.getLoadingStatus.type ? timer(1000) : timer(0)
              ),
              catchError((error: unknown) => of(analysisActions.getLoadingStatusError({ error })))
            )
      )
    )
  );

  setLoadingToResults$ = createEffect(() =>
    this.actions$.pipe(
      ofType(analysisActions.setLoadingStatus),
      filter(({ status }) => status.status === 'complete'),
      switchMap(({ status }) =>
        this.analysisService.getAnalysisResults(status.id).pipe(
          mergeMap((result) => {
            const actions: Action[] = [analysisActions.setAnalysisResults({ result })];
            if (this.reportsRequired)
              actions.push(analysisActions.getReportLoadingStatus({ analysisId: status.id }));
            return actions;
          }),
          catchError((error: unknown) => of(analysisActions.getAnalysisResultsError({ error })))
        )
      )
    )
  );

  getReportLoadingStatus$ = createEffect(() =>
    this.actions$.pipe(
      ofType(analysisActions.getReportLoadingStatus, analysisActions.cancel),
      switchMap(({ analysisId, type }) =>
        type === analysisActions.cancel.type
          ? this.analysisService.cancelAnalysis(analysisId)
          : this.analysisService.getReportLoadingStatus(analysisId).pipe(
              mergeMap((status) => {
                const actions: Action[] = [analysisActions.setReportLoadingStatus({ status })];
                if (status.status === 'failed')
                  actions.push(
                    analysisActions.getLoadingStatusError({ error: status.description })
                  );
                else if (status.status !== 'complete')
                  actions.push(analysisActions.getReportLoadingStatus({ analysisId }));
                return actions;
              }),
              delayWhen((action) =>
                action.type === analysisActions.getReportLoadingStatus.type ? timer(1000) : timer(0)
              ),
              catchError((error: unknown) =>
                of(analysisActions.getReportLoadingStatusError({ error }))
              )
            )
      )
    )
  );

  reportsRequired = false;
}
