import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.reactome.server.analysis.core.result.AnalysisStoredResult;
import org.reactome.server.analysis.core.result.exception.UnsupportedMediaTypeException;
import org.reactome.server.analysis.service.helper.AnalysisHelper;
import org.springframework.web.multipart.MultipartFile;

import javax.servlet.http.HttpServletRequest;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;

/**
 * How the AnalysisService reads an uploaded import, for spec 040 T039c's fixture
 * (tools/analysis-node/fixtures/upload-jdk11.json): for each file given, the service's own
 * AnalysisHelper class (analysis-service 9b147e1's, as its built WEB-INF/classes has it, unchanged)
 * is asked for {@code getAnalysisStoredResult(MultipartFile, request)}, operation 18's call, which
 * reads the file through its private {@code getAnalysisStoredResult(InputStream, request)} (Tika
 * 2.0.0, ZipInputStream, GZIPInputStream, commons-io) and hands the text it read to the public
 * {@code getAnalysisStoredResult(String, request)}. That one method is overridden here to keep the
 * text and go no further: what analysis-core makes of the text is ImportProbe's.
 *
 * One JSON line per file, every non-ASCII character escaped: {@code text} the text read (with its
 * {@code length} in UTF-16 units and the {@code sha256} of its UTF-8 bytes; the text itself left out
 * past 4,096 units), {@code unsupported} for the UnsupportedMediaTypeException (Java's 415), or
 * {@code thrown} any other exception's class (Java's 500).
 *
 * <p>Compile with JDK 17's {@code javac --release 11} against the service's built WEB-INF/classes and
 * WEB-INF/lib with javax.servlet-api 4.0.1; run on JDK 11 with {@code -Dfile.encoding=UTF-8} (the
 * service's default charset) and a logback configuration of your own that logs to standard error
 * (the service's own writes to its server's log folder): {@code java -Dfile.encoding=UTF-8
 * -Dlogback.configurationFile=<stderr.xml> -cp '<WEB-INF/classes>:<WEB-INF/lib>/*:<servlet-api.jar>:.'
 * UploadProbe <file>...}. The files: {@code node upload-cases.ts write <dir>}; the fixture:
 * {@code node upload-cases.ts fixture <fixture> <this program's output>}. No request to any service;
 * nothing is stored.
 *
 * <p>A WEB-INF built at these commits is the one in T005a's image, at
 * /usr/local/tomcat/webapps/AnalysisService (deploy/analysis/Dockerfile, at its default commits:
 * analysis-service 9b147e1, analysis-core 74e3ffe), less Aspose.Slides, which the image removes
 * and no class these programs run uses.
 */
public class UploadProbe {
    static final ObjectMapper WRITE = new ObjectMapper();

    /** The text the service read, kept by the override. */
    static String read;

    /** AnalysisHelper with its one public import step kept, not run. */
    static class Reader extends AnalysisHelper {
        @Override
        public AnalysisStoredResult getAnalysisStoredResult(String json, HttpServletRequest request) {
            read = json;
            return null;
        }
    }

    /** The upload as CommonsMultipartFile gives it: its bytes. */
    static class Upload implements MultipartFile {
        final byte[] bytes;
        final String name;
        Upload(String name, byte[] bytes) { this.name = name; this.bytes = bytes; }
        public String getName() { return "file"; }
        public String getOriginalFilename() { return name; }
        public String getContentType() { return "application/octet-stream"; }
        public boolean isEmpty() { return bytes.length == 0; }
        public long getSize() { return bytes.length; }
        public byte[] getBytes() { return bytes.clone(); }
        public InputStream getInputStream() { return new ByteArrayInputStream(bytes); }
        public void transferTo(File dest) { throw new UnsupportedOperationException(); }
    }

    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder();
        for (byte b : bytes) out.append(String.format("%02x", b));
        return out.toString();
    }

    public static void main(String[] args) throws Exception {
        if (!Charset.defaultCharset().equals(StandardCharsets.UTF_8))
            throw new IllegalStateException("run with -Dfile.encoding=UTF-8");
        Reader reader = new Reader();
        for (String path : args) {
            byte[] bytes = Files.readAllBytes(Path.of(path));
            ObjectNode out = WRITE.createObjectNode();
            out.put("case", Path.of(path).getFileName().toString());
            out.put("bytes", hex(MessageDigest.getInstance("SHA-256").digest(bytes)));
            read = null;
            try {
                reader.getAnalysisStoredResult(new Upload(path, bytes), null);
                out.put("length", read.length());
                out.put("sha256", hex(MessageDigest.getInstance("SHA-256").digest(read.getBytes(StandardCharsets.UTF_8))));
                if (read.length() <= 4096) out.put("text", read);
            } catch (UnsupportedMediaTypeException e) {
                out.put("unsupported", true);
            } catch (Throwable e) {
                out.put("thrown", e.getClass().getName());
            }
            System.out.println(WRITE.writer().with(JsonGenerator.Feature.ESCAPE_NON_ASCII).writeValueAsString(out));
        }
    }
}
