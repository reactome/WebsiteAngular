# The clients' answers, from Java

interactor-core 1.1.5's per-resource clients applied by the deployed Java ContentService to micluster's scored clusters (spec 033 T010). Written on 28 Nov 2026 by `../ClientProbe.java`, compiled with `--release 11` and run on JDK 11 with the deployed service's jars. Each line is one cluster: `null`, or each side's accession and alias, the score as `Double.toString` writes it, and the evidences.

- **`recorded-<resource>-<accession>.txt`:** for T002's recorded MITAB in `../interactors-java/mitab/` (MINT and BioGRID).
- **`<resource>-<accession>.txt`, with `mitab/<resource>-<accession>.tsv.gz`:** one or two accessions from each other service that was active that day (ChEMBL, HPIDb, InnateDB, InnateDB-All, Reactome-FIs, IntAct and UniProt for the generic client). The first-author column of the MITAB is replaced by a placeholder. Nothing the clients read is changed.
- **`synthetic-<resource>.txt`, with `synthetic.tsv`:** a made-up MITAB for the clients whose services were inactive (BIND, Mentha, MatrixDB, GeneMANIA, ZINC), and for a name with no client of its own (DIP, which falls to the generic one). The lines are chosen to reach each client's alias, accession, score and evidence rules.
