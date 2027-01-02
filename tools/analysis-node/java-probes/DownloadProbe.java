import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.objenesis.ObjenesisStd;
import org.reactome.server.analysis.core.data.AnalysisData;
import org.reactome.server.analysis.core.model.DatabaseInfo;
import org.reactome.server.analysis.core.result.AnalysisStoredResult;
import org.reactome.server.analysis.core.result.external.ExternalAnalysisResult;
import org.reactome.server.analysis.core.result.utils.ExternalAnalysisResultCheck;
import org.reactome.server.analysis.core.result.utils.ResultDataUtils;
import org.reactome.server.analysis.service.helper.DownloadHelper;
import org.springframework.core.io.FileSystemResource;

import java.io.File;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * What the AnalysisService's CSV downloads write, for spec 040 T041a's fixture
 * (tools/analysis-node/fixtures/download-jdk11.json): for each JSON file given (an imported result,
 * java-probes/download-cases.ts), as AnalysisHelper.getAnalysisStoredResult(String) and
 * TokenUtils.getFromToken (analysis-service 9b147e1) make and read it -- InputUtils' plain
 * {@code new ObjectMapper()} binding ExternalAnalysisResult, {@code new AnalysisStoredResult(token,
 * result)}, saved and read back by ResultDataUtils (Kryo) -- and then, each from a result read
 * back afresh, as DownloadController calls DownloadHelper:
 *
 * - {@code pathways/R}: getHitPathwaysCVS (operation 34) for resource R;
 * - {@code found/R}: getIdentifiersFoundMappingCVS (operation 35);
 * - {@code notfound}: getNotFoundIdentifiers (operation 36).
 *
 * Each is the file DownloadHelper wrote (its FileWriter, the default charset), read as UTF-8, or
 * {@code thrown: } the exception's class and message; and {@code messages},
 * ExternalAnalysisResultCheck.isValid's (none for every case: each is one the import takes), its
 * AnalysisData's static container a DatabaseInfo of version 99 as ImportProbe sets it. One JSON
 * line per file on standard output, every non-ASCII character escaped.
 *
 * <p>Compile analysis-core 74e3ffe's src/main/java and analysis-service 9b147e1's
 * helper/DownloadHelper.java unchanged, then this, with JDK 17's {@code javac --release 11}
 * against the AnalysisService's dependencies (its built WEB-INF/lib) with jackson-databind
 * 2.13.4.2, jackson-core and jackson-annotations 2.13.4 first on the class path; run on JDK 11 with
 * UTF-8 the default charset (the service image's LANG): {@code java -Dfile.encoding=UTF-8 -cp
 * '<classes>:<jackson jars>:<WEB-INF/lib>/*:.' DownloadProbe <resources, comma-separated>
 * <file.json>}, one file a run: SpeciesNodeFactory keeps the first name it meets for a species,
 * so each case is read as by a service that has met none before. No request to any service; the
 * results and downloads are written to a temporary folder and deleted.
 */
public class DownloadProbe {
    static final ObjectMapper READ = new ObjectMapper();
    static final ObjectMapper WRITE = new ObjectMapper();

    interface Download {
        FileSystemResource run(AnalysisStoredResult result) throws Exception;
    }

    static String thrown(Throwable e) {
        String m = e.getMessage();
        return "thrown: " + e.getClass().getSimpleName() + (m == null ? "" : ": " + m.split("\n")[0]);
    }

    public static void main(String[] args) throws Exception {
        Class<?> dc = Class.forName("org.reactome.server.analysis.core.model.DataContainer");
        Object container = new ObjenesisStd().newInstance(dc);
        for (Field f : dc.getDeclaredFields()) if (f.getType() == DatabaseInfo.class) { f.setAccessible(true); f.set(container, new DatabaseInfo("reactome", 99, 1L)); }
        Field cf = AnalysisData.class.getDeclaredField("container"); cf.setAccessible(true); cf.set(null, container);
        ExternalAnalysisResultCheck check = new ExternalAnalysisResultCheck();
        check.setAnalysisData(new AnalysisData());
        File folder = Files.createTempDirectory("downloads").toFile();
        new DownloadHelper().setPath(folder.getPath());
        String[] resources = args[0].split(",");
        for (int a = 1; a < args.length; a++) {
            File file = new File(args[a]);
            ObjectNode out = WRITE.createObjectNode();
            out.put("case", file.getName().replaceAll("\\.json$", ""));
            String json = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
            ExternalAnalysisResult external = READ.readValue(json, ExternalAnalysisResult.class);
            out.set("messages", WRITE.valueToTree(check.isValid(external)));
            external.getSummary().setServer("http://localhost");
            File saved = new File(folder, "result.bin");
            ResultDataUtils.kryoSerialisation(new AnalysisStoredResult("TOKEN", external), saved.getPath());
            for (String resource : resources) {
                record(out, "pathways/" + resource, saved, r -> DownloadHelper.getHitPathwaysCVS("result", r, resource));
                record(out, "found/" + resource, saved, r -> DownloadHelper.getIdentifiersFoundMappingCVS("result", r, resource));
            }
            record(out, "notfound", saved, r -> DownloadHelper.getNotFoundIdentifiers("result", r));
            System.out.println(WRITE.writer().with(JsonGenerator.Feature.ESCAPE_NON_ASCII).writeValueAsString(out));
        }
        for (File f : folder.listFiles()) f.delete();
        folder.delete();
    }

    static void record(ObjectNode out, String name, File saved, Download download) {
        try {
            File written = download.run(ResultDataUtils.getAnalysisResult(saved.getPath())).getFile();
            out.put(name, new String(Files.readAllBytes(written.toPath()), StandardCharsets.UTF_8));
            written.delete();
        } catch (Exception e) {
            out.put(name, thrown(e));
        }
    }
}
