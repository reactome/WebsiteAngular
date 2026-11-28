import psidev.psi.mi.tab.PsimiTabReader;
import psidev.psi.mi.tab.model.*;
import uk.ac.ebi.enfin.mi.cluster.*;
import uk.ac.ebi.enfin.mi.cluster.score.InteractionClusterScore;
import org.reactome.server.interactors.psicquic.PsicquicClient;
import org.reactome.server.interactors.psicquic.clients.ClientFactory;
import org.reactome.server.interactors.model.*;
import java.io.*;
import java.util.*;
import java.util.zip.GZIPInputStream;

/**
 * interactor-core 1.1.5's client for a resource, applied to each of
 * micluster's scored clusters of a MITAB file, as InteractionClusterImpl
 * does for details: per cluster, null, or each side's acc and alias, the
 * score and the evidences. Args: resource, MITAB file (.gz).
 */
public class ClientProbe {
  public static void main(String[] a) throws Exception {
    PsicquicClient client = ClientFactory.getClient(a[0]);
    List<BinaryInteraction> read = new ArrayList<>();
    try (InputStream in = new GZIPInputStream(new FileInputStream(a[1]))) { read.addAll(new PsimiTabReader().read(in)); }
    InteractionClusterScore ics = new InteractionClusterScore();
    ics.setBinaryInteractionIterator(read.iterator());
    ics.setMappingIdDbNames(client.getDatabaseNames());
    ics.runService();
    for (Map.Entry<Integer, EncoreInteraction> e : ics.getInteractionMapping().entrySet()) {
      Interaction i = client.getInteraction(e.getValue());
      if (i == null) { System.out.println(e.getKey() + " null"); continue; }
      StringBuilder ev = new StringBuilder();
      if (i.getInteractionDetailsList() != null) for (InteractionDetails d : i.getInteractionDetailsList()) ev.append(d.getInteractionAc()).append(',');
      System.out.println(e.getKey() + " A=" + i.getInteractorA().getAcc() + "|" + i.getInteractorA().getAlias()
        + " B=" + i.getInteractorB().getAcc() + "|" + i.getInteractorB().getAlias()
        + " score=" + i.getIntactScore() + " ev=" + ev);
    }
  }
}
