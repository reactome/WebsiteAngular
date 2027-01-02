import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.objenesis.ObjenesisStd;
import org.reactome.server.analysis.core.data.AnalysisData;
import org.reactome.server.analysis.core.model.DatabaseInfo;
import org.reactome.server.analysis.core.result.AnalysisStoredResult;
import org.reactome.server.analysis.core.result.PathwayNodeSummary;
import org.reactome.server.analysis.core.result.external.ExternalAnalysisResult;
import org.reactome.server.analysis.core.result.utils.ExternalAnalysisResultCheck;
import org.reactome.server.analysis.core.result.utils.ResultDataUtils;

import java.io.File;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;

/**
 * What analysis-core makes of an imported result, for spec 040 T039's fixtures
 * (tools/analysis-node/fixtures/import-jackson-jdk11.json and import-jdk11.json): for each JSON
 * file given, as AnalysisHelper.getAnalysisStoredResult(String) (analysis-service 9b147e1) runs it,
 *
 * - InputUtils' mapper, a plain {@code new ObjectMapper()} binding ExternalAnalysisResult: {@code parse}
 *   is "ok" or the exception's class and message's first line, and {@code read} the bound object
 *   written back;
 * - ExternalAnalysisResultCheck.isValid: {@code messages}, or the exception it throws. Its
 *   AnalysisData's static container is set by reflection to a DatabaseInfo of version 99, the one
 *   piece that is not analysis-core's own;
 * - then new AnalysisStoredResult(token, result), saved and read back by ResultDataUtils (Kryo), and
 *   the token operations' reads, written with NON_NULL as the service's Jackson writes them
 *   (spring.jackson.default-property-inclusion=non_null): {@code summary}, and {@code rN} operation N;
 *   {@code summaryText} and {@code r21Text} the summary and operation 21's answer as the UTF-8
 *   generator Spring's converter uses writes them (every surrogate escaped).
 *
 * One JSON line per file on standard output (the services' logs go to standard error), every
 * non-ASCII character escaped, so a lone surrogate in the file's text is kept.
 *
 * <p>Compile analysis-core 74e3ffe's src/main/java unchanged, then this, with JDK 17's
 * {@code javac --release 11} against the AnalysisService's dependencies (its built WEB-INF/lib) with
 * jackson-databind 2.13.4.2, jackson-core and jackson-annotations 2.13.4 first on the class path; run
 * on JDK 11: {@code java -cp '<classes>:<jackson jars>:<WEB-INF/lib>/*:.' ImportProbe <file.json>...}.
 * No request to any service; a result is saved to a temporary file and deleted.
 *
 * <p>A WEB-INF built at these commits is the one in T005a's image, at
 * /usr/local/tomcat/webapps/AnalysisService (deploy/analysis/Dockerfile, at its default commits:
 * analysis-service 9b147e1, analysis-core 74e3ffe), less Aspose.Slides, which the image removes
 * and no class these programs run uses.
 */
public class ImportProbe {
    static final ObjectMapper READ = new ObjectMapper();
    static final ObjectMapper WRITE = new ObjectMapper().setSerializationInclusion(JsonInclude.Include.NON_NULL);

    /**
     * A line on standard output, every non-ASCII character escaped (a backslash-u escape), so a lone
     * surrogate reaches the fixture as it is: System.out would write it '?'.
     */
    static void emit(ObjectNode out) throws Exception {
        System.out.println(WRITE.writer().with(JsonGenerator.Feature.ESCAPE_NON_ASCII).writeValueAsString(out));
    }

    /** A value as Spring's converter writes an answer: Jackson's UTF-8 generator's bytes, as text. */
    static String written(Object value) throws Exception {
        return new String(WRITE.writeValueAsBytes(value), StandardCharsets.UTF_8);
    }

    static String thrown(Throwable e) {
        String m = e.getMessage();
        return e.getClass().getSimpleName() + (m == null ? "" : ": " + m.split("\n")[0]);
    }

    public static void main(String[] args) throws Exception {
        // AnalysisData's static container, with DatabaseInfo version 99 (the data the check is given).
        Class<?> dc = Class.forName("org.reactome.server.analysis.core.model.DataContainer");
        Object container = new ObjenesisStd().newInstance(dc);
        for (Field f : dc.getDeclaredFields()) if (f.getType() == DatabaseInfo.class) { f.setAccessible(true); f.set(container, new DatabaseInfo("reactome", 99, 1L)); }
        Field cf = AnalysisData.class.getDeclaredField("container"); cf.setAccessible(true); cf.set(null, container);
        ExternalAnalysisResultCheck check = new ExternalAnalysisResultCheck();
        check.setAnalysisData(new AnalysisData());

        for (String path : args) {
            ObjectNode out = WRITE.createObjectNode();
            out.put("case", new File(path).getName());
            String json = new String(Files.readAllBytes(new File(path).toPath()), StandardCharsets.UTF_8);
            ExternalAnalysisResult result;
            try {
                result = READ.readValue(json, ExternalAnalysisResult.class);
                out.put("parse", "ok");
            } catch (java.io.IOException e) {
                out.put("parse", thrown(e));
                emit(out);
                continue;
            }
            try {
                out.set("read", WRITE.valueToTree(result));
            } catch (Exception e) {
                out.put("read", thrown(e));
            }
            List<String> messages;
            try {
                messages = check.isValid(result);
                out.set("messages", WRITE.valueToTree(messages));
            } catch (Exception e) {
                out.put("messages", thrown(e));
                emit(out);
                continue;
            }
            if (!messages.isEmpty()) { emit(out); continue; }
            AnalysisStoredResult asr;
            try {
                result.getSummary().setServer("http://localhost");
                asr = new AnalysisStoredResult("TOKEN", result);
                out.put("construct", "ok");
            } catch (Exception e) {
                out.put("construct", thrown(e));
                emit(out);
                continue;
            }
            out.set("summary", WRITE.valueToTree(asr.getSummary()));
            out.put("summaryText", written(asr.getSummary()));
            File saved = File.createTempFile("import", ".bin");
            ResultDataUtils.kryoSerialisation(asr, saved.getPath());
            List<String> stIds = new ArrayList<>();
            for (PathwayNodeSummary p : ResultDataUtils.getAnalysisResult(saved.getPath()).getPathways()) stIds.add(p.getStId());
            try {
                AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                Object r21 = r.filterPathways(null, "TOTAL", 1d, r.getSummary().isIncludeDisease(), null, null, false).getResultSummary(null, "ASC", "TOTAL", null, null, false);
                out.set("r21", WRITE.valueToTree(r21));
                out.put("r21Text", written(r21));
            } catch (Exception e) { out.put("r21", thrown(e)); }
            try {
                AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                out.set("r21-importable", WRITE.valueToTree(r.filterPathways(null, "TOTAL", 1d, r.getSummary().isIncludeDisease(), null, null, true).getResultSummary(null, "ASC", "TOTAL", null, null, true)));
            } catch (Exception e) { out.put("r21-importable", thrown(e)); }
            for (String res : new String[]{"UNIPROT", "uniprotkb"}) {
                try {
                    AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                    out.set("r21-" + res, WRITE.valueToTree(r.filterPathways(null, res, 1d, r.getSummary().isIncludeDisease(), null, null, false).getResultSummary(null, "ASC", res, null, null, false)));
                } catch (Exception e) { out.put("r21-" + res, thrown(e)); }
                try {
                    AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                    out.set("r22-" + res, WRITE.valueToTree(r.filterBySpecies(48887L, res, false)));
                } catch (Exception e) { out.put("r22-" + res, thrown(e)); }
            }
            try {
                AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                out.set("r22", WRITE.valueToTree(r.filterBySpecies(48887L, "TOTAL", false)));
            } catch (Exception e) { out.put("r22", thrown(e)); }
            try {
                out.set("r24", WRITE.valueToTree(ResultDataUtils.getAnalysisResult(saved.getPath()).getResourceSummary()));
            } catch (Exception e) { out.put("r24", thrown(e)); }
            try {
                out.set("r25", WRITE.valueToTree(ResultDataUtils.getAnalysisResult(saved.getPath()).getNotFoundIdentifiers()));
            } catch (Exception e) { out.put("r25", thrown(e)); }
            try {
                AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                out.set("r27", WRITE.valueToTree(r.getBinnedPathwaySize(100, "TOTAL", null, 1d, true)));
            } catch (Exception e) { out.put("r27", thrown(e)); }
            ObjectNode found = WRITE.createObjectNode();
            ObjectNode reactions = WRITE.createObjectNode();
            for (String stId : stIds) {
                try {
                    found.set(stId, WRITE.valueToTree(ResultDataUtils.getAnalysisResult(saved.getPath()).getFoundElmentsForPathway(stId, "TOTAL")));
                } catch (Exception e) { found.put(stId, thrown(e)); }
                try {
                    AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                    reactions.set(stId, WRITE.valueToTree(r.filterPathways("TOTAL", 1d, true, null, null, false).getFoundReactions(stId, "TOTAL", false)));
                } catch (Exception e) { reactions.put(stId, thrown(e)); }
            }
            for (String res : new String[]{"TOTAL", "UNIPROT"}) {
                String tag = res.equals("TOTAL") ? "" : "-" + res;
                try {
                    AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                    out.set("r23" + tag, WRITE.valueToTree(r.filterPathways(null, res, 1d, true, null, null, false).filterByPathways(stIds, res, false)));
                } catch (Exception e) { out.put("r23" + tag, thrown(e)); }
                try {
                    AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                    out.set("r28" + tag, WRITE.valueToTree(r.getFoundElmentsForPathways(stIds, res)));
                } catch (Exception e) { out.put("r28" + tag, thrown(e)); }
                try {
                    AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                    out.set("r33" + tag, WRITE.valueToTree(r.filterPathways(res, 1d, true, null, null, false).getFoundReactions(stIds, res, false)));
                } catch (Exception e) { out.put("r33" + tag, thrown(e)); }
            }
            ObjectNode page = WRITE.createObjectNode(), entities = WRITE.createObjectNode(), inter = WRITE.createObjectNode();
            for (String stId : stIds) {
                try {
                    AnalysisStoredResult r = ResultDataUtils.getAnalysisResult(saved.getPath());
                    page.put(stId, r.filterPathways("TOTAL", 1d, true, null, null, false).getPage(stId, null, "ASC", "TOTAL", 1));
                } catch (Exception e) { page.put(stId, thrown(e)); }
                try {
                    org.reactome.server.analysis.core.result.model.FoundEntities fe = ResultDataUtils.getAnalysisResult(saved.getPath()).getFoundEntities(stId, "TOTAL");
                    entities.set(stId, fe == null ? null : WRITE.valueToTree(fe.filter("TOTAL", null, null)));
                } catch (Exception e) { entities.put(stId, thrown(e)); }
                try {
                    org.reactome.server.analysis.core.result.model.FoundInteractors fi = ResultDataUtils.getAnalysisResult(saved.getPath()).getFoundInteractors(stId);
                    inter.set(stId, fi == null || fi.getFound() == 0 ? null : WRITE.valueToTree(fi.filter("TOTAL", null, null)));
                } catch (Exception e) { inter.put(stId, thrown(e)); }
            }
            out.set("r26", page);
            out.set("r30", entities);
            out.set("r31", inter);
            out.set("r29", found);
            out.set("r32", reactions);
            saved.delete();
            emit(out);
        }
    }
}
