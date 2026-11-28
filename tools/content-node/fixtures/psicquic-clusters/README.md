# Java's clusters of the recorded MITAB

micluster 1.7.14's clusters, as the deployed Java ContentService makes them, for each MITAB answer in `../interactors-java/mitab/` (spec 033 T008): `<resource>-<accession>.details.txt.gz` with that resource's client's database list, and `.summary.txt.gz` with none (micluster's default, uniprotkb and chebi).

Written on 28 Nov 2026 by `../ClusterProbe.java`, compiled with `--release 11` and run on JDK 11 with the deployed service's jars on the class path, then reduced:

- `A=` and `B=` are left out. They come from a getter that uses a built-in database list, and no answer reads them.
- The `miscore` confidence that scoring adds to each cluster is left out. The score is T009's.

One cluster per line, in Java's order, each map as Java's `toString` lists it. `psicquic-cluster.spec.ts` writes the port's clusters the same way and compares them line for line.
