import { createActionGroup, props } from '@ngrx/store';
import { AnalysisResult } from '../../model/analysis-result.model';
import { LoadingStatus, PLoadingStatus } from '../../model/load-dataset.model';
import { Dataset } from '../dataset/dataset.state';
import { Method } from '../method/method.state';
import { Parameter } from '../../model/parameter.model';

export const analysisActions = createActionGroup({
  source: 'GSA Analysis',
  events: {
    // `attempt` counts the submissions of one analysis while ReactomeGSA
    // answers that it is busy: the first is 1, as when it is left out.
    load: props<{
      method: Method;
      datasets: Dataset[];
      parameters: Parameter[];
      reportsRequired: boolean;
      attempt?: number;
    }>(),
    'load success': props<{ analysisId: string }>(),
    'load failure': props<{ error: unknown }>(),
    'load overloaded': props<{
      method: Method;
      datasets: Dataset[];
      parameters: Parameter[];
      reportsRequired: boolean;
      attempt: number;
    }>(),

    'get loading status': props<{ analysisId: string }>(),
    'set loading status': props<{ status: PLoadingStatus }>(),
    'get loading status error': props<{ error: unknown }>(),

    'get analysis results': props<{ analysisId: string }>(),
    'set analysis results': props<{ result: AnalysisResult }>(),
    'get analysis results error': props<{ error: unknown }>(),

    'get report loading status': props<{ analysisId: string }>(),
    'set report loading status': props<{ status: LoadingStatus }>(),
    'get report loading status error': props<{ error: unknown }>(),

    cancel: props<{ analysisId: string }>(),
  },
});
