import com.fasterxml.jackson.core.json.JsonWriteFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.reactome.server.interactors.exception.CustomPsicquicInteractionClusterException;
import org.reactome.server.interactors.model.CustomPsicquicResource;
import org.reactome.server.interactors.service.PsicquicService;
import org.reactome.server.service.config.ObjectMapperConfig;
import org.reactome.server.service.controller.interactors.TokenController;
import org.reactome.server.service.exception.ErrorInfo;
import org.reactome.server.service.exception.TokenNotFoundException;
import org.reactome.server.service.manager.CustomInteractorManager;
import org.reactome.server.service.manager.InteractionManager;
import org.reactome.server.service.utils.TupleManager;
import org.springframework.http.HttpStatus;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.*;
import java.util.zip.GZIPInputStream;

/**
 * Java's own answer to a token read (POST /interactors/token/{token}), for spec 033 T022: the deployed
 * ContentService's TokenController, CustomInteractorManager and InteractionManager (content-service 7b9eceb,
 * interactor-core 1.1.5), called as Spring calls them, the answer written by the service's own ObjectMapper
 * (ObjectMapperConfig) and a failure by GlobalExceptionHandler's rule for it (toJsonResponse's ErrorInfo, with the
 * address the node spec sends from). No request reaches any running service.
 *
 * <p>Two stores are read:
 * <ul>
 * <li>the T017 test store TokenCorpus writes (each upload's tokens given on the command line), asked for the
 * request bodies below;</li>
 * <li>custom PSICQUIC services, registered here in a store of their own (CustomPsicquicResource, as
 * registryCustomPsicquic saves it) under fixed tokens, at stub MITAB servers this probe runs on 127.0.0.1: one
 * serving T002's recorded MINT answers (whose interactions pass and fail the 0.45 filter), and one for each way
 * a fetch fails. The stub's address is written as {stub}, and a port nothing listens on as {closed}, for the
 * spec to put its own in.</li>
 * </ul>
 *
 * <p>Compile and run on JDK 11 against the deployed ContentService's WEB-INF/classes and WEB-INF/lib, with every
 * address but 127.0.0.1 sent to a proxy that is not there, so the MI-score's ontology lookup fails at once
 * instead of asking EBI (the stubs' scores are their own intact-miscore, which that lookup does not change):
 * {@code java -Dhttp.proxyHost=127.0.0.1 -Dhttp.proxyPort=9 -Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=9
 * -cp '<WEB-INF>/classes:<WEB-INF>/lib/*' TokenAnswerProbe.java <answers.json> <corpus store> <mitab folder>
 * <tuple> <extended> <psimitab>}, the store and tokens being what TokenCorpus writes and prints, the MITAB
 * folder {@code interactors-java/mitab}. Written as custom-interactors-token-answers.json.
 */
public class TokenAnswerProbe {
    private static final String ADDRESS = "http://127.0.0.1:8080/ContentService/interactors/token/";
    private static final String GEORGIAN_FROM =
            "psi-mi:dlrb1_human(display_long)|uniprotkb:DYNLRB1(gene name)|psi-mi:DYNLRB1(display_short)";
    /** Q9NP97's other identifiers, which the generic client would take an alias from first. */
    private static final String GEORGIAN_IDS = "intact:EBI-372128|uniprotkb:Q5TC72|uniprotkb:Q96IV3|uniprotkb:Q9NQM2"
            + "|uniprotkb:B1AKR5|ensembl:ENSP00000349679.2";

    /** One request: the token as the path gives it (raw), and the body as the controller is handed it. */
    static final class Ask {
        final String what, store, token, body;

        Ask(String what, String store, String token, String body) {
            this.what = what;
            this.store = store;
            this.token = token;
            this.body = body;
        }
    }

    public static void main(String[] args) throws Exception {
        Path out = Paths.get(args[0]);
        String corpus = args[1];
        Path mitab = Paths.get(args[2]);
        String tuple = args[3], extended = args[4], psimitab = args[5];

        HttpServer stub = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        List<String> asked = Collections.synchronizedList(new ArrayList<>());
        stub.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getRawPath();
            asked.add(path);
            String[] parts = path.split("/", 3);
            String service = parts.length > 1 ? parts[1] : "";
            String acc = parts.length > 2 ? java.net.URLDecoder.decode(parts[2], "UTF-8") : "";
            int status = 200;
            byte[] body = new byte[0];
            switch (service) {
                case "mint":
                case "partial": {
                    Path file = mitab.resolve("mint-" + acc + ".tsv.gz");
                    if (service.equals("partial") && acc.equals("Q14204")) status = 500;
                    else if (Files.exists(file)) body = gunzip(file);
                    break;
                }
                case "fails":
                    status = 500;
                    break;
                case "missing":
                    status = 404;
                    break;
                case "unparsable":
                    body = "P04637\tQ14204\n".getBytes(StandardCharsets.UTF_8);
                    break;
                case "blank": {
                    byte[] lines = gunzip(mitab.resolve("mint-Q13409.tsv.gz"));
                    String text = new String(lines, StandardCharsets.UTF_8);
                    int first = text.indexOf('\n');
                    body = (text.substring(0, first + 1) + "\n" + text.substring(first + 1)).getBytes(StandardCharsets.UTF_8);
                    break;
                }
                case "georgian":
                    // An alias JDK 11 does not upper-case, where node's ICU would.
                    body = new String(gunzip(mitab.resolve("mint-Q13409.tsv.gz")), StandardCharsets.UTF_8)
                            .replace(GEORGIAN_FROM, "uniprotkb:\u10e5\u10d0\u10e0\u10d7(gene name)")
                            .replace(GEORGIAN_IDS, "intact:EBI-372128")
                            .getBytes(StandardCharsets.UTF_8);
                    break;
                case "refseq": {
                    // RefSeq identifiers alone, which the generic client clusters on and MINT's does not.
                    String line = new String(gunzip(mitab.resolve("mint-P04637.tsv.gz")), StandardCharsets.UTF_8)
                            .split("\n")[0];
                    String[] columns = line.split("\t", 5);
                    body = ("refseq:NP_000537\trefseq:NP_001119584\t-\t-\t" + columns[4] + "\n")
                            .getBytes(StandardCharsets.UTF_8);
                    break;
                }
                case "score":
                    body = new String(gunzip(mitab.resolve("mint-Q13409.tsv.gz")), StandardCharsets.UTF_8)
                            .replaceFirst("intact-miscore:0\\.35", "intact-miscore:0.5x")
                            .getBytes(StandardCharsets.UTF_8);
                    break;
                default:
                    status = 404;
            }
            exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
            if (body.length > 0) try (OutputStream os = exchange.getResponseBody()) {
                os.write(body);
            }
            exchange.close();
        });
        stub.start();
        String stubBase = "http://127.0.0.1:" + stub.getAddress().getPort();
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }
        String closedBase = "http://127.0.0.1:" + closedPort;

        Path services = Files.createTempDirectory("token-answer-probe-");
        TupleManager serviceStore = tupleManager(services.toString());
        Map<String, String> registered = new LinkedHashMap<>();
        registered.put("PSI-101", stubBase + "/mint/");
        registered.put("PSI-102", stubBase + "/fails/");
        registered.put("PSI-103", stubBase + "/missing/");
        registered.put("PSI-104", stubBase + "/unparsable/");
        registered.put("PSI-105", stubBase + "/blank/");
        registered.put("PSI-106", stubBase + "/score/");
        registered.put("PSI-107", stubBase + "/partial/");
        registered.put("PSI-108", closedBase + "/mint/");
        registered.put("PSI-109", stubBase + "/georgian/");
        registered.put("PSI-110", stubBase + "/refseq/");
        for (Map.Entry<String, String> e : registered.entrySet())
            serviceStore.saveToken(e.getKey(), new CustomPsicquicResource("placeholder", e.getValue(), e.getKey()));

        String three = "P04637,Q14204,Q13409";
        List<Ask> asks = new ArrayList<>(List.of(
                new Ask("an upload's three accessions", corpus, tuple, three),
                new Ask("split on each separator, trimmed, repeated and empty ones", corpus, tuple,
                        " Q13409 ;\tP04637\n\nQ14204,,P04637 ,P99999,"),
                new Ask("an accession in another case: none", corpus, tuple, "p04637"),
                new Ask("an upload with aliases, evidence and every kind of score", corpus, extended,
                        "P04637,Q14204,Ünïcödé-ß,TIEA1,O14576"),
                new Ask("a partner whose accession is \"-\": Java's NullPointerException", corpus, extended, "Q13409"),
                new Ask("the accession \"-\" itself, its partner on side B", corpus, extended, "-"),
                new Ask("an accession stored with quotes", corpus, extended, "\"Q96FJ2\""),
                new Ask("the same without them: an alias only", corpus, extended, "Q96FJ2"),
                new Ask("by alias: none", corpus, extended, "TP53"),
                new Ask("a PSI-MITAB upload", corpus, psimitab, three),
                new Ask("an unknown token", corpus, "00000000000000000000000000000000", three),
                new Ask("a token of neither form", corpus, "abc", three),
                new Ask("a custom PSICQUIC service", services.toString(), "PSI-101", three),
                new Ask("a custom PSICQUIC service, an accession it has nothing for", services.toString(), "PSI-101", "P99999"),
                new Ask("a custom PSICQUIC service, an accession to encode", services.toString(), "PSI-101", "a b/c+é"),
                new Ask("a custom PSICQUIC service answering 500", services.toString(), "PSI-102", three),
                new Ask("a custom PSICQUIC service answering 404", services.toString(), "PSI-103", three),
                new Ask("a custom PSICQUIC service answering what is not MITAB", services.toString(), "PSI-104", "P04637"),
                new Ask("a custom PSICQUIC service answering a blank line", services.toString(), "PSI-105", "P04637"),
                new Ask("a custom PSICQUIC service answering a score that is not a number", services.toString(), "PSI-106", "P04637"),
                new Ask("a custom PSICQUIC service failing for one accession of three", services.toString(), "PSI-107", three),
                new Ask("a custom PSICQUIC service nothing listens at", services.toString(), "PSI-108", "P04637"),
                new Ask("a custom PSICQUIC service's Georgian alias, as JDK 11 upper-cases it", services.toString(),
                        "PSI-109", "Q13409"),
                new Ask("a custom PSICQUIC service's RefSeq identifiers, clustered by the generic client",
                        services.toString(), "PSI-110", "NP_000537")));
        // The corpus's identifiers that name no "-" partner, all in one request (Q13409 names one).
        asks.add(new Ask("every identifier of the extended upload but Q13409", corpus, extended,
                String.join(",", List.of("P04637", "TP53", "Q14204", "DYNC1H1", "DYNC1H1-ALT", "P53-ALT", "O14576",
                        "DYNC1I1", "TIEA1", "TIEA52", "P63167", "DYNLL1", "Q15700", "DLG2", "P62979", "RPS27A", "P0CG48",
                        "UBC", "Q9Y6K9", "IKBKG", "P46108", "CRK", "P68104", "EEF1A1", "Q9H0H5", "RACGAP1", "Ünïcödé-ß",
                        "名前", "Q-😀", "al\"ias\\", "O43237", "dync1li2", "Q9NP97", "Q8TF09", "q8tf09", "\"Q96FJ2\"",
                        "\"dynll2\"", "-", "\"P61981\"", "DYNC1I2", "O60331", "ა", "Q9UBP0", "\"\"", "O60334",
                        "Q9UBP3", "P99999"))));
        asks.add(new Ask("a Georgian alias, as JDK 11 upper-cases it, and an alias of quotes alone", corpus, extended,
                "O60331,Q9UBP0"));
        asks.add(new Ask("evidence of two databases, in the order JDK 11's upper case gives them", corpus, extended,
                "O60334"));
        asks.add(new Ask("aliases trimmed as String.trim trims them", corpus, extended, "O60335,Q9UBP4"));
        asks.add(new Ask("aliases that are the accession", corpus, extended, "O60336,Q9UBP5"));
        asks.add(new Ask("0.0 above -0.0", corpus, extended, "ZERO"));
        asks.add(new Ask("ties in the order of the token read's second set", corpus, extended, "TIEX"));
        asks.add(new Ask("evidence \"id#\": an ArrayIndexOutOfBoundsException", corpus, extended, "Q9UBP1"));
        asks.add(new Ask("evidence \"id##db\": a NullPointerException", corpus, extended, "O60333"));

        ObjectMapper answerWriter = new ObjectMapperConfig().defaultObjectMapper();
        List<Map<String, Object>> answers = new ArrayList<>();
        for (Ask ask : asks) {
            TokenController controller = controller(tupleManager(ask.store));
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("what", ask.what);
            row.put("token", ask.token);
            row.put("body", ask.body);
            asked.clear();
            try {
                Object answer = controller.getInteractors(ask.token, ask.body);
                row.put("status", 200);
                // As Spring writes it: Jackson's UTF-8 generator, straight to bytes.
                row.put("answer", new String(answerWriter.writeValueAsBytes(answer), StandardCharsets.UTF_8));
            } catch (Exception e) {
                HttpStatus status = HttpStatus.INTERNAL_SERVER_ERROR;
                String message;
                if (e instanceof TokenNotFoundException) {
                    status = HttpStatus.NOT_FOUND;
                    message = e.getMessage();
                } else if (e instanceof CustomPsicquicInteractionClusterException) {
                    message = "Error querying your PSICQUIC Resource: " + e.getMessage();
                } else if (e instanceof NullPointerException) {
                    message = "Something unexpected happened and the error has been reported.";
                } else {
                    // IllegalArgumentException's handler and the unclassified one both answer the message.
                    message = e.getMessage();
                }
                row.put("status", status.value());
                row.put("exception", e.getClass().getName());
                row.put("answer", new ObjectMapper().writeValueAsString(
                        new ErrorInfo(status, new StringBuffer(ADDRESS + ask.token), message)));
            }
            List<String> fetched = new ArrayList<>(asked);
            if (!fetched.isEmpty()) row.put("fetched", fetched);
            answers.add(row);
        }
        stub.stop(0);
        // The services' store was this run's own.
        try (java.util.stream.Stream<Path> files = Files.walk(services)) {
            files.sorted(Comparator.reverseOrder()).forEach(file -> file.toFile().delete());
        }

        String text = new ObjectMapper().writerWithDefaultPrettyPrinter().with(JsonWriteFeature.ESCAPE_NON_ASCII)
                .writeValueAsString(answers) + "\n";
        text = text.replace(stubBase, "{stub}").replace(closedBase, "{closed}");
        Files.write(out, text.getBytes(StandardCharsets.UTF_8));
    }

    private static TupleManager tupleManager(String folder) {
        TupleManager tuples = new TupleManager();
        tuples.setPathDirectory(folder);
        return tuples;
    }

    private static TokenController controller(TupleManager tuples) throws ReflectiveOperationException {
        CustomInteractorManager manager = new CustomInteractorManager();
        set(manager, "tupleManager", tuples);
        set(manager, "psicquicService", new PsicquicService());
        TokenController controller = new TokenController();
        controller.customInteractionManager = manager;
        controller.interactionManager = new InteractionManager();
        return controller;
    }

    private static void set(Object target, String name, Object value) throws ReflectiveOperationException {
        Field field = target.getClass().getDeclaredField(name);
        field.setAccessible(true);
        field.set(target, value);
    }

    private static byte[] gunzip(Path file) throws IOException {
        try (InputStream in = new GZIPInputStream(Files.newInputStream(file))) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            in.transferTo(bytes);
            return bytes.toByteArray();
        }
    }
}
