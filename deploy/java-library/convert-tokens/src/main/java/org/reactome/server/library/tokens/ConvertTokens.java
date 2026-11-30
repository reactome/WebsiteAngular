package org.reactome.server.library.tokens;

import com.esotericsoftware.kryo.Kryo;
import com.esotericsoftware.kryo.io.Input;
import com.esotericsoftware.kryo.serializers.FieldSerializer;
import com.esotericsoftware.kryo.util.DefaultInstantiatorStrategy;
import com.googlecode.concurrenttrees.radix.node.util.AtomicReferenceArrayListAdapter;
import org.objenesis.strategy.StdInstantiatorStrategy;

import java.io.IOException;
import java.io.InputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * The custom interactors' token conversion (spec 033 T017, research R5): for every {@code <token>.bin} the Java
 * ContentService stored in a folder, writes {@code <token>.json} beside it, as contracts/token-store.md has it.
 *
 * <p>Each file is read exactly as content-service's {@code TupleManager} reads it (content-service 7b9eceb), with
 * interactor-core 1.1.5's own model classes, so what is converted is what a token read would have answered from.
 *
 * <p>It prints the contract's report and nothing else: the number of files read, converted and failed, the size of
 * the largest file made (in bytes, those too large included), and for each failure the token and the exception's
 * class. No content of any upload is printed. It exits 0 when every
 * file converted, 1 when any failed, 2 when not given one folder.
 *
 * <p>A {@code <token>.json} is never replaced: a token that already has one is a failure, and its file stays as
 * it was. A file whose name is neither token's form is a failure, and is not read.
 */
public final class ConvertTokens {

    /** contracts/token-store.md's two forms: an upload's MD5, or {@code PSI-} and a signed integer. */
    static final Pattern TOKEN = Pattern.compile("[0-9a-f]{32}|PSI--?[0-9]+");

    static final String NOT_A_TOKEN = "not a token's name";

    /**
     * The largest {@code <token>.json} written, in bytes. Node reads a token's file into one string, which V8
     * holds to 2^29 - 24 (536,870,888) UTF-16 units, and a file's UTF-8 bytes are never fewer than its units: a
     * file of more could not be read, so its token fails here (contracts/token-store.md).
     */
    static final long MAX_JSON_BYTES = 500_000_000L;

    private ConvertTokens() {
    }

    public static void main(String[] args) {
        System.exit(run(args, System.out, System.err));
    }

    static int run(String[] args, PrintStream out, PrintStream err) {
        return run(args, out, err, MAX_JSON_BYTES);
    }

    static int run(String[] args, PrintStream out, PrintStream err, long maxJsonBytes) {
        if (args.length != 1) {
            err.println("Usage: convert-tokens <folder of <token>.bin files>");
            return 2;
        }
        Path folder = Path.of(args[0]);
        if (!Files.isDirectory(folder)) {
            err.println("Not a folder: " + folder);
            return 2;
        }
        List<Path> files;
        try (Stream<Path> listing = Files.list(folder)) {
            files = listing.filter(file -> file.getFileName().toString().endsWith(".bin")).sorted()
                    .collect(Collectors.toList());
        } catch (IOException e) {
            err.println("The folder could not be listed: " + e.getClass().getName());
            return 2;
        }
        int converted = 0;
        long largest = 0;
        List<String> failures = new ArrayList<>();
        for (Path file : files) {
            String name = file.getFileName().toString();
            String token = name.substring(0, name.length() - ".bin".length());
            if (!TOKEN.matcher(token).matches()) {
                failures.add(printable(name) + " " + NOT_A_TOKEN);
                continue;
            }
            try {
                byte[] json = TokenJson.of(token, read(file)).getBytes(StandardCharsets.UTF_8);
                largest = Math.max(largest, json.length);
                if (json.length > maxJsonBytes) throw new TokenTooLargeException();
                write(folder, token, json);
                converted += 1;
            } catch (Exception | StackOverflowError | OutOfMemoryError e) {
                // The class alone: a message may quote what the file holds.
                failures.add(token + " " + e.getClass().getName());
            }
        }
        out.println("read: " + files.size());
        out.println("converted: " + converted);
        out.println("failed: " + failures.size());
        out.println("largest: " + largest + " bytes");
        for (String failure : failures) out.println("failed " + failure);
        return failures.isEmpty() ? 0 : 1;
    }

    /** A file name as the report prints it: what is not printable ASCII is a {@code ?}. */
    private static String printable(String name) {
        StringBuilder text = new StringBuilder(name.length());
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            text.append(c >= 0x20 && c < 0x7f ? c : '?');
        }
        return text.toString();
    }

    static Object read(Path file) throws IOException {
        try (InputStream in = Files.newInputStream(file)) {
            return read(in);
        }
    }

    /** TupleManager.read(InputStream), line for line. */
    static Object read(InputStream file) {
        Kryo kryo = new Kryo();
        kryo.setRegistrationRequired(false);
        kryo.setReferences(true);
        kryo.setInstantiatorStrategy(new DefaultInstantiatorStrategy(new StdInstantiatorStrategy()));
        kryo.register(AtomicReferenceArrayListAdapter.class, new FieldSerializer<>(kryo, AtomicReferenceArrayListAdapter.class));
        Input input = new Input(file);
        Object obj = kryo.readClassAndObject(input);
        input.close();
        return obj;
    }

    /**
     * Written aside, then linked to its name, which fails rather than replace a file already there (as node's
     * store writes). The aside file is removed either way.
     */
    private static void write(Path folder, String token, byte[] json) throws IOException {
        Path aside = folder.resolve(token + "." + UUID.randomUUID() + ".tmp");
        try {
            Files.write(aside, json, StandardOpenOption.CREATE_NEW);
            Files.createLink(folder.resolve(token + ".json"), aside);
        } finally {
            Files.deleteIfExists(aside);
        }
    }
}
