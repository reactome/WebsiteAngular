import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  DIAGRAM_DOWNLOADS,
  FUNCTIONAL_INTERACTIONS,
  TOC_ITEMS,
  inRelease,
} from './download-data.data';

/**
 * The Curator Tool is Reactome's own annotation software, for its curators
 * only, and is no longer offered to the public (issue #1405): neither the page
 * nor its table of contents names it, and no link reaches its installers.
 */
describe('Download Data without the Curator Tool', () => {
  const template = readFileSync(
    'projects/website-angular/src/app/download-data/download-data.component.html',
    'utf8'
  );
  const data = readFileSync(
    'projects/website-angular/src/app/download-data/download-data.data.ts',
    'utf8'
  );

  it('has no Curator Tool section or contents entry', () => {
    expect(TOC_ITEMS.map((item) => item.id)).not.toContain('curator-tool');
    expect(template).not.toMatch(/curator.?tool/i);
  });

  it('links no Curator Tool installer', () => {
    expect(data).not.toMatch(/curatorTool/i);
  });
});

/**
 * The functional-interaction networks are
 * fetched from the download site's tools/ folder, as the release files are from
 * its release folders. A link to reactome.org/download/tools is the old web
 * server's copy: it reaches the same files only where that host forwards
 * /download/, and from beta or a release server it goes to production.
 */
describe('Download Data tools', () => {
  const links = [...FUNCTIONAL_INTERACTIONS.map((fi) => fi.url)];

  it('are fetched from the download site', () => {
    for (const url of links) {
      expect(url).toMatch(/^https:\/\/download\.reactome\.org\/tools\//);
    }
  });

  it('offer the newest functional-interaction network first', () => {
    expect(FUNCTIONAL_INTERACTIONS[0]).toMatchObject({
      label: 'FI Network 2026',
      url: 'https://download.reactome.org/tools/ReactomeFIs/FIsInGene_09092026_with_annotations.txt.zip',
    });
  });
});

/**
 * From release 99 the release draws its diagrams and figures in the website's
 * own style, through the render service, as SVG only: no PNG archive is made,
 * and diagrams.svg.tgz keeps its name with the new drawings. Releases before it
 * publish the old SVG and PNG archives and no figure archive, and the page
 * offers each release only what its folder has.
 */
describe('Download Data diagrams', () => {
  const offered = (release: string) => DIAGRAM_DOWNLOADS.filter((item) => inRelease(item, release));
  const files = (release: string) => offered(release).map((item) => item.file);

  it('offer the SVG diagrams and no PNG archive from 99', () => {
    expect(files('99')).toEqual(['diagrams.svg.tgz', 'figures.svg.tgz']);
    expect(files('100')).toEqual(['diagrams.svg.tgz', 'figures.svg.tgz']);
  });

  it('offer 98 what its folder has: the SVG and PNG archives, and no figures', () => {
    expect(files('98')).toEqual(['diagrams.svg.tgz', 'diagrams.png.tgz']);
  });

  it('offer nothing bound to a release until the release is known', () => {
    expect(files('')).toEqual([]);
  });

  it("describe the SVG diagrams as the website's own drawings, one per human pathway", () => {
    const svg = offered('99').find((item) => item.file === 'diagrams.svg.tgz');
    expect(svg?.description).toMatch(/one SVG per human pathway/i);
    expect(svg?.description).toMatch(/\{stId\}\.svg/);
  });

  it('offer every figure of the book, with its manifest', () => {
    const figures = offered('99').find((item) => item.file === 'figures.svg.tgz');
    expect(figures?.description).toMatch(/figures\.jsonl/);
  });
});

describe('inRelease', () => {
  it('offers a file with no bounds in every release, known or not', () => {
    expect(inRelease({}, '')).toBe(true);
    expect(inRelease({}, '42')).toBe(true);
  });

  it('holds a file to its first and last release', () => {
    expect(inRelease({ since: 99 }, '98')).toBe(false);
    expect(inRelease({ since: 99 }, '99')).toBe(true);
    expect(inRelease({ until: 98 }, '98')).toBe(true);
    expect(inRelease({ until: 98 }, '99')).toBe(false);
    expect(inRelease({ since: 97, until: 98 }, '96')).toBe(false);
  });

  it('offers a bound file for no release it cannot read', () => {
    expect(inRelease({ since: 99 }, 'curator')).toBe(false);
  });
});
