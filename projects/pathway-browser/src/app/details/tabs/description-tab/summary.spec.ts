import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstSentences, summaryOf } from './summary';

/**
 * The phone's summary (spec 034, T018), over the answers the e2e recordings
 * hold (release 98). Each is found by the request it answered, not by its file
 * name, which changes whenever a recording is made again.
 */
const HAR = join(__dirname, '../../../../../../../e2e/har');

type Recorded = Record<string, unknown>;

function isRecorded(value: unknown): value is Recorded {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/**
 * Every recorded request's path (its query left out: the same object is asked
 * for with different options), with the files its answers are in.
 */
function recordedFiles(): Map<string, Set<string>> {
  const files = new Map<string, Set<string>>();
  for (const name of readdirSync(HAR).filter((n) => n.endsWith('.har'))) {
    const har: unknown = JSON.parse(readFileSync(join(HAR, name), 'utf8'));
    const log = isRecorded(har) ? har['log'] : undefined;
    const entries = isRecorded(log) ? log['entries'] : undefined;
    if (!isList(entries)) continue;
    for (const entry of entries) {
      if (!isRecorded(entry) || !isRecorded(entry['request']) || !isRecorded(entry['response']))
        continue;
      const { url } = entry['request'];
      const { status, content } = entry['response'];
      const file = isRecorded(content) ? content['_file'] : undefined;
      if (typeof url === 'string' && status === 200 && typeof file === 'string') {
        const path = new URL(url).pathname.replace(/^\/ContentService/, '');
        files.set(path, (files.get(path) ?? new Set<string>()).add(file));
      }
    }
  }
  return files;
}

const files = recordedFiles();

/** The recorded answer to a ContentService request, by its path: one answer, however often asked. */
function answer(path: string): unknown {
  const [file, other] = files.get(path) ?? [];
  if (file === undefined) throw new Error(`no recording answers ${path}`);
  if (other !== undefined) throw new Error(`the recordings answer ${path} differently`);
  return JSON.parse(readFileSync(join(HAR, file), 'utf8'));
}

/** What summaryOf reads of a recorded object. */
function subject(value: unknown) {
  if (!isRecorded(value) || typeof value['schemaClass'] !== 'string')
    throw new Error('not a graph object');
  return {
    schemaClass: value['schemaClass'],
    comment: value['comment'],
    summation: value['summation'],
  };
}

const event = (stId: string) => subject(answer(`/data/query/enhanced/v2/${stId}`));

// The reference entities of the participants of R-HSA-8953897, TP53's among them.
const molecules = answer('/data/participants/R-HSA-8953897/referenceEntities');

function molecule(identifier: string) {
  const found = isList(molecules)
    ? molecules.find((m) => isRecorded(m) && m['identifier'] === identifier)
    : undefined;
  return subject(found);
}

/** The text of a recorded event's first summation. */
function firstSummationText({ summation }: ReturnType<typeof subject>): string {
  const [first] = isList(summation) ? summation : [];
  const text = isRecorded(first) ? first['text'] : undefined;
  if (typeof text !== 'string') throw new Error('no summation');
  return text;
}

/** A recorded comment line of that molecule. */
function commentOf(identifier: string, start: string): string {
  const { comment } = molecule(identifier);
  const line = isList(comment)
    ? comment.find((c) => typeof c === 'string' && c.startsWith(start))
    : undefined;
  if (typeof line !== 'string') throw new Error(`${identifier} has no ${start} line`);
  return line;
}

describe("a reference entity's summary: UniProt's function", () => {
  it("is TP53's first two sentences, without UniProt's references", () => {
    expect(summaryOf(molecule('P04637'))).toEqual({
      source: 'uniprot',
      text:
        'Multifunctional transcription factor that induces cell cycle arrest, DNA repair or ' +
        'apoptosis upon binding to its target DNA sequence. Acts as a tumor suppressor in many ' +
        'tumor types; induces growth arrest or apoptosis depending on the physiological ' +
        'circumstances and cell type.',
    });
  });

  it('leaves no space where a PubMed reference stood before the full stop', () => {
    expect(summaryOf(molecule('Q14872'))?.text).toBe(
      'Zinc-dependent transcriptional regulator of cellular adaption to conditions of exposure ' +
        'to heavy metals. Binds to metal responsive elements (MRE) in promoters and activates ' +
        'the transcription of metallothionein genes like metallothionein-2/MT2A.'
    );
  });

  it('takes out (By similarity) and keeps (Probable), which qualifies the claim', () => {
    expect(summaryOf(molecule('O15173'))?.text).toBe(
      'Required for the maintenance of uterine histoarchitecture and normal female ' +
        'reproductive lifespan. May serve as a universal non-classical progesterone receptor ' +
        'in the uterus (Probable).'
    );
  });

  it("takes out a reference to the entry's own list, (Ref.8)", () => {
    expect(summaryOf(molecule('P62945'))?.text).toBe(
      'Component of the small ribosomal subunit (Probable). The ribosome is a large ' +
        'ribonucleoprotein complex responsible for the synthesis of proteins in the cell.'
    );
  });

  it("reads an unreviewed entry's FUNCTION: line, its {ECO:…} tag and the stop after it gone", () => {
    expect(summaryOf(molecule('Q2F514'))?.text).toBe(
      'Multifunctional protein that may modulate protein degradation pathways, apoptosis, ' +
        'transcription, signal transduction, cell cycle progress, and genetic stability by ' +
        'directly or indirectly interacting with host factors.'
    );
  });

  it('does not end a sentence at "e.g." before a capital', () => {
    expect(summaryOf(molecule('O95817'))?.text).toBe(
      'Co-chaperone and adapter protein that connects different classes of molecular ' +
        'chaperones including heat shock proteins 70 (HSP70s), e.g. HSPA1A/HSP70 or ' +
        'HSPA8/HSC70, and small heat shock proteins (sHSPs), e.g. HSPB8. Acts as a ' +
        'nucleotide-exchange factor (NEF) promoting the release of ADP from HSP70s, thereby ' +
        'triggering client protein release.'
    );
  });

  it.each([
    ['P21291', 'Could play a role in neuronal development.'],
    [
      'Q16790',
      'Catalyzes the interconversion between carbon dioxide and water and the dissociated ions ' +
        'of carbonic acid (i.e. bicarbonate and hydrogen ions).',
    ],
    [
      'P04732',
      'Metallothioneins have a high content of cysteine residues that bind various heavy ' +
        'metals; these proteins are transcriptionally regulated by both heavy metals and ' +
        'glucocorticoids.',
    ],
  ])('gives all of a function that is one sentence (%s)', (identifier, text) => {
    expect(summaryOf(molecule(identifier))).toEqual({ source: 'uniprot', text });
  });

  it('gives plain text: an entity written in the line is decoded', () => {
    expect(summaryOf(molecule('Q13868'))?.text).toMatch(
      /^Non-catalytic component of the RNA exosome complex which has 3'->5' exoribonuclease activity/
    );
  });

  it("gives none for a molecule, which has no UniProt comment (ChEBI's zinc)", () => {
    expect(summaryOf(molecule('29105'))).toBeUndefined();
  });

  it('gives none, not an empty text, for a function that is all references', () => {
    // The evidence of two recorded lines, with the words it followed taken away.
    const pubMed = ' (PubMed:8065932).';
    const eco = ' {ECO:0000256|RuleBase:RU361181}.';
    expect(commentOf('Q14872', 'FUNCTION')).toContain(pubMed);
    expect(commentOf('Q2F514', 'FUNCTION')).toContain(eco);
    const reference = { schemaClass: 'ReferenceGeneProduct' };
    expect(summaryOf({ ...reference, comment: [`FUNCTION${pubMed}`] })).toBeUndefined();
    expect(summaryOf({ ...reference, comment: [`FUNCTION:${eco}`] })).toBeUndefined();
    expect(
      summaryOf({ ...reference, comment: [`FUNCTION (By similarity).${pubMed}`] })
    ).toBeUndefined();
  });

  it("reads only the FUNCTION line, not another of UniProt's", () => {
    const ptm = commentOf('P04637', 'PTM');
    expect(summaryOf({ schemaClass: 'ReferenceGeneProduct', comment: [ptm] })).toBeUndefined();
  });
});

describe("an event's summary: its summation", () => {
  it("is TP53's pathway's first two sentences", () => {
    expect(summaryOf(event('R-HSA-3700989'))).toEqual({
      source: 'reactome',
      text:
        'The tumor suppressor TP53 (encoded by the gene p53) is a transcription factor. Under ' +
        'stress conditions, it recognizes specific responsive DNA elements and thus regulates ' +
        'the transcription of many genes involved in a variety of cellular processes, such as ' +
        'cellular metabolism, survival, senescence, apoptosis and DNA damage response.',
    });
  });

  it('takes out the citations and keeps a bracket that is not one', () => {
    expect(summaryOf(subject(answer('/data/query/R-HSA-69891')))).toEqual({
      source: 'reactome',
      text:
        'Activated ATM phosphorylates CHEK2 (CHK2, Cds1) on threonine residue T68. The presence ' +
        'of BRCA1 and TP53BP1 positively regulates ATM-mediated phosphorylation of CHEK2.',
    });
  });

  it.each([
    // "(e.g., van Wijk and van Solinge 2005)"
    [
      'R-HSA-70171',
      'The reactions of glycolysis convert glucose 6-phosphate to pyruvate. The entire process is cytosolic.',
    ],
    // "(reviewed in Albrecht 2012, Gustafson and Partch 2015, Cox and Takahashi 2019)", then <br>
    [
      'R-HSA-9909396',
      'At the center of the mammalian circadian clock is a negative transcription-translation ' +
        'feedback loop (TTFL). In the morning, the BMAL1:CLOCK/NPAS2 heterodimer activates ' +
        'transcription of CRY1, CRY2, PER1, PER2, PER3 and many other circadian-regulated genes.',
    ],
    // "(oncosis) (Rello S et al. 2005; Galluzzi L et al. 2007; …)"
    [
      'R-HSA-5218859',
      'Necrosis has traditionally been considered as a passive, unregulated cell death. ' +
        'However, accumulating evidence suggests that necrosis, like apoptosis, can be executed ' +
        'by genetically controlled and highly regulated cellular process that is morphologically ' +
        'characterized by a loss of cell membrane integrity, intracellular organelles and/or the ' +
        'entire cell swelling (oncosis).',
    ],
    // "(Canman et al, 1998; Banin et al, 1998 and Khanna et al, 1998).  ATM …"
    [
      'R-HSA-69541',
      'Later studies pin-pointed that a single serine (Ser-15) was phosphorylated by ATM and ' +
        'phosphorylation of Ser-15 was rapidly-induced in IR-treated cells and this response was ' +
        'ATM-dependent. ATM also regulates the phosphorylation of p53 at other sites, especially ' +
        'Ser-20, by activating other serine/threonine kinases in response to IR.',
    ],
  ])('takes out citations of every form (%s)', (stId, text) => {
    expect(summaryOf(event(stId))).toEqual({ source: 'reactome', text });
  });

  it('leaves one space between sentences where the summation has two', () => {
    expect(summaryOf(event('R-HSA-9006934'))?.text).toBe(
      'Receptor tyrosine kinases (RTKs) are a major class of cell surface proteins involved in ' +
        'Signal Transduction. Human cells contain ~60 RTKs, grouped into 20 subfamilies based on ' +
        'their domain architecture.'
    );
  });

  it.each([
    // "concerned with <b><i>conjugation</i></b>, that is"
    ['R-HSA-156580', /concerned with conjugation, that is using/],
    // "known as the <b>cell cycle</b>. DNA replication"
    ['R-HSA-1640170', /collectively known as the cell cycle\. DNA replication/],
  ])('leaves no space where an inline tag stood (%s)', (stId, text) => {
    expect(summaryOf(event(stId))?.text).toMatch(text);
  });

  it.each([
    ['ALK is active (Zamo et al, 2002; Han et al, 2006a, b). Next one.', 'ALK is active.'],
    ['Signals spread (reviewed in Doe et al). Next one.', 'Signals spread.'],
  ])('takes out a citation that does not end in a year: %s', (text, first) => {
    expect(summaryOf({ schemaClass: 'Pathway', summation: [{ text }] })?.text).toBe(
      `${first} Next one.`
    );
  });

  it('keeps a residue in brackets, whose number can look like a year', () => {
    const text = 'ATM phosphorylates itself (Ser 1981). It then dissociates.';
    expect(summaryOf({ schemaClass: 'Pathway', summation: [{ text }] })?.text).toBe(text);
  });

  it('reads the text of a summation written in HTML paragraphs', () => {
    expect(summaryOf(subject(answer('/data/query/R-HSA-69620')))?.text).toBe(
      'A hallmark of the human cell cycle in normal somatic cells is its precision. This ' +
        'remarkable fidelity is achieved by a number of signal transduction pathways, known as ' +
        'checkpoints, which monitor cell cycle progression ensuring an interdependency of S ' +
        'phase and mitosis, the integrity of the genome and the fidelity of chromosome ' +
        'segregation.'
    );
  });

  it('gives none, not an empty text, for a summation that is all citations', () => {
    const text = firstSummationText(subject(answer('/data/query/R-HSA-69891')));
    const citation = /\([^()]*2000\)/.exec(text)?.[0];
    expect(citation).toBe('(Matsuoka et al. 2000, Melchionna et al. 2000)');
    expect(
      summaryOf({ schemaClass: 'Reaction', summation: [{ text: `${citation}.` }] })
    ).toBeUndefined();
  });

  it('gives none for an event without a summation, or anything else that has one', () => {
    expect(summaryOf({ schemaClass: 'Pathway' })).toBeUndefined();
    const { summation } = event('R-HSA-3700989');
    expect(summaryOf({ schemaClass: 'Complex', summation })).toBeUndefined();
  });
});

describe('where a sentence ends', () => {
  it("never inside a species' abbreviated name", () => {
    // R-HSA-69306's summation: "… those of S. cerevisiae, which …" is its seventh.
    const text = firstSummationText(event('R-HSA-69306'));
    expect(firstSentences(text, 7)).toMatch(
      /The best-defined eukaryotic origins are those of S\. cerevisiae, which have [^.]* proteins\.$/
    );
    for (const name of ['E. coli', 'S. cerevisiae', 'H. sapiens'])
      expect(firstSentences(`Studied in ${name} first. Then in mouse.`, 1)).toBe(
        `Studied in ${name} first.`
      );
  });

  it('not after "et al." or "i.e." before a capital', () => {
    expect(firstSentences('As in Doe et al. Figure two. Next.', 1)).toBe(
      'As in Doe et al. Figure two.'
    );
    expect(firstSentences('One form, i.e. ATP. Next.', 1)).toBe('One form, i.e. ATP.');
  });

  it('after a capitalised abbreviation that only looks like "cf." or "vs."', () => {
    expect(firstSentences('Mutations cause CF. Patients suffer. Third.', 2)).toBe(
      'Mutations cause CF. Patients suffer.'
    );
  });

  it('after a single capital letter that ends a sentence', () => {
    const ptm = commentOf('Q99878', 'PTM Glutamine');
    expect(firstSentences(ptm, 1)).toBe(
      'PTM Glutamine methylation at Gln-105 (H2AQ104me) by FBL is specifically dedicated to polymerase I.'
    );
  });

  it('gives the whole text when it has fewer sentences', () => {
    expect(firstSentences('Only one.', 2)).toBe('Only one.');
  });
});
