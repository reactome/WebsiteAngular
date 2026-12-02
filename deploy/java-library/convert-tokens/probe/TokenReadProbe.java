import com.fasterxml.jackson.core.json.JsonWriteFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.googlecode.concurrenttrees.radix.RadixTree;
import org.reactome.server.interactors.model.CustomPsicquicResource;
import org.reactome.server.interactors.model.Interaction;
import org.reactome.server.interactors.model.InteractionDetails;
import org.reactome.server.interactors.tuple.custom.CustomResource;
import org.reactome.server.interactors.tuple.model.TupleResult;
import org.reactome.server.service.manager.CustomInteractorManager;
import org.reactome.server.service.utils.TupleManager;

import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.*;

/**
 * Java's own answer to a token read, for spec 033 T017's test store: for each token given, read from the folder
 * by content-service 7b9eceb's TupleManager, and for each identifier its upload holds (and two it does not),
 * CustomInteractorManager.getInteractionsByTokenAndProteins, as the token endpoint calls it. Each interaction as
 * the fields the answer writes: A's accession and alias, B's, the score (Double.toString) and the evidence; a
 * custom PSICQUIC service as its name and address. Written as ConvertTokensTest writes its own (Jackson's
 * pretty printer, non-ASCII escaped, a newline at the end) to the file named first (the service's log goes to
 * standard output): src/test/resources/convert-tokens/java-answers.json.
 *
 * <p>Compile and run on JDK 11 against the deployed ContentService's WEB-INF/classes and WEB-INF/lib:
 * {@code java -cp '<WEB-INF>/classes:<WEB-INF>/lib/*:.' TokenReadProbe <answers.json> <store> <token>...}, the store and tokens
 * being what {@code TokenCorpus} writes and prints. No request to any service; nothing is written to the store.
 */
public class TokenReadProbe {
    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        TupleManager tuples = new TupleManager();
        tuples.setPathDirectory(args[1]);
        CustomInteractorManager manager = new CustomInteractorManager();
        Field field = CustomInteractorManager.class.getDeclaredField("tupleManager");
        field.setAccessible(true);
        field.set(manager, tuples);

        Map<String, Object> answers = new LinkedHashMap<>();
        for (String token : Arrays.copyOfRange(args, 2, args.length)) {
            Object stored = tuples.readToken(token);
            if (stored instanceof CustomPsicquicResource) {
                CustomPsicquicResource service = (CustomPsicquicResource) stored;
                Map<String, String> registered = new LinkedHashMap<>();
                registered.put("name", service.getSummary().getName());
                registered.put("url", service.getUrl());
                answers.put(token, registered);
                continue;
            }
            Field tree = CustomResource.class.getDeclaredField("tree");
            tree.setAccessible(true);
            RadixTree<?> keys = (RadixTree<?>) tree.get(((TupleResult) stored).getCustomResource());
            List<String> accessions = new ArrayList<>();
            for (CharSequence key : keys.getKeysStartingWith("")) accessions.add(key.toString());
            accessions.add("P99999");
            accessions.add("p04637");
            Map<String, Object> byAccession = new LinkedHashMap<>();
            for (String accession : accessions) {
                List<Interaction> interactions = manager
                        .getInteractionsByTokenAndProteins(token, Collections.singleton(accession)).get(accession);
                List<List<Object>> rows = new ArrayList<>();
                for (Interaction i : interactions) {
                    List<Object> row = new ArrayList<>();
                    row.add(i.getInteractorA().getAcc());
                    row.add(i.getInteractorA().getAlias());
                    row.add(i.getInteractorB().getAcc());
                    row.add(i.getInteractorB().getAlias());
                    row.add(i.getIntactScore() == null ? null : i.getIntactScore().toString());
                    List<String> evidence = new ArrayList<>();
                    if (i.getInteractionDetailsList() != null)
                        for (InteractionDetails d : i.getInteractionDetailsList()) evidence.add(d.getInteractionAc());
                    row.add(evidence);
                    rows.add(row);
                }
                byAccession.put(accession, rows);
            }
            answers.put(token, byAccession);
        }
        String text = new ObjectMapper().writerWithDefaultPrettyPrinter().with(JsonWriteFeature.ESCAPE_NON_ASCII)
                .writeValueAsString(answers) + "\n";
        Files.write(Paths.get(args[0]), text.getBytes(StandardCharsets.UTF_8));
    }
}
