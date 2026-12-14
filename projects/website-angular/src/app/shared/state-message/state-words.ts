import type { FailureClass } from '../../../utils/failure';

/**
 * Every situation a page can be in when it has nothing ordinary to show
 * (specs/038-site-quality/contracts/messages.md). The failures are the classes
 * `classifyFailure` gives; the rest are a wait, or an answer of nothing.
 */
export type StateSituation =
  FailureClass | 'still-waiting' | 'no-results' | 'no-identifiers' | 'part-failed';

/** What the message is about, as much of it as the situation needs. */
export interface StateSubject {
  /** What the page was getting, lower case: "this pathway", "the search results". */
  thing?: string | undefined;
  /** Whether the thing is plural: "the search results aren't available". */
  plural?: boolean | undefined;
  /** For not-found: what kind of object was asked for ("pathway", "person"), and its id. */
  kind?: string | undefined;
  id?: string | undefined;
  /** For no-results: what was searched for. */
  query?: string | undefined;
  /** For part-failed: the part that failed, lower case: "some proteins". */
  part?: string | undefined;
  /** For not-accepted: the specific reason (describeAnalysisFailure's). */
  reason?: string | undefined;
}

export interface StateWords {
  /** Absent for a part of a page: the page has its own heading. */
  heading?: string;
  sentence: string;
  /** A failure is an alert; a wait, or an answer of nothing (not found included), a status. */
  role: 'alert' | 'status';
  /** Whether "Try again" is offered unless the page says otherwise. */
  retry: boolean;
  /** Whether a link home is offered. */
  home: boolean;
  /** For not-found: the id to offer a search for. */
  search?: string;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The words for a situation. One wording per situation: pages never write their own. */
export function stateWords(situation: StateSituation, subject: StateSubject = {}): StateWords {
  const thing = subject.thing ?? 'this page';
  const is = subject.plural ? 'are' : 'is';
  const isnt = subject.plural ? "aren't" : "isn't";
  switch (situation) {
    case 'not-found': {
      // "Entity not found" named neither the kind nor the id (research R6). A
      // page that cannot tell the kind (a 404 for an id says nothing of what
      // it would have been) says "object", never "entity".
      const kind = subject.kind ?? 'object';
      return {
        heading: subject.id
          ? `Reactome has no ${kind} ${subject.id}`
          : `Reactome has no such ${kind}`,
        sentence:
          'Check the identifier, or search for it: if it has been retired, the search names what replaced it.',
        // An answer, not a failure: the service said there is nothing there.
        role: 'status',
        retry: false,
        home: true,
        ...(subject.id ? { search: subject.id } : {}),
      };
    }
    case 'unavailable':
      return {
        heading: `${capital(thing)} ${isnt} available just now`,
        sentence:
          'The service that provides it is not answering. This usually passes within a few minutes.',
        role: 'alert',
        retry: true,
        home: true,
      };
    case 'slow':
      return {
        heading: `${capital(thing)} ${is} taking too long`,
        sentence: 'The service is busy. Try again in a minute.',
        role: 'alert',
        retry: true,
        home: false,
      };
    case 'still-waiting':
      return {
        heading: 'Still working…',
        sentence: `${capital(thing)} ${is} taking longer than usual.`,
        role: 'status',
        retry: false,
        home: false,
      };
    case 'failed':
      return {
        heading: `Something went wrong loading ${thing}`,
        sentence: 'Something unexpected happened. Try again in a little while.',
        role: 'alert',
        retry: true,
        home: true,
      };
    case 'not-accepted':
      return {
        heading: "The analysis couldn't read your data",
        sentence: subject.reason ?? 'Check the data and submit it again.',
        role: 'alert',
        retry: false,
        home: false,
      };
    case 'no-results':
      return {
        heading: `No results for "${subject.query ?? ''}"`,
        sentence:
          'Check the spelling, try fewer or more general words, or search for an identifier (a UniProt accession, a gene name, an R-HSA id).',
        role: 'status',
        retry: false,
        home: false,
      };
    case 'no-identifiers':
      return {
        heading: 'None of your identifiers were recognised',
        sentence:
          'Reactome accepts UniProt, Ensembl, NCBI Gene, ChEBI, gene names and the other resources listed in the user guide. Check that the first column holds the identifiers.',
        role: 'status',
        retry: false,
        home: false,
      };
    case 'part-failed':
      return {
        sentence: `${capital(subject.part ?? 'part of this page')} couldn't be loaded, so this is incomplete. Try again later.`,
        role: 'alert',
        retry: false,
        home: false,
      };
  }
}
