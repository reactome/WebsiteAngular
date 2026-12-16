import { describe, expect, it } from 'vitest';
import { parseReviewSheet } from './collaboration-sheet';

// The sheet as Google publishes it: a row-number <th>, a blank first row, the
// header, then the pathways. Links go through Google's redirect. The people are
// placeholders.
const redirect = (to: string) =>
  `https://www.google.com/url?q=${encodeURIComponent(to)}&amp;sa=D&amp;source=editors`;
const link = (to: string, text: string) => `<a href="${redirect(to)}" target="_blank">${text}</a>`;
const td = (html: string) => `<td class="s1">${html}</td>`;
const tr = (n: number, cells: string[]) => `<tr><th>${n}</th>${cells.map(td).join('')}</tr>`;

const HEADER = [
  'Row',
  'ProjectID',
  'Link_to_Word_document',
  'Link_to_PDF_document',
  'Pathway_ name_and_link',
  'Curator',
  'Topic',
  '',
  'Contact Reactome about this pathway',
];

const SHEET = [
  '<table>',
  tr(1, ['', '', '', '', '', '', '', '', '']),
  tr(2, HEADER),
  tr(3, [
    '1',
    '1000001',
    link('https://docs.google.com/document/d/a/edit', 'Reactome_Pathway_Alpha'),
    link('https://drive.google.com/file/d/b/view', 'Reactome_Pathway_Alpha.pdf'),
    link('http://curator.example.org/PathwayBrowser/#/R-HSA-1', 'Alpha signalling'),
    'Curator One',
    'Signal Transduction',
    '',
    '<a href="mailto:help@reactome.org?subject=Review%20Alpha&amp;body=Dear%20Helpdesk">help@reactome.org</a>',
  ]),
  tr(4, [
    '2',
    '1000002',
    '',
    '',
    'Beta &amp; gamma metabolism',
    'Curator Two',
    'Metabolism',
    '',
    '',
  ]),
  tr(5, ['', '', '', '', '', '', '', '', '']),
  '</table>',
].join('');

describe('the pathways seeking reviewers', () => {
  it('reads each column by its header, every column of every row', () => {
    expect(parseReviewSheet(SHEET)).toEqual([
      {
        row: '1',
        projectId: '1000001',
        pathway: 'Alpha signalling',
        pathwayUrl: 'http://curator.example.org/PathwayBrowser/#/R-HSA-1',
        word: { text: 'Reactome_Pathway_Alpha', href: 'https://docs.google.com/document/d/a/edit' },
        pdf: { text: 'Reactome_Pathway_Alpha.pdf', href: 'https://drive.google.com/file/d/b/view' },
        curator: 'Curator One',
        topic: 'Signal Transduction',
        contact: {
          text: 'help@reactome.org',
          href: 'mailto:help@reactome.org?subject=Review%20Alpha&body=Dear%20Helpdesk',
        },
      },
      {
        row: '2',
        projectId: '1000002',
        pathway: 'Beta & gamma metabolism',
        pathwayUrl: undefined,
        word: undefined,
        pdf: undefined,
        curator: 'Curator Two',
        topic: 'Metabolism',
        contact: undefined,
      },
    ]);
  });

  it('is not thrown by a column added or moved', () => {
    // The ProjectID column the curators added moved every field along by one.
    const swap = (cells: string[]) => [cells[6] ?? '', ...cells.slice(0, 6), ...cells.slice(7)];
    const moved = [
      '<table>',
      tr(1, swap(HEADER)),
      tr(2, swap(['3', '1000003', '', '', 'Delta repair', 'Curator Three', 'DNA Repair', '', ''])),
      '</table>',
    ].join('');
    expect(parseReviewSheet(moved)).toMatchObject([
      {
        row: '3',
        projectId: '1000003',
        pathway: 'Delta repair',
        curator: 'Curator Three',
        topic: 'DNA Repair',
      },
    ]);
  });

  it('says it cannot read a sheet with no pathway or topic column', () => {
    expect(() => parseReviewSheet('<table>' + tr(1, ['Row', 'Name']) + '</table>')).toThrow();
  });
});
