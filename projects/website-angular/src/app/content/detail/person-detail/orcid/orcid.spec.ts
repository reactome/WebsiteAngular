import { describe, expect, it } from 'vitest';
import type { OrcidStatus } from '../../../../../../../contract/orcid.ts';
import { orcidMode, outcomeOf, recordOf, sameOrcid, signInUrl } from './orcid';

// Spec 031: which controls a Person page shows (FR-029, FR-037, FR-022), and
// a sign-in's outcome in words (FR-030). The iDs are ORCID's documented
// example and the stub's placeholders (FR-026).

const RESEARCHER = '0000-0002-1825-0097';
const SECOND = '0000-0000-0000-001X';
const off: OrcidStatus = { enabled: false, signedIn: false };
const out: OrcidStatus = { enabled: true, signedIn: false };
const signedIn = (orcid: string, testPerson?: number): OrcidStatus => ({
  enabled: true,
  signedIn: true,
  orcid,
  name: 'Placeholder Researcher',
  ...(testPerson === undefined ? {} : { testPerson }),
});

describe('orcidMode (C24, C29, C35)', () => {
  const own = { dbId: 1, orcidId: RESEARCHER };
  const without = { dbId: 2 };
  const another = { dbId: 3, orcidId: SECOND };

  it('shows nothing while the status is unread, or the feature off', () => {
    expect(orcidMode(undefined, own)).toBe('off');
    expect(orcidMode(off, own)).toBe('off');
  });

  it('offers sign-in on every Person page, one without an iD too', () => {
    expect(orcidMode(out, own)).toBe('signed-out');
    expect(orcidMode(out, without)).toBe('signed-out');
  });

  it("tells the signed-in person's own page, another's, and one without an iD apart", () => {
    expect(orcidMode(signedIn(RESEARCHER), own)).toBe('own');
    expect(orcidMode(signedIn(RESEARCHER), without)).toBe('no-id');
    expect(orcidMode(signedIn(RESEARCHER), another)).toBe('other');
  });

  it('compares iDs as the server does: a final x in either case is the same (FR-037)', () => {
    expect(sameOrcid(SECOND, SECOND.toLowerCase())).toBe(true);
    expect(orcidMode(signedIn(SECOND.toLowerCase()), another)).toBe('own');
    expect(orcidMode(signedIn(SECOND), { dbId: 3, orcidId: SECOND.toLowerCase() })).toBe('own');
    expect(sameOrcid(RESEARCHER, SECOND)).toBe(false);
  });

  it("treats the test site's mapped Person as the sandbox account's own (FR-022)", () => {
    expect(orcidMode(signedIn(SECOND, 2), without)).toBe('own');
    expect(orcidMode(signedIn(SECOND, 2), own)).toBe('other');
  });
});

describe('recordOf (T032)', () => {
  const iD = '0000-0002-1825-0097';
  it("links the record the status names: the sandbox's on a test site", () => {
    const status: OrcidStatus = {
      enabled: true,
      signedIn: true,
      orcid: iD,
      record: `https://sandbox.orcid.org/${iD}`,
    };
    expect(recordOf(status)).toBe(`https://sandbox.orcid.org/${iD}`);
  });

  it("falls back to orcid.org's for a status without one, from an older service", () => {
    expect(recordOf({ enabled: true, signedIn: true, orcid: iD })).toBe(`https://orcid.org/${iD}`);
  });
});

describe('outcomeOf (C25)', () => {
  it("says each outcome in the site's words", () => {
    expect(outcomeOf('signed-in', null)).toEqual({
      kind: 'signed-in',
      text: 'Thank you for connecting your ORCID iD.',
    });
    expect(outcomeOf('declined', null)?.text).toBe(
      'You did not grant Reactome access to your ORCID record; nothing was changed.'
    );
    expect(outcomeOf('failed', 'exchange')?.text).toBe(
      'The sign-in could not be completed; please try again.'
    );
  });

  it('mentions cookies only when the sign-in could not be matched', () => {
    expect(outcomeOf('failed', 'state')?.text).toContain('accepts cookies');
    expect(outcomeOf('failed', 'scope')?.text).not.toContain('cookies');
  });

  it('says nothing for a value it does not know, never echoing it', () => {
    expect(outcomeOf(null, null)).toBeUndefined();
    expect(outcomeOf('<b>ORCID says</b>', 'state')).toBeUndefined();
  });
});

describe('signInUrl', () => {
  it('names the page to come back to, encoded', () => {
    expect(signInUrl('/content/detail/person/1?x=1#top')).toBe(
      '/orcid/sign-in?return=%2Fcontent%2Fdetail%2Fperson%2F1%3Fx%3D1%23top'
    );
  });
});
