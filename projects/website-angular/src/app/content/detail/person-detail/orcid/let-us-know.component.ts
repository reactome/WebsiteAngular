import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { firstValueFrom } from 'rxjs';
import { CONTENT_SERVICE } from '../../../../../../../pathway-browser/src/environments/environment';
import { type ChallengeWidget, renderWidget } from '../../../../search/answer/turnstile';
import { OrcidService } from './orcid.service';
import { LET_US_KNOW_SUBJECT, letUsKnowBody, letUsKnowMessage } from './let-us-know';

/** The site's own route that gives a form Turnstile's site key, as the search's help-desk form uses. */
const SITEKEY_ROUTE = '/contact';

/**
 * "Let us know your ORCID" (spec 031 T024, FR-038): a short help-desk form
 * on the site, sent through the content service's contact endpoint, which
 * adds the signed-in iD itself (FR-039). Thanks only for a message the
 * endpoint took (C36).
 */
@Component({
  selector: 'app-orcid-let-us-know',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatButton],
  templateUrl: './let-us-know.component.html',
  styleUrl: './let-us-know.component.scss',
})
export class LetUsKnowComponent {
  private readonly http = inject(HttpClient);
  private readonly orcid = inject(OrcidService);

  protected readonly SUBJECT = LET_US_KNOW_SUBJECT;
  readonly contactName = signal('');
  readonly mailAddress = signal('');
  readonly message = signal('');
  readonly token = signal<string | null>(null);
  readonly sending = signal(false);
  readonly outcome = signal<'sent' | 'failed' | undefined>(undefined);

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly widgetHost = viewChild.required<ElementRef<HTMLElement>>('widget');
  private widget: ChallengeWidget | undefined;

  /** Opens the form, filled as FR-038 says. */
  async open() {
    const status = this.orcid.status();
    this.contactName.set(status?.name ?? '');
    this.message.set(letUsKnowMessage(status?.orcid ?? '', window.location.href));
    this.outcome.set(undefined);
    this.dialog().nativeElement.showModal();
    if (this.widget) return;
    try {
      const { sitekey } = await firstValueFrom(this.http.get<{ sitekey: string }>(SITEKEY_ROUTE));
      this.widget = await renderWidget(this.widgetHost().nativeElement, sitekey, (token) =>
        this.token.set(token)
      );
    } catch {
      // No check, no message: the form says it cannot be sent.
      this.outcome.set('failed');
    }
  }

  close() {
    this.dialog().nativeElement.close();
  }

  async send() {
    const token = this.token();
    if (!token || this.sending()) return;
    this.sending.set(true);
    try {
      await firstValueFrom(
        this.http.post(
          `${CONTENT_SERVICE}/contact`,
          letUsKnowBody({
            contactName: this.contactName(),
            mailAddress: this.mailAddress(),
            message: this.message(),
            token,
          }),
          {
            headers: new HttpHeaders({ 'Content-Type': 'application/x-www-form-urlencoded' }),
            responseType: 'text',
          }
        )
      );
      this.outcome.set('sent');
    } catch {
      this.outcome.set('failed');
    } finally {
      this.sending.set(false);
      // A token is good for one try, whatever the answer.
      this.widget?.reset();
    }
  }
}
