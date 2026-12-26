package org.reactome.server.analysis.core.data;

import org.reactome.server.analysis.core.methods.EnrichmentAnalysis;
import org.reactome.server.analysis.core.methods.SpeciesComparison;
import org.reactome.server.analysis.core.model.AnalysisIdentifier;
import org.reactome.server.analysis.core.model.DataContainer;
import org.reactome.server.analysis.core.model.EntityNode;
import org.reactome.server.analysis.core.model.HierarchiesData;
import org.reactome.server.analysis.core.model.InteractorNode;
import org.reactome.server.analysis.core.model.PathwayHierarchy;
import org.reactome.server.analysis.core.model.PathwayNode;
import org.reactome.server.analysis.core.model.PathwayNodeData;
import org.reactome.server.analysis.core.model.SpeciesNode;
import org.reactome.server.analysis.core.model.SpeciesNodeFactory;
import org.reactome.server.analysis.core.model.identifier.MainIdentifier;
import org.reactome.server.analysis.core.model.resource.MainResource;
import org.reactome.server.analysis.core.model.resource.Resource;
import org.reactome.server.analysis.core.util.InputUtils;
import org.reactome.server.analysis.core.util.MapSet;
import org.reactome.server.analysis.core.util.MathUtilities;

import java.io.IOException;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * The exporter's {@code dump} mode (spec 040 T007, research R3): what analysis-core itself
 * computes from a release's {@code analysis.bin}, printed for the replay harness to be checked
 * against, never the harness's own reading of an answer.
 *
 * <ul>
 *   <li>{@code stats.tsv}: for each analysis named in {@code --cases}, each pathway the stored
 *       result holds and each resource, the n, p and k analysis-core passes to its binomial test
 *       ({@code case}, {@code stId}, {@code resource}, {@code n}, {@code p_hex}, {@code k}, as the
 *       replay's rows.tsv). Besides {@code TOTAL} and each main resource it prints
 *       {@code TOTAL-importable}, the importable-only list, which no answer gives enough to
 *       derive. The analysis is analysis-core's own ({@link EnrichmentAnalysis}, and
 *       {@link SpeciesComparison}'s identifiers for a species comparison), so p (the ratio) and
 *       k (the found count) are read from its result. n is a local variable there
 *       ({@code EnrichmentAnalysis.analyse}): it is counted here as that method counts it, the
 *       projected main identifiers, those found through an interactor among them when
 *       interactors are on, per resource, plus the not-found count. Every row is then checked:
 *       Colt's p-value from this (n, p, k) must be bit-equal to the one analysis-core computed,
 *       or nothing is written. Each row also gives the entities found in its pathway: none for
 *       a pathway found through an interactor alone, which result.json leaves out
 *       ({@code ExternalAnalysisResult}).</li>
 *   <li>{@code unplaced.tsv}: what each analysis's sample holds that no pathway its result.json
 *       keeps shows ({@code case}, {@code resource}, {@code id}): a main identifier found in no
 *       hit pathway, or an interactor found only in a pathway result.json leaves out. The found
 *       mapping download leaves these out, so n derived from the answer misses them.</li>
 *   <li>k is the found count analysis-core computes, entities and interactors together with
 *       interactors on. For {@code TOTAL} and {@code TOTAL-importable} with interactors on,
 *       analysis-core 74e3ffe passes the entities alone to the test instead (research R4, defect
 *       (c)); the check above uses what it passes, and the row prints what the fixed Java
 *       passes, which golden judges.</li>
 *   <li>{@code routes.tsv}: each pathway's routes in each species' hierarchy, the stable ids from
 *       its top-level pathway down, and the route's {@code llp} flag, as the replay's
 *       {@code --routes} reads them.</li>
 *   <li>{@code identifiers/<name>.txt}: a species' identifiers, the main identifiers of its own
 *       entities, as analysis-core takes them for a species comparison
 *       ({@code SpeciesComparison.getSyntheticUserData}): the replay's generate.ts snapshots.</li>
 * </ul>
 *
 * In analysis-core's {@code data} package to reach its package-private loader. Run with no
 * network: it reads the one file.
 *
 * <pre>
 * Dump --data analysis.bin --out DIR [--cases CASES.tsv] [--routes] [--identifiers name=dbId,...]
 * Dump flat --data analysis.bin --out DIR      (the flat data file: {@link Flat})
 * </pre>
 *
 * {@code CASES.tsv} has the columns {@code case}, {@code analysis} ({@code identifiers} or
 * {@code species}), {@code projection} and {@code interactors} ({@code true} or {@code false}),
 * and {@code input}: for {@code identifiers}, the submission's file, beside CASES.tsv; for
 * {@code species}, the species compared with human, by database id. Exit: 0 written; 1 a row
 * whose n is not analysis-core's; 2 an error; 3 usage.
 */
public final class Dump {

    /** One row of stats.tsv. */
    static final class Row {
        final String caseId;
        final String stId;
        final String resource;
        final int n;
        final double p;
        final int k;
        /** The entities found in the pathway, every resource's: 0 for one found through an interactor alone. */
        final int entities;

        Row(String caseId, String stId, String resource, int n, double p, int k, int entities) {
            this.caseId = caseId;
            this.stId = stId;
            this.resource = resource;
            this.n = n;
            this.p = p;
            this.k = k;
            this.entities = entities;
        }

        String line() {
            return String.join("\t", caseId, stId, resource, Integer.toString(n), Double.toHexString(p), Integer.toString(k),
                    Integer.toString(entities));
        }
    }

    /** One analysis's rows, and what its sample holds that no pathway of its result.json shows. */
    static final class Stats {
        final List<Row> rows;
        /** {@code case}, {@code resource}, {@code id}: sorted. */
        final List<String> unplaced;

        Stats(List<Row> rows, List<String> unplaced) {
            this.rows = rows;
            this.unplaced = unplaced;
        }
    }

    /** One analysis, as a corpus case submits it. */
    static final class Analysis {
        final String caseId;
        /** The submission's text, or null for a species comparison. */
        final String input;
        /** The species compared with human, or null for an identifiers analysis. */
        final Long species;
        final boolean projection;
        final boolean interactors;

        Analysis(String caseId, String input, Long species, boolean projection, boolean interactors) {
            this.caseId = caseId;
            this.input = input;
            this.species = species;
            this.projection = projection;
            this.interactors = interactors;
        }
    }

    /** A row whose p-value, from the (n, p, k) analysis-core passes, is not analysis-core's own. */
    static final class NotAnalysisCore extends Exception {
        NotAnalysisCore(String message) {
            super(message);
        }
    }

    static final String STATS_HEADER = "case\tstId\tresource\tn\tp_hex\tk\tentities";
    static final String UNPLACED_HEADER = "case\tresource\tid";
    static final String ROUTES_HEADER = "stId\troute\tllp";

    private final DataContainer data;
    private final EnrichmentAnalysis enrichment;
    private final SpeciesComparison comparison;

    /** Installs the data as the service's loader would, so analysis-core's own methods read it. */
    Dump(DataContainer data) throws ReflectiveOperationException {
        this.data = data;
        Field container = AnalysisData.class.getDeclaredField("container");
        container.setAccessible(true);
        container.set(null, data);
        AnalysisData analysisData = new AnalysisData();
        this.enrichment = new EnrichmentAnalysis(analysisData);
        this.comparison = new SpeciesComparison(analysisData, enrichment);
    }

    /**
     * Analyses as the service does ({@code AnalysisHelper.analyse} and {@code compareSpecies}),
     * and gives each pathway's rows, in the stored result's pathways
     * ({@code getUniqueHitPathways}) and their resources, each checked against analysis-core's
     * own p-value.
     */
    Stats stats(Analysis analysis) throws Exception {
        SpeciesNode human = SpeciesNodeFactory.getHumanNode();
        Set<AnalysisIdentifier> identifiers;
        SpeciesNode projectTo;
        boolean interactors;
        if (analysis.species != null) {
            identifiers = comparison.getSyntheticUserData(SpeciesNodeFactory.getSpeciesNode(analysis.species, "", "")).getIdentifiers();
            projectTo = human;
            interactors = false;
        } else {
            identifiers = InputUtils.getUserData(analysis.input).getIdentifiers();
            projectTo = analysis.projection ? human : null;
            interactors = analysis.interactors;
        }
        // The pool analysis-core takes a copy of the hierarchies from, filled with one here
        // rather than by its background producer.
        HierarchiesDataContainer.put(data.getHierarchiesData());
        HierarchiesData result = enrichment.overRepresentation(identifiers, projectTo, interactors);

        Set<MainIdentifier> found = sample(identifiers, projectTo, interactors);
        Map<MainResource, Integer> sample = new HashMap<>();
        for (MainIdentifier main : found) sample.merge(main.getResource(), 1, Integer::sum);
        int notFound = result.getNotFound().size();
        int total = notFound;
        int importable = notFound;
        for (Map.Entry<MainResource, Integer> entry : sample.entrySet()) {
            total += entry.getValue();
            if (!entry.getKey().isAuxMainResource()) importable += entry.getValue();
        }

        List<Row> rows = new ArrayList<>();
        Set<MainIdentifier> shown = new HashSet<>();
        for (PathwayNode pathway : result.getUniqueHitPathways(projectTo)) {
            PathwayNodeData d = pathway.getPathwayNodeData();
            if (d.getEntitiesPValue() == null) continue;
            String stId = pathway.getStId();
            int entities = d.getEntitiesFound(false);
            // What result.json shows of the sample: the main identifiers and the interactors of
            // each pathway it keeps, those with an entity found (ExternalAnalysisResult).
            if (entities > 0) {
                for (MainIdentifier main : d.getIdentifierMap().values()) shown.add(key(main.getResource(), main.getValue().getId()));
                d.getInteractorMap().stream().forEach(entry -> entry.getValue()
                        .forEach(interactor -> shown.add(key(entry.getKey().getResource(), interactor.getMapsTo()))));
            }
            rows.add(checked(analysis.caseId, stId, "TOTAL", total,
                    interactors ? d.getInteractorsRatio() : d.getEntitiesRatio(),
                    interactors ? d.getEntitiesAndInteractorsFound(false) : d.getEntitiesFound(false),
                    d.getEntitiesFound(false), d.getEntitiesPValue(), entities));
            if (d.getEntitiesPValue(true) != null)
                rows.add(checked(analysis.caseId, stId, "TOTAL-importable", importable,
                        interactors ? d.getInteractorsRatio(true) : d.getEntitiesRatio(true),
                        interactors ? d.getEntitiesAndInteractorsFound(true) : d.getEntitiesFound(true),
                        d.getEntitiesFound(true), d.getEntitiesPValue(true), entities));
            for (MainResource resource : d.getResources()) {
                if (d.getEntitiesPValue(resource) == null) continue;
                int k = interactors ? d.getEntitiesAndInteractorsFound(resource) : d.getEntitiesFound(resource);
                rows.add(checked(analysis.caseId, stId, resource.getName(), sample.get(resource) + notFound,
                        interactors ? d.getInteractorsRatio(resource) : d.getEntitiesRatio(resource),
                        k, k, d.getEntitiesPValue(resource), entities));
            }
        }
        Set<String> unplaced = new TreeSet<>();
        for (MainIdentifier main : found)
            if (!shown.contains(main))
                unplaced.add(String.join("\t", analysis.caseId, main.getResource().getName(), main.getValue().getId()));
        return new Stats(rows, new ArrayList<>(unplaced));
    }

    private static MainIdentifier key(MainResource resource, String id) {
        return new MainIdentifier(resource, new AnalysisIdentifier(id));
    }

    /**
     * The sample analysis-core's n counts: {@code EnrichmentAnalysis.analyse}'s {@code newSample},
     * each main identifier its submitted identifiers are projected to and, with interactors on,
     * each interactor found, under the resource of what it interacts with. A main identifier
     * counts once however many submitted identifiers reach it.
     */
    Set<MainIdentifier> sample(Set<AnalysisIdentifier> identifiers, SpeciesNode projectTo, boolean interactors) {
        Set<MainIdentifier> sample = new HashSet<>();
        for (AnalysisIdentifier identifier : identifiers) {
            MapSet<Resource, EntityNode> entities = data.getEntitiesMap().get(identifier);
            for (Resource resource : entities.keySet()) {
                for (EntityNode node : entities.getElements(resource)) {
                    if (projectTo != null) node = node.getProjection(projectTo);
                    if (node == null || node.getIdentifier() == null) continue;
                    sample.add(key(node.getIdentifier().getResource(), node.getIdentifier().getValue().getId()));
                }
            }
            if (!interactors) continue;
            MapSet<Resource, InteractorNode> found = data.getInteractorsMap().get(identifier);
            for (Resource resource : found.keySet()) {
                for (InteractorNode interactor : found.getElements(resource)) {
                    for (Long pathway : interactor.getPathwayReactions().keySet()) {
                        for (MainIdentifier with : interactor.getInteractsWith(pathway)) {
                            sample.add(key(with.getResource(), interactor.getAccession()));
                        }
                    }
                }
            }
        }
        return sample;
    }

    /** The row, once Colt's p-value from (n, p, the k analysis-core passed) is bit-equal to analysis-core's. */
    private static Row checked(String caseId, String stId, String resource, int n, double p, int k, int passed, double pValue,
                               int entities) throws NotAnalysisCore {
        double mine = MathUtilities.calculatePValue(p, n, passed);
        if (Double.doubleToLongBits(mine) != Double.doubleToLongBits(pValue))
            throw new NotAnalysisCore(String.format("%s %s %s: n %d, p %s, k %d give %s, where analysis-core computed %s",
                    caseId, stId, resource, n, Double.toHexString(p), passed, mine, pValue));
        return new Row(caseId, stId, resource, n, p, k, entities);
    }

    /** Each route of each pathway, in every species' hierarchy: its stable ids from the top, and its llp flag. */
    Set<String> routes() {
        Set<String> lines = new TreeSet<>();
        for (PathwayHierarchy hierarchy : data.getHierarchiesData().getPathwayHierarchies().values())
            for (PathwayNode root : hierarchy.getChildren()) routes(root, "", lines);
        return lines;
    }

    private static void routes(PathwayNode node, String above, Set<String> lines) {
        String route = above.isEmpty() ? node.getStId() : above + "/" + node.getStId();
        lines.add(String.join("\t", node.getStId(), route, Boolean.toString(node.isLowerLevelPathway())));
        for (PathwayNode child : node.getChildren()) routes(child, route, lines);
    }

    /** A species' identifiers, as a generate.ts snapshot: provenance lines, then each once, sorted. */
    List<String> identifiers(long speciesId) {
        SpeciesNode species = null;
        for (SpeciesNode node : data.getHierarchiesData().getPathwayHierarchies().keySet())
            if (node.getSpeciesID() == speciesId) species = node;
        if (species == null) throw new IllegalArgumentException("no species " + speciesId + " in the data");
        Set<String> ids = new TreeSet<>();
        for (EntityNode node : data.getEntitiesContainer().getAllNodes())
            if (species.equals(node.getSpecies()) && node.getIdentifier() != null)
                ids.add(node.getIdentifier().getValue().getId());
        List<String> lines = new ArrayList<>();
        lines.add(String.format("# %s: the main identifiers of its entities in Release %d's analysis data, as", species.getName(), data.getDatabaseInfo().getVersion()));
        lines.add("# analysis-core takes them for a species comparison (SpeciesComparison.getSyntheticUserData),");
        lines.add("# read from analysis.bin through analysis-core by deploy/analysis-export's dump. Sorted, each");
        lines.add("# once. (spec 040 T007)");
        lines.addAll(ids);
        return lines;
    }

    /** CASES.tsv's analyses, their inputs read from beside it. */
    static List<Analysis> readCases(Path file) throws IOException {
        List<String> lines = Files.readAllLines(file, StandardCharsets.UTF_8);
        if (lines.isEmpty() || !lines.get(0).equals("case\tanalysis\tprojection\tinteractors\tinput"))
            throw new IOException(file + ": not a cases file (case, analysis, projection, interactors, input)");
        List<Analysis> analyses = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (String line : lines.subList(1, lines.size())) {
            String[] cells = line.split("\t", -1);
            if (cells.length != 5 || !seen.add(cells[0]) || !bool(cells[2]) || !bool(cells[3]))
                throw new IOException(file + ": a row is not case, analysis, projection, interactors, input, each case once: " + line);
            boolean projection = cells[2].equals("true");
            boolean interactors = cells[3].equals("true");
            if (cells[1].equals("identifiers"))
                // Read as the servlet reads a text/plain body with no charset: ISO-8859-1.
                analyses.add(new Analysis(cells[0], Files.readString(file.resolveSibling(cells[4]), StandardCharsets.ISO_8859_1), null, projection, interactors));
            else if (cells[1].equals("species"))
                analyses.add(new Analysis(cells[0], null, Long.valueOf(cells[4]), true, false));
            else throw new IOException(file + ": analysis is identifiers or species: " + line);
        }
        return analyses;
    }

    private static boolean bool(String cell) {
        return cell.equals("true") || cell.equals("false");
    }

    private static void write(Path file, String header, Iterable<String> lines) throws IOException {
        List<String> all = new ArrayList<>();
        if (header != null) all.add(header);
        for (String line : lines) all.add(line);
        Files.write(file, all, StandardCharsets.UTF_8);
    }

    public static void main(String[] args) {
        if (args.length > 0 && args[0].equals("flat")) {
            Flat.main(java.util.Arrays.copyOfRange(args, 1, args.length));
            return;
        }
        String dataFile = null;
        String out = null;
        String cases = null;
        String identifiers = null;
        boolean routes = false;
        for (int i = 0; i < args.length; i++) {
            boolean last = i + 1 == args.length;
            switch (args[i]) {
                case "--data": if (last || dataFile != null) usage(); dataFile = args[++i]; break;
                case "--out": if (last || out != null) usage(); out = args[++i]; break;
                case "--cases": if (last || cases != null) usage(); cases = args[++i]; break;
                case "--identifiers": if (last || identifiers != null) usage(); identifiers = args[++i]; break;
                case "--routes": if (routes) usage(); routes = true; break;
                default: usage();
            }
        }
        if (dataFile == null || out == null || (cases == null && identifiers == null && !routes)) usage();
        try {
            Path dir = Paths.get(out);
            List<Analysis> analyses = cases == null ? List.of() : readCases(Paths.get(cases));
            Dump dump = new Dump(AnalysisDataUtils.getDataContainer(dataFile));
            if (cases != null) {
                List<String> lines = new ArrayList<>();
                List<String> unplaced = new ArrayList<>();
                for (Analysis analysis : analyses) {
                    Stats stats = dump.stats(analysis);
                    for (Row row : stats.rows) lines.add(row.line());
                    unplaced.addAll(stats.unplaced);
                    System.err.printf("%s: %d rows, %d not shown%n", analysis.caseId, stats.rows.size(), stats.unplaced.size());
                }
                write(dir.resolve("stats.tsv"), STATS_HEADER, lines);
                write(dir.resolve("unplaced.tsv"), UNPLACED_HEADER, unplaced);
            }
            if (routes) write(dir.resolve("routes.tsv"), ROUTES_HEADER, dump.routes());
            if (identifiers != null) {
                Files.createDirectories(dir.resolve("identifiers"));
                for (String pair : identifiers.split(",")) {
                    String[] named = pair.split("=", -1);
                    if (named.length != 2 || !named[0].matches("[a-z]+") || !named[1].matches("\\d+")) usage();
                    write(dir.resolve("identifiers").resolve(named[0] + ".txt"), null, dump.identifiers(Long.parseLong(named[1])));
                }
            }
            System.exit(0);
        } catch (NotAnalysisCore e) {
            System.err.println("dump: " + e.getMessage());
            System.exit(1);
        } catch (Exception e) {
            System.err.println("dump: " + e);
            System.exit(2);
        }
    }

    private static void usage() {
        System.err.println("usage: Dump --data analysis.bin --out DIR [--cases CASES.tsv] [--routes] [--identifiers name=dbId,...]");
        System.err.println("       Dump flat --data analysis.bin --out DIR");
        System.exit(3);
    }
}
