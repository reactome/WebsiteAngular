import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { stateWords, type StateSituation } from './state-words';

/**
 * The one way a page says it has nothing ordinary to show: not found, a
 * service unavailable or slow, still waiting, nothing matched, or a part that
 * failed (specs/038-site-quality/contracts/messages.md).
 *
 * Pages wrote their own, and the same outage read "Entity not found" on one,
 * an endless spinner on another and "Please report to us" on a third
 * (research R6). The words live in `stateWords`, so a page chooses the
 * situation and never the sentence.
 *
 * Announced when it appears (FR-020): `alert` for a failure, `status` for a
 * wait or an empty answer. Next steps the words do not cover (the search page's
 * report form, the analysis form's "back to the form") are projected inside.
 */
@Component({
  selector: 'app-state-message',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <div class="state-message" [class.part]="!words().heading" [attr.role]="words().role">
      @if (words().heading; as heading) {
        @switch (level()) {
          @case (1) {
            <h1 class="state-heading">{{ heading }}</h1>
          }
          @case (3) {
            <h3 class="state-heading">{{ heading }}</h3>
          }
          @default {
            <h2 class="state-heading">{{ heading }}</h2>
          }
        }
      }
      <p class="state-sentence">{{ words().sentence }}</p>
      @if (retrying() || words().search || home()) {
        <div class="state-steps">
          @if (retrying()) {
            <button type="button" class="state-retry" (click)="retry.emit()">Try again</button>
          }
          @if (words().search; as id) {
            <a routerLink="/content/query" [queryParams]="{ q: id }">Search for {{ id }}</a>
          }
          @if (home()) {
            <a routerLink="/">Home</a>
          }
        </div>
      }
      <ng-content />
    </div>
  `,
  styles: `
    .state-message {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 32px 16px;
      text-align: center;
      color: var(--on-surface);
    }
    .state-message.part {
      align-items: flex-start;
      padding: 8px 0;
      text-align: start;
    }
    .state-heading,
    .state-sentence {
      margin: 0;
    }
    .state-steps {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 16px;
      margin-top: 8px;
    }
    .state-retry {
      font: inherit;
      padding: 6px 16px;
      border: 1px solid currentColor;
      border-radius: 4px;
      background: transparent;
      color: var(--primary);
      cursor: pointer;
    }
  `,
})
export class StateMessageComponent {
  readonly situation = input.required<StateSituation>();
  /** What the page was getting, lower case: "this pathway", "the search results". */
  readonly thing = input<string>();
  /** Whether the thing is plural: "the search results aren't available". */
  readonly plural = input<boolean>();
  /** For not-found: the kind of object asked for, and its id. */
  readonly kind = input<string>();
  readonly id = input<string>();
  /** For no-results: what was searched for. */
  readonly query = input<string>();
  /** For part-failed: the part that failed, lower case. */
  readonly part = input<string>();
  /** For not-accepted: the specific reason. */
  readonly reason = input<string>();
  /** Whether to offer "Try again"; the situation decides when this is not set. */
  readonly offerRetry = input<boolean>();
  /** Whether to offer a link home; the situation decides when this is not set. */
  readonly offerHome = input<boolean>();
  /** The heading's level: 1 where the message is the page, 2 (default) or 3 inside one. */
  readonly level = input<1 | 2 | 3>(2);

  /** "Try again": the page asks again in place, without a reload. */
  readonly retry = output<void>();

  protected readonly words = computed(() => {
    const subject = {
      thing: this.thing(),
      plural: this.plural(),
      kind: this.kind(),
      id: this.id(),
      query: this.query(),
      part: this.part(),
      reason: this.reason(),
    };
    return stateWords(this.situation(), subject);
  });
  protected readonly retrying = computed(() => this.offerRetry() ?? this.words().retry);
  protected readonly home = computed(() => this.offerHome() ?? this.words().home);
}
