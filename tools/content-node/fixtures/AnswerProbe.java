import psidev.psi.mi.tab.PsimiTabReader;
import psidev.psi.mi.tab.model.*;
import uk.ac.ebi.enfin.mi.cluster.*;
import uk.ac.ebi.enfin.mi.cluster.score.InteractionClusterScore;
import org.reactome.server.interactors.psicquic.PsicquicClient;
import org.reactome.server.interactors.psicquic.clients.ClientFactory;
import org.reactome.server.interactors.psicquic.impl.InteractionClusterImpl;
import org.reactome.server.interactors.model.*;
import org.reactome.server.interactors.util.Toolbox;
import java.io.*;
import java.lang.reflect.Method;
import java.util.*;

/**
 * interactor-core's own details path for one accession, from a local MITAB
 * file instead of a fetch: getClusteredInteraction (by reflection), then
 * Toolbox.removeDuplicatedInteractor, sort, reverse. Args: resource, acc, file.
 */
public class AnswerProbe {
  public static void main(String[] a) throws Exception {
    PsicquicClient client = ClientFactory.getClient(a[0]);
    List<BinaryInteraction> read = new ArrayList<>(new PsimiTabReader().read(new FileInputStream(a[2])));
    InteractionClusterScore ics = new InteractionClusterScore();
    ics.setBinaryInteractionIterator(read.iterator());
    ics.setMappingIdDbNames(client.getDatabaseNames());
    ics.runService();
    Method m = InteractionClusterImpl.class.getDeclaredMethod("getClusteredInteraction", String.class, Map.class, InteractionClusterScore.class, PsicquicClient.class);
    m.setAccessible(true);
    @SuppressWarnings("unchecked")
    List<Interaction> list = (List<Interaction>) m.invoke(new InteractionClusterImpl(), a[1], ics.getInteractionMapping(), ics, client);
    list = Toolbox.removeDuplicatedInteractor(list);
    Collections.sort(list);
    Collections.reverse(list);
    for (Interaction i : list) {
      StringBuilder ev = new StringBuilder();
      for (InteractionDetails d : i.getInteractionDetailsList()) ev.append(d.getInteractionAc()).append(',');
      System.out.println(i.getInteractorB().getAcc() + " " + i.getIntactScore() + " ev=" + ev);
    }
  }
}
