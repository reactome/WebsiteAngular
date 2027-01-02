import java.util.*;
import org.reactome.server.analysis.core.model.AnalysisIdentifier;

/**
 * A species comparison's orders, for spec 040 T038's fixture
 * (tools/analysis-node/fixtures/comparison-order-jdk11.json, #1589's review), with analysis-core
 * 74e3ffe's own AnalysisIdentifier in JDK 11's HashSet:
 *
 * - getSyntheticUserData: each id added, in the given (the data file's) order, to a new HashSet;
 * - EnrichmentAnalysis.analyse walks that set, and adds each id not found to HierarchiesData's
 *   notFound, a new HashSet;
 * - Kryo 5.3.0 reads notFound back as {@code new HashSet(max((int) (n / 0.75f) + 1, 16))}, filled
 *   in the saved order (CollectionSerializer.create, measured by T034), which operation 25 walks.
 *
 * Arguments: the ids in the file's order, then {@code --} and the ids not found (any order); the
 * fixture's {@code file} and {@code notFound}. Prints two lines: the input set's order (the
 * fixture's {@code input}), then operation 25's ({@code operation25}).
 *
 * <p>Compile analysis-core 74e3ffe's {@code model/AnalysisIdentifier.java} beside this, less its
 * constructor from an ExternalIdentifier (whose classes it would pull in; its equals and hashCode
 * unchanged), with JDK 17's {@code javac --release 11}; run on JDK 11:
 * {@code java -cp <classes> ComparisonOrderProbe <file ids> -- <ids not found>}. No request to any
 * service; nothing is stored. First run as {@code Order.java} (#1589's review); committed by the
 * periodic review of 2 Jan 2027, which ran it again on the fixture's ids: the same two lines.
 */
public class ComparisonOrderProbe {
    public static void main(String[] args) {
        List<String> file = new ArrayList<>();
        Set<String> missing = new HashSet<>();
        boolean after = false;
        for (String a : args) {
            if (a.equals("--")) { after = true; continue; }
            if (after) missing.add(a); else file.add(a);
        }
        Set<AnalysisIdentifier> input = new HashSet<>();
        for (String id : file) input.add(new AnalysisIdentifier(id));
        Set<AnalysisIdentifier> notFound = new HashSet<>();
        StringBuilder one = new StringBuilder();
        for (AnalysisIdentifier i : input) {
            one.append(i.getId()).append(' ');
            if (missing.contains(i.getId())) notFound.add(i);
        }
        Set<AnalysisIdentifier> read = new HashSet<>(Math.max((int) (notFound.size() / 0.75f) + 1, 16));
        read.addAll(notFound);
        StringBuilder two = new StringBuilder();
        for (AnalysisIdentifier i : read) two.append(i.getId()).append(' ');
        System.out.println(one.toString().trim());
        System.out.println(two.toString().trim());
    }
}
