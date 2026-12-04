/**
 * The works a claim sends to ORCID (spec 031 T014, contracts/orcid-works.md):
 * one work per event of the Person's chosen lists, an event in both an
 * authored and a reviewed list sent once as both, in batches of at most
 * ORCID's bulk limit, and the counts from ORCID's bulk answers. A leaf: it
 * builds and counts, and sends nothing.
 */
import type { SimpleEvent } from '../../projects/contract/person.ts';
import type { OrcidList } from '../../projects/contract/orcid.ts';
import { BULK_LIMIT } from './orcid-client.ts';
import type { BulkItem, Work } from './orcid-client.ts';

/** An event to claim, and the roles the Person had in it. */
export interface Claimed {
  event: SimpleEvent;
  author: boolean;
  reviewer: boolean;
}

/** The role each list gives. */
const ROLE: Record<OrcidList, 'author' | 'reviewer'> = {
  'authored-pathways': 'author',
  'authored-reactions': 'author',
  'reviewed-pathways': 'reviewer',
  'reviewed-reactions': 'reviewer',
};

/**
 * The chosen lists' events, once each by stable id, in the order first met:
 * an event in an authored and a reviewed list is one work, as both
 * (endpoints.md §5). The person lists leave out a field the graph has no
 * value for (answers.ts, compact), and an event without a stable id has
 * nothing to link to or to be matched by in the record: it is left out.
 */
export function claimedEvents(
  lists: readonly { list: OrcidList; events: readonly SimpleEvent[] }[]
): Claimed[] {
  const byStId = new Map<string, Claimed>();
  for (const { list, events } of lists)
    for (const event of events) {
      const stId: unknown = event.stId;
      if (typeof stId !== 'string' || !stId) continue;
      const claimed = byStId.get(event.stId) ?? { event, author: false, reviewer: false };
      if (ROLE[list] === 'author') claimed.author = true;
      else claimed.reviewer = true;
      byStId.set(event.stId, claimed);
    }
  return [...byStId.values()];
}

/**
 * The edit's date, as the graph writes it (`2019-06-06 10:20:30`), or none:
 * a month or day ORCID would refuse leaves the date out, not the work.
 */
function publicationDate(dateTime: unknown): Work['publication-date'] {
  if (typeof dateTime !== 'string') return undefined;
  const date = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:[ T]|$)/.exec(dateTime);
  if (!date) return undefined;
  const [, year = '', month = '', day = ''] = date;
  // A day the month does not have (the 31st of February) is no date.
  if (new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).getUTCDate() !== Number(day))
    return undefined;
  return { year: { value: year }, month: { value: month }, day: { value: day } };
}

/**
 * One work, as the old OrcidHelper.createWork built it, in ORCID's v3.0
 * names. An event without a name is titled by its stable id: ORCID refuses
 * a work without a title, and with it the rest of its request.
 */
export function toWork({ event, author, reviewer }: Claimed, workOrigin: string): Work {
  const pathway = event.labels.includes('Pathway');
  const ids: Work['external-ids']['external-id'] = [
    {
      'external-id-type': 'other-id',
      'external-id-value': event.stId,
      'external-id-url': { value: `${workOrigin}/PathwayBrowser/#/${event.stId}` },
      'external-id-relationship': 'self',
    },
  ];
  const doi = event.doi?.trim();
  if (pathway && doi)
    ids.push({
      'external-id-type': 'doi',
      'external-id-value': doi,
      'external-id-url': { value: `https://doi.org/${doi}` },
      'external-id-relationship': 'self',
    });
  const contributor: Work['contributors']['contributor'] = [];
  if (author)
    contributor.push({
      'contributor-attributes': { 'contributor-sequence': 'first', 'contributor-role': 'author' },
    });
  if (reviewer)
    contributor.push({
      'contributor-attributes': {
        'contributor-sequence': 'additional',
        'contributor-role': 'assignee',
      },
    });
  const date = publicationDate(event.dateTime);
  return {
    title: { title: { value: title(event) } },
    'short-description': pathway ? 'Pathway' : 'Reaction',
    type: 'data-set',
    ...(date ? { 'publication-date': date } : {}),
    url: { value: `${workOrigin}/content/detail/${event.stId}` },
    'external-ids': { 'external-id': ids },
    contributors: { contributor },
  };
}

/** The event's name, or its stable id when the graph gives it none. */
function title(event: SimpleEvent): string {
  const name: unknown = event.displayName;
  return typeof name === 'string' && name.trim() ? name : event.stId;
}

/** The works in requests of at most ORCID's bulk limit, in order. */
export function batches<T>(works: readonly T[], size = BULK_LIMIT): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < works.length; at += size) out.push(works.slice(at, at + size));
  return out;
}

/** What one bulk answer adds to a claim's counts. */
export interface Counts {
  done: number;
  added: number;
  alreadyPresent: number;
  failed: number;
}

/** A bulk answer's counts: every work sent is done, whatever ORCID answered. */
export function countBulk(items: readonly BulkItem[]): Counts {
  const counts: Counts = { done: items.length, added: 0, alreadyPresent: 0, failed: 0 };
  for (const item of items)
    if (item.outcome === 'added') counts.added++;
    else if (item.outcome === 'already-present') counts.alreadyPresent++;
    else counts.failed++;
  return counts;
}
