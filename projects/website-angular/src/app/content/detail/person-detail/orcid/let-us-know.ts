/**
 * "Let us know your ORCID" (spec 031 FR-038): the message the site writes,
 * which the visitor may edit. The content service adds the iD ORCID attested
 * after it (FR-039), whatever is edited here.
 */
import type { OrcidContactSubject } from '../../../../../../../contract/orcid.ts';

export const LET_US_KNOW_SUBJECT: OrcidContactSubject = '[ORCID] Please add my orcid into Reactome';

/** The message's text: the signed-in iD and the Person page's address (C20). */
export const letUsKnowMessage = (orcid: string, page: string) =>
  `Please add my ORCID iD ${orcid} to my Reactome Person record.\n\n${page}`;

/** The form's body as the contact endpoint reads it: URL-encoded, Turnstile's token in its own field. */
export function letUsKnowBody(form: {
  contactName: string;
  mailAddress: string;
  message: string;
  token: string;
}): string {
  return new URLSearchParams({
    contactName: form.contactName,
    mailAddress: form.mailAddress,
    subject: LET_US_KNOW_SUBJECT,
    message: form.message,
    'cf-turnstile-response': form.token,
  }).toString();
}
