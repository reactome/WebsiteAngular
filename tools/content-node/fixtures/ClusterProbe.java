import psidev.psi.mi.tab.PsimiTabReader;
import psidev.psi.mi.tab.model.*;
import uk.ac.ebi.enfin.mi.cluster.*;
import uk.ac.ebi.enfin.mi.cluster.score.InteractionClusterScore;
import java.io.*;
import java.util.*;
import java.util.zip.GZIPInputStream;

/**
 * micluster 1.7.14's clusters of a MITAB file, as interactors-core builds them
 * (InteractionClusterImpl.prepareInteratorClusterScore): every cluster in the
 * map's own order, every field in its own order. Args: dbNames ("-" for none,
 * the summary path), then the MITAB file (.gz).
 */
public class ClusterProbe {
  public static void main(String[] a) throws Exception {
    List<BinaryInteraction> read = new ArrayList<>();
    try (InputStream in = new GZIPInputStream(new FileInputStream(a[1]))) {
      read.addAll(new PsimiTabReader().read(in));
    }
    InteractionClusterScore ics = new InteractionClusterScore();
    ics.setBinaryInteractionIterator(read.iterator());
    if (!a[0].equals("-")) ics.setMappingIdDbNames(a[0]);
    ics.runService();
    Map<Integer, EncoreInteraction> clusters = ics.getInteractionMapping();
    for (Map.Entry<Integer, EncoreInteraction> e : clusters.entrySet()) {
      EncoreInteraction c = e.getValue();
      StringBuilder b = new StringBuilder();
      b.append(e.getKey()).append(" id=").append(c.getId());
      b.append(" A=").append(c.getInteractorA()).append(" B=").append(c.getInteractorB());
      b.append(" accsA=").append(c.getInteractorAccsA()).append(" accsB=").append(c.getInteractorAccsB());
      b.append(" otherA=").append(c.getOtherInteractorAccsA()).append(" otherB=").append(c.getOtherInteractorAccsB());
      b.append(" pubs=");
      for (CrossReference x : c.getPublicationIds()) b.append(x.getDatabase()).append(':').append(x.getIdentifier()).append(',');
      b.append(" expDb=").append(c.getExperimentToDatabase());
      b.append(" expPub=").append(c.getExperimentToPubmed());
      b.append(" pairs={");
      for (Map.Entry<MethodTypePair, List<String>> p : c.getMethodTypePairListMap().entrySet())
        b.append(p.getKey().getMethod()).append('|').append(p.getKey().getType()).append('=').append(p.getValue()).append(';');
      b.append("} distinct=").append(c.getDistinctPublications());
      b.append(" conf=");
      for (Confidence x : c.getConfidenceValues()) b.append(x.getType()).append(':').append(x.getValue()).append(',');
      System.out.println(b);
    }
  }
}
