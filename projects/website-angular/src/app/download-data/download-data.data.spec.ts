import { describe, expect, it } from 'vitest';
import { CURATOR_TOOL, DIAGRAM_DOWNLOADS, FUNCTIONAL_INTERACTIONS } from './download-data.data';

/**
 * The tools (the functional-interaction networks and the Curator Tool) are
 * fetched from the download site's tools/ folder, as the release files are from
 * its release folders. A link to reactome.org/download/tools is the old web
 * server's copy: it reaches the same files only where that host forwards
 * /download/, and from beta or a release server it goes to production.
 */
describe('Download Data tools', () => {
  const links = [
    ...FUNCTIONAL_INTERACTIONS.map((fi) => fi.url),
    ...CURATOR_TOOL.installers.map((installer) => installer.url),
  ];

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
 * and diagrams.svg.tgz keeps its name with the new drawings.
 */
describe('Download Data diagrams', () => {
  it('offer the SVG diagrams and no PNG archive', () => {
    const files = DIAGRAM_DOWNLOADS.map((item) => item.file);
    expect(files).toContain('diagrams.svg.tgz');
    expect(files).not.toContain('diagrams.png.tgz');
  });

  it("describe the SVG diagrams as the website's own drawings, one per human pathway", () => {
    const svg = DIAGRAM_DOWNLOADS.find((item) => item.file === 'diagrams.svg.tgz');
    expect(svg?.description).toMatch(/one SVG per human pathway/i);
    expect(svg?.description).toMatch(/\{stId\}\.svg/);
  });

  it('offer every figure of the book, with its manifest', () => {
    const figures = DIAGRAM_DOWNLOADS.find((item) => item.file === 'figures.svg.tgz');
    expect(figures?.description).toMatch(/figures\.jsonl/);
  });
});
