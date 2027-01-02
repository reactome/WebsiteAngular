import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.objenesis.ObjenesisStd;
import org.reactome.server.analysis.core.data.AnalysisData;
import org.reactome.server.analysis.core.model.AnalysisIdentifier;
import org.reactome.server.analysis.core.model.AnalysisReaction;
import org.reactome.server.analysis.core.model.AnalysisType;
import org.reactome.server.analysis.core.model.DatabaseInfo;
import org.reactome.server.analysis.core.model.PathwayNodeData;
import org.reactome.server.analysis.core.model.identifier.InteractorIdentifier;
import org.reactome.server.analysis.core.model.identifier.MainIdentifier;
import org.reactome.server.analysis.core.model.identifier.OtherIdentifier;
import org.reactome.server.analysis.core.model.resource.MainResource;
import org.reactome.server.analysis.core.model.resource.ResourceFactory;
import org.reactome.server.analysis.core.result.AnalysisStoredResult;
import org.reactome.server.analysis.core.result.PathwayNodeSummary;
import org.reactome.server.analysis.core.result.model.AnalysisSummary;
import org.reactome.server.analysis.core.result.external.ExternalAnalysisResult;
import org.reactome.server.analysis.core.result.external.ExternalPathwayNodeSummary;
import org.reactome.server.analysis.core.result.external.ExternalStatistics;
import org.reactome.server.analysis.core.result.utils.ExternalAnalysisResultCheck;
import org.reactome.server.analysis.core.result.utils.ResultDataUtils;
import org.reactome.server.analysis.service.helper.DownloadHelper;

import java.io.File;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Map;

/**
 * What the AnalysisService's result downloads write, for spec 040 T041b's fixture
 * (tools/analysis-node/fixtures/result-json-jdk11.json): a JSON file given (an imported result,
 * java-probes/download-cases.ts) made an AnalysisStoredResult as AnalysisHelper's import makes it
 * (InputUtils' plain {@code new ObjectMapper()} binding ExternalAnalysisResult, the server set,
 * {@code new AnalysisStoredResult(token, result)}), saved and read back by ResultDataUtils (Kryo),
 * then, each from a result read back afresh, as DownloadController (analysis-service 9b147e1)
 * answers it:
 *
 * - {@code result.json}: operation 37, {@code new ExternalAnalysisResult(result, 99,
 *   importableOnly)} written by the service's MappingJackson2HttpMessageConverter, whose mapper is
 *   WebConfig's {@code new ObjectMapper()} with {@code NON_NULL} (Spring writes it with Jackson's
 *   UTF-8 generator, as {@code writeValueAsBytes} does), read as UTF-8;
 *   {@code result.json?importableOnly=true} the same with {@code true};
 * - {@code result.json.gz}: operation 38, DownloadHelper.getExternalResultsGZIP's file, as
 *   base64 (its plain mapper's String, {@code getBytes()} in the default charset, through
 *   GZIPOutputStream).
 *
 * The second argument, if any, makes a variant of the case: {@code server-null}, the import's
 * server null (which {@code getServerName} gives for a URL it cannot read); {@code comparison},
 * the stored summary a species comparison's as AnalysisHelper makes it ({@code new
 * AnalysisSummary(token, null, false, null, SPECIES_COMPARISON, 48892L, server, true)}) and its
 * warnings null, as a comparison's UserData has none; {@code aux}, the {@code interactors} case
 * given, through PathwayNodeData's public methods, what an analysis finds through an auxiliary
 * resource (ResourceFactory.getResource("EMBL")): an entity, an interactor and reactions in its
 * first pathway (and its importable TOTAL an FDR of its own, 0.125, and EMBL a counter with a
 * p-value), the second pathway's TOTAL a null p-value, and a pathway of its own found through it
 * alone (auxOnly), before it is saved.
 *
 * Compile analysis-core 74e3ffe's src/main/java and analysis-service 9b147e1's
 * helper/DownloadHelper.java unchanged, then this, with JDK 17's {@code javac --release 11}
 * against the AnalysisService's dependencies with jackson-databind 2.13.4.2, jackson-core and
 * jackson-annotations 2.13.4 first on the class path (as DownloadProbe.java); run on JDK 11 with
 * UTF-8 the default charset: {@code java -Dfile.encoding=UTF-8 -cp '<classes>:<jars>' ResultJsonProbe
 * <file.json> [variant]}, one case a JVM. One JSON line on standard output, every non-ASCII
 * character escaped. No request to any service; the files are written to a temporary folder and
 * deleted.
 */
public class ResultJsonProbe {
    static final ObjectMapper READ = new ObjectMapper();
    static final ObjectMapper SPRING = new ObjectMapper().setSerializationInclusion(JsonInclude.Include.NON_NULL);
    static final ObjectMapper WRITE = new ObjectMapper();

    interface Download {
        String run(AnalysisStoredResult result) throws Exception;
    }

    public static void main(String[] args) throws Exception {
        Class<?> dc = Class.forName("org.reactome.server.analysis.core.model.DataContainer");
        Object container = new ObjenesisStd().newInstance(dc);
        for (Field f : dc.getDeclaredFields()) if (f.getType() == DatabaseInfo.class) { f.setAccessible(true); f.set(container, new DatabaseInfo("reactome", 99, 1L)); }
        Field cf = AnalysisData.class.getDeclaredField("container"); cf.setAccessible(true); cf.set(null, container);
        ExternalAnalysisResultCheck check = new ExternalAnalysisResultCheck();
        check.setAnalysisData(new AnalysisData());
        File folder = Files.createTempDirectory("results").toFile();
        new DownloadHelper().setPath(folder.getPath());

        File file = new File(args[0]);
        String variant = args.length > 1 ? args[1] : "";
        ObjectNode out = WRITE.createObjectNode();
        out.put("case", file.getName().replaceAll("\\.json$", "") + (variant.isEmpty() ? "" : "/" + variant));
        String json = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
        ExternalAnalysisResult external = READ.readValue(json, ExternalAnalysisResult.class);
        out.set("messages", WRITE.valueToTree(check.isValid(external)));
        external.getSummary().setServer(variant.equals("server-null") ? null : "http://localhost");
        AnalysisStoredResult stored = new AnalysisStoredResult("TOKEN", external);
        if (variant.equals("comparison")) {
            stored.setSummary(new AnalysisSummary("TOKEN", null, false, null, AnalysisType.SPECIES_COMPARISON, 48892L, "http://localhost", true));
            Field w = AnalysisStoredResult.class.getDeclaredField("warnings"); w.setAccessible(true); w.set(stored, null);
        }
        if (variant.equals("aux")) {
            aux(stored.getPathways().get(0).getData());
            withoutTotalPValue(stored.getPathways().get(1).getData());
            stored.getPathways().add(auxOnly());
        }
        File saved = new File(folder, "result.bin");
        ResultDataUtils.kryoSerialisation(stored, saved.getPath());

        record(out, "result.json", saved, r -> utf8(SPRING.writeValueAsBytes(new ExternalAnalysisResult(r, 99, false))));
        record(out, "result.json?importableOnly=true", saved, r -> utf8(SPRING.writeValueAsBytes(new ExternalAnalysisResult(r, 99, true))));
        record(out, "result.json.gz", saved, r -> {
            File written = DownloadHelper.getExternalResultsGZIP("result", new ExternalAnalysisResult(r, 99)).getFile();
            byte[] bytes = Files.readAllBytes(written.toPath());
            written.delete();
            return Base64.getEncoder().encodeToString(bytes);
        });
        System.out.println(WRITE.writer().with(JsonGenerator.Feature.ESCAPE_NON_ASCII).writeValueAsString(out));
        for (File f : folder.listFiles()) f.delete();
        folder.delete();
    }

    /** What an analysis finds through EMBL, an auxiliary resource, added as the analysis adds it. */
    static void aux(PathwayNodeData data) throws Exception {
        MainResource embl = (MainResource) ResourceFactory.getResource("EMBL");
        AnalysisIdentifier x1 = new AnalysisIdentifier("X1", List.of());
        MainIdentifier main = new MainIdentifier(embl, new AnalysisIdentifier("EMBL1", List.of()));
        data.addEntity(new OtherIdentifier(embl, x1), main);
        data.addInteractors(main, new InteractorIdentifier(new AnalysisIdentifier("I4", List.of()), "Q14"));
        data.addReactions(embl, new HashSet<>(Arrays.asList(new AnalysisReaction(61L, "R-HSA-61"), new AnalysisReaction(63L, "R-HSA-63"))));
        // The importable TOTAL's own FDR, as an analysis's differs from the TOTAL's.
        data.setEntitiesFDR(true, 0.125);
        // EMBL's own counter, with a p-value, as an analysis gives an auxiliary resource it
        // found something in (entitiesResult, filled by setCounters; put here by reflection).
        ExternalStatistics statistics = READ.readValue("{\"resource\":\"EMBL\",\"entitiesCount\":7,"
                + "\"entitiesFound\":1,\"entitiesRatio\":0.75,\"entitiesPValue\":0.05,\"entitiesFDR\":0.06,"
                + "\"interactorsCount\":2,\"interactorsFound\":1,\"interactorsRatio\":0.5,\"entitiesAndInteractorsCount\":9,"
                + "\"entitiesAndInteractorsFound\":2,\"reactionsCount\":4,\"reactionsFound\":2,\"reactionsRatio\":0.125,\"exp\":[]}",
                ExternalStatistics.class);
        Class<?> counter = Class.forName("org.reactome.server.analysis.core.model.PathwayNodeData$Counter");
        Constructor<?> make = counter.getDeclaredConstructor(PathwayNodeData.class, ExternalStatistics.class);
        make.setAccessible(true);
        Field results = PathwayNodeData.class.getDeclaredField("entitiesResult");
        results.setAccessible(true);
        @SuppressWarnings("unchecked")
        Map<MainResource, Object> byResource = (Map<MainResource, Object>) results.get(data);
        byResource.put(embl, make.newInstance(data, statistics));
    }

    /** The TOTAL's p-value null (an analysis's combinedResult where nothing was counted), by reflection. */
    static void withoutTotalPValue(PathwayNodeData data) throws Exception {
        Field combined = PathwayNodeData.class.getDeclaredField("combinedResult");
        combined.setAccessible(true);
        Object counter = combined.get(data);
        Field pValue = counter.getClass().getDeclaredField("entitiesPValue");
        pValue.setAccessible(true);
        pValue.set(counter, null);
    }

    /**
     * A pathway (R-HSA-650) whose entities an analysis found through EMBL alone: the file's
     * pathway with no entity, then X2, Zq, BB, m7, Aa, kz, Q7, T5, r2 and w0, each mapped to EMBL-{id}, added as the
     * analysis adds them.
     */
    static PathwayNodeSummary auxOnly() throws Exception {
        String json = "{\"stId\":\"R-HSA-650\",\"dbId\":650,\"name\":\"Pathway R-HSA-650\","
                + "\"species\":{\"speciesID\":48887,\"taxID\":\"9606\",\"name\":\"Homo sapiens\"},\"llp\":true,\"inDisease\":false,"
                + "\"data\":{\"entities\":[],\"interactors\":[],\"reactions\":[],\"statistics\":[{\"resource\":\"TOTAL\","
                + "\"entitiesCount\":5,\"entitiesFound\":1,\"entitiesRatio\":0.5,\"entitiesPValue\":0.04,\"entitiesFDR\":0.02,"
                + "\"interactorsCount\":0,\"interactorsFound\":0,\"interactorsRatio\":0.0,\"entitiesAndInteractorsCount\":5,"
                + "\"entitiesAndInteractorsFound\":1,\"reactionsCount\":3,\"reactionsFound\":0,\"reactionsRatio\":0.25,\"exp\":[]}]}}";
        PathwayNodeSummary pathway = new PathwayNodeSummary(READ.readValue(json, ExternalPathwayNodeSummary.class));
        MainResource embl = (MainResource) ResourceFactory.getResource("EMBL");
        // X2, then identifiers whose hashes order them otherwise (Aa and BB share one).
        for (String id : List.of("X2", "Zq", "BB", "m7", "Aa", "kz", "Q7", "T5", "r2", "w0"))
            pathway.getData().addEntity(new OtherIdentifier(embl, new AnalysisIdentifier(id, List.of())),
                    new MainIdentifier(embl, new AnalysisIdentifier("EMBL-" + id, List.of())));
        return pathway;
    }

    /** UTF-8 bytes as text; the generator escapes every surrogate, so the text gives the bytes back. */
    static String utf8(byte[] bytes) {
        String text = new String(bytes, StandardCharsets.UTF_8);
        if (!Arrays.equals(text.getBytes(StandardCharsets.UTF_8), bytes)) throw new IllegalStateException("not UTF-8");
        return text;
    }

    static void record(ObjectNode out, String name, File saved, Download download) {
        try {
            out.put(name, download.run(ResultDataUtils.getAnalysisResult(saved.getPath())));
        } catch (Exception e) {
            String m = e.getMessage();
            out.put(name, "thrown: " + e.getClass().getSimpleName() + (m == null ? "" : ": " + m.split("\n")[0]));
        }
    }
}
