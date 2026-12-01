/**
 * After the release's featured pathway, a few of the top-level human pathways,
 * each drawn as an Enhanced High-Level Diagram: the content service's
 * `/data/pathways/top/9606` has `hasEHLD: true` for all of them (V98), and
 * its picture export draws the EHLD. Chosen to differ from each other at a
 * glance: a cell, an immune response, a metabolic map, a cycle, a helix, a
 * vessel and a synapse. A release that drops one's EHLD is caught by
 * e2e/release/home-carousel.spec.ts, which
 * reads this list: nothing here but the list, so it loads under Node.
 */
export const ILLUSTRATED: readonly { stId: string; name: string }[] = [
  { stId: 'R-HSA-162582', name: 'Signal Transduction' },
  { stId: 'R-HSA-168256', name: 'Immune System' },
  { stId: 'R-HSA-1430728', name: 'Metabolism' },
  { stId: 'R-HSA-1640170', name: 'Cell Cycle' },
  { stId: 'R-HSA-73894', name: 'DNA Repair' },
  { stId: 'R-HSA-109582', name: 'Hemostasis' },
  { stId: 'R-HSA-112316', name: 'Neuronal System' },
];
