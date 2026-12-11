/**
 * What a claim sends, counted as the service counts it (spec 031 FR-032,
 * FR-033): each event once, whichever lists it is in. The page has the four
 * lists already; the counts come from them, by stable id.
 */
import type { OrcidJob, OrcidList } from '../../../../../../../contract/orcid.ts';
import type { SimpleEvent } from '../../../../../model/person.model';

/** The four lists, in the page's order, with their claim buttons' words. */
export const LISTS: readonly { list: OrcidList; key: ListKey; label: string; kind: Kind }[] = [
  {
    list: 'authored-pathways',
    key: 'authoredPathways',
    label: 'authored pathways',
    kind: 'pathway',
  },
  {
    list: 'reviewed-pathways',
    key: 'reviewedPathways',
    label: 'reviewed pathways',
    kind: 'pathway',
  },
  {
    list: 'authored-reactions',
    key: 'authoredReactions',
    label: 'authored reactions',
    kind: 'reaction',
  },
  {
    list: 'reviewed-reactions',
    key: 'reviewedReactions',
    label: 'reviewed reactions',
    kind: 'reaction',
  },
];

type ListKey = 'authoredPathways' | 'reviewedPathways' | 'authoredReactions' | 'reviewedReactions';
type Kind = 'pathway' | 'reaction';
export type Lists = Record<ListKey, readonly SimpleEvent[]>;

/** The pathways and reactions a claim of these lists sends, each event once. */
export function claimCounts(
  lists: Lists,
  chosen: readonly OrcidList[]
): { pathways: number; reactions: number } {
  const pathways = new Set<string>();
  const reactions = new Set<string>();
  for (const one of LISTS)
    if (chosen.includes(one.list))
      for (const event of lists[one.key])
        (one.kind === 'pathway' ? pathways : reactions).add(event.stId);
  return { pathways: pathways.size, reactions: reactions.size };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The confirmation's sentence (FR-033): "{N pathways and M reactions} will
 * be added to your ORCID record.", only the one that is not 0; a narrower
 * button names its list ("3 authored pathways").
 */
export function confirmation(lists: Lists, chosen: readonly OrcidList[]): string {
  const { pathways, reactions } = claimCounts(lists, chosen);
  const one = chosen.length === 1 ? LISTS.find((each) => each.list === chosen[0]) : undefined;
  const what = one
    ? plural(one.kind === 'pathway' ? pathways : reactions, one.label.replace(/s$/, ''))
    : [pathways ? plural(pathways, 'pathway') : '', reactions ? plural(reactions, 'reaction') : '']
        .filter(Boolean)
        .join(' and ');
  return `${what} will be added to your ORCID record.`;
}

/** The summary's lines (FR-035, FR-042): each count labelled; the failures only when there are some. */
export function summaryLines(job: OrcidJob): { label: string; count: number }[] {
  if (job.kind === 'claim')
    return [
      { label: 'Works sent', count: job.done },
      { label: 'Added to your ORCID record', count: job.added },
      { label: 'Already in your record', count: job.alreadyPresent },
      ...(job.failed > 0 ? [{ label: 'Not added', count: job.failed }] : []),
    ];
  return [
    { label: 'Removed', count: job.removed },
    { label: 'Already gone', count: job.alreadyGone },
    ...(job.failed > 0 ? [{ label: 'Not removed', count: job.failed }] : []),
  ];
}
