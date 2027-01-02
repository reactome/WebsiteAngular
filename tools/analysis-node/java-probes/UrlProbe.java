import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.reactome.server.analysis.core.model.UserData;
import org.reactome.server.analysis.core.result.AnalysisStoredResult;
import org.reactome.server.analysis.core.result.exception.AnalysisServiceException;
import org.reactome.server.analysis.service.helper.AnalysisHelper;
import org.springframework.web.multipart.commons.CommonsMultipartResolver;

import javax.servlet.http.HttpServletRequest;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * How the AnalysisService fetches an address it is given, for spec 040 T040's fixture
 * (tools/analysis-node/fixtures/url-jdk11.json): for each case, the service's own AnalysisHelper
 * (analysis-service 9b147e1's, compiled from its source, unchanged) is asked what operations 9, 10,
 * 15 and 16 ask of it, {@code getUserDataFromURL} then {@code getFileNameFromURL}, or what operation
 * 19 asks, {@code getAnalysisResultFromURL}, which fetches, reads the body as an upload is read, and
 * hands the text to the public {@code getAnalysisStoredResult(String, request)}: that one method is
 * overridden here to keep the text and go no further. The fetch itself (java.net.URL,
 * HttpURLConnection, the size check, the certificate trust) runs unmodified.
 *
 * <p>One JSON line per case: {@code status} Java's answer (200 where the content was read, an
 * AnalysisServiceException's status, else 500) with {@code thrown} the exception's class;
 * {@code digest} the UserData's input MD5 (identifiers) or the SHA-256 of the text's UTF-8 bytes
 * (import); {@code fileName}; {@code hung} where the fetch had not ended after 20 seconds.
 *
 * <p>Compile with JDK 17's {@code javac --release 11} against the service's classes and
 * WEB-INF/lib with javax.servlet-api 4.0.1; run on JDK 11 with {@code -Dfile.encoding=UTF-8} and a
 * logback configuration that logs to standard error, the cases on standard input as
 * {@code url-cases.ts serve} writes them (operation, name and address, tab-separated). No request
 * leaves 127.0.0.1 but what a case names; nothing is stored.
 *
 * <p>A WEB-INF built at these commits is the one in T005a's image, at
 * /usr/local/tomcat/webapps/AnalysisService (deploy/analysis/Dockerfile, at its default commits:
 * analysis-service 9b147e1, analysis-core 74e3ffe), less Aspose.Slides, which the image removes
 * and no class these programs run uses.
 */
public class UrlProbe {
    static final ObjectMapper WRITE = new ObjectMapper();

    /** The text operation 19 read, kept by the override. */
    static String read;

    static class Probe extends AnalysisHelper {
        @Override
        public AnalysisStoredResult getAnalysisStoredResult(String json, HttpServletRequest request) {
            read = json;
            return null;
        }
    }

    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder();
        for (byte b : bytes) out.append(String.format("%02x", b));
        return out.toString();
    }

    public static void main(String[] args) throws Exception {
        if (!Charset.defaultCharset().equals(StandardCharsets.UTF_8))
            throw new IllegalStateException("run with -Dfile.encoding=UTF-8");
        Probe probe = new Probe();
        CommonsMultipartResolver resolver = new CommonsMultipartResolver();
        resolver.setMaxUploadSize(52_428_800L); // WebConfig's
        probe.setMultipartResolver(resolver);
        ExecutorService pool = Executors.newCachedThreadPool(r -> {
            Thread thread = new Thread(r);
            thread.setDaemon(true);
            return thread;
        });
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null; ) {
            if (line.isEmpty()) continue;
            String[] fields = line.split("\t", 3);
            String op = fields[0];
            String address = fields[2];
            ObjectNode out = WRITE.createObjectNode();
            out.put("case", fields[1]);
            out.put("op", op);
            read = null;
            Future<ObjectNode> asked = pool.submit(() -> {
                ObjectNode got = WRITE.createObjectNode();
                if (op.equals("identifiers")) {
                    UserData data = probe.getUserDataFromURL(address);
                    got.put("digest", data.getInputMD5());
                    got.put("fileName", probe.getFileNameFromURL(address));
                } else {
                    probe.getAnalysisResultFromURL(address, null);
                    got.put("digest", hex(MessageDigest.getInstance("SHA-256").digest(read.getBytes(StandardCharsets.UTF_8))));
                }
                return got;
            });
            try {
                ObjectNode got = asked.get(20, TimeUnit.SECONDS);
                out.put("status", 200);
                out.setAll(got);
            } catch (TimeoutException e) {
                asked.cancel(true);
                out.put("hung", true);
            } catch (java.util.concurrent.ExecutionException e) {
                Throwable thrown = e.getCause();
                out.put("status", thrown instanceof AnalysisServiceException
                        ? ((AnalysisServiceException) thrown).getHttpStatus().value() : 500);
                out.put("thrown", thrown.getClass().getName());
            }
            System.out.println(WRITE.writer().with(JsonGenerator.Feature.ESCAPE_NON_ASCII).writeValueAsString(out));
        }
        System.exit(0);
    }
}
