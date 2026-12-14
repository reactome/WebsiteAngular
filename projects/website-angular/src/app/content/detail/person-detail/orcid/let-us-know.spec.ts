import { describe, expect, it } from 'vitest';
import { LET_US_KNOW_SUBJECT, letUsKnowBody, letUsKnowMessage } from './let-us-know';

// Spec 031 FR-038, C20: the message the site writes for "Let us know your
// ORCID", and the form's body as the contact endpoint reads it.

const RESEARCHER = '0000-0002-1825-0097';
const PAGE = 'https://site.example/content/detail/person/1';

describe('letUsKnowMessage (C20)', () => {
  it("names the signed-in iD and the Person page's address", () => {
    const message = letUsKnowMessage(RESEARCHER, PAGE);
    expect(message).toContain(`Please add my ORCID iD ${RESEARCHER} to my Reactome Person record.`);
    expect(message).toContain(PAGE);
  });
});

describe('letUsKnowBody', () => {
  it("sends the ORCID subject, and the token in Turnstile's own field", () => {
    const body = new URLSearchParams(
      letUsKnowBody({
        contactName: 'Placeholder Researcher',
        mailAddress: 'researcher@example.org',
        message: 'Hello',
        token: 't',
      })
    );
    expect(body.get('subject')).toBe(LET_US_KNOW_SUBJECT);
    expect(LET_US_KNOW_SUBJECT).toBe('[ORCID] Please add my orcid into Reactome');
    expect(body.get('cf-turnstile-response')).toBe('t');
    expect(body.get('mailAddress')).toBe('researcher@example.org');
    expect(body.has('sendEmailCopy')).toBe(false);
  });
});
