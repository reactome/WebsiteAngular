package org.reactome.server.analysis.core.data;

import org.reactome.server.analysis.core.model.AnalysisReaction;
import org.reactome.server.analysis.core.model.DataContainer;
import org.reactome.server.analysis.core.model.EntityNode;
import org.reactome.server.analysis.core.model.HierarchiesData;
import org.reactome.server.analysis.core.model.IdentifiersMap;
import org.reactome.server.analysis.core.model.InteractorNode;
import org.reactome.server.analysis.core.model.Modification;
import org.reactome.server.analysis.core.model.PathwayNode;
import org.reactome.server.analysis.core.model.PathwayNodeData;
import org.reactome.server.analysis.core.model.SpeciesNode;
import org.reactome.server.analysis.core.model.identifier.MainIdentifier;
import org.reactome.server.analysis.core.model.resource.MainResource;
import org.reactome.server.analysis.core.model.resource.Resource;
import org.reactome.server.analysis.core.model.resource.ResourceFactory;
import org.reactome.server.analysis.core.util.MapSet;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * The exporter's {@code flat} mode (spec 040 T027, contracts/data-file.md): a release's
 * {@code analysis.bin}, read through analysis-core's own classes, written as the flat file the
 * Node service reads into one {@code SharedArrayBuffer}. Every table is written in a sorted order,
 * so two runs on one {@code analysis.bin} write the same sections, and the same digest.
 *
 * <p>It refuses to write (exit 1, nothing written) when a multi-route pathway's routes carry
 * different counters or names, or a pathway's routes lie in different species; when the data holds
 * what analysis-core itself would fail on (an interactor in a pathway with no place in the
 * hierarchies); and when a count written differs from the loaded data's. An entity's pathway with
 * no place in the hierarchies is skipped, as analysis-core skips it, and counted.
 *
 * <pre>
 * Dump flat --data analysis.bin --out DIR
 * </pre>
 *
 * The file is {@code DIR/analysis_v<release>.flat}, written beside under another name and then
 * moved into place. The header's {@code analysisCore} is the {@code ANALYSIS_CORE_COMMIT} the image
 * was built at. Exit: 0 written; 1 refused; 2 an error; 3 usage.
 */
public final class Flat {

    static final String MAGIC = "RANLYS01";
    static final int VERSION = 1;

    /** A check the data fails: nothing is written. */
    static final class Refused extends Exception {
        Refused(String message) {
            super(message);
        }
    }

    /** A growable int array, so millions of rows are not boxed. */
    static final class Ints {
        int[] values = new int[16];
        int size;

        void add(int value) {
            if (size == values.length) values = Arrays.copyOf(values, size * 2);
            values[size++] = value;
        }

        int[] toArray() {
            return Arrays.copyOf(values, size);
        }
    }

    /** A variable-length list: offsets into values, one more than the rows. */
    static final class Lists {
        final Ints offsets = new Ints();
        final Ints values = new Ints();

        Lists() {
            offsets.add(0);
        }

        void endRow() {
            offsets.add(values.size);
        }

        int rows() {
            return offsets.size - 1;
        }
    }

    /** One section of the file: its name, type and contents (one of the arrays). */
    static final class Section {
        final String name;
        final String type;
        final byte[] u8;
        final int[] ints;
        final double[] f64;

        private Section(String name, String type, byte[] u8, int[] ints, double[] f64) {
            this.name = name;
            this.type = type;
            this.u8 = u8;
            this.ints = ints;
            this.f64 = f64;
        }

        int length() {
            return u8 != null ? u8.length : ints != null ? ints.length : f64.length;
        }

        long byteLength() {
            return u8 != null ? u8.length : ints != null ? 4L * ints.length : 8L * f64.length;
        }
    }

    // Each counter slot of a pathway: TOTAL, the importable-only TOTAL, then each main resource.
    static final int SLOT_TOTAL = 0;
    static final int SLOT_IMPORTABLE = 1;
    /** Per slot: the entities, interactors, entities-and-interactors and reactions totals. */
    static final int TOTALS = 4;
    /** Per slot: the entities, interactors and reactions ratios. */
    static final int RATIOS = 3;
    /** {@code pathways.present}, per slot: the counter exists, and each ratio is not null. */
    static final int PRESENT_COUNTER = 1, PRESENT_ENTITIES = 2, PRESENT_INTERACTORS = 4, PRESENT_REACTIONS = 8;
    /** {@code pathways.flags}. */
    static final int FLAG_IN_DISEASE = 1, FLAG_LLP = 2, FLAG_MULTI_ROUTE = 4;
    /** {@code resources.kind}. */
    static final int KIND_OTHER = 0, KIND_MAIN = 1, KIND_AUX = 2;

    final int release;
    final List<Section> sections = new ArrayList<>();
    /** What was skipped or noticed and written anyway, for the run's report. */
    final Map<String, Integer> report = new LinkedHashMap<>();

    private final Map<String, Integer> strings = new HashMap<>();
    private final ByteArrayList stringBytes = new ByteArrayList();
    private final Ints stringOffsets = new Ints();

    private final List<Resource> resources = new ArrayList<>();
    private final Map<Resource, Integer> resourceIndex = new HashMap<>();
    private int mainResources;
    private final Map<Long, Integer> speciesIndex = new HashMap<>();
    private final Map<Long, Integer> pathwayIndex = new HashMap<>();
    private final Map<Long, Integer> reactionIndex = new HashMap<>();
    private final Map<EntityNode, Integer> entityIndex = new IdentityHashMap<>();

    Flat(DataContainer data) throws Refused {
        this.release = data.getDatabaseInfo().getVersion();
        stringOffsets.add(0);
        HierarchiesData hierarchies = data.getHierarchiesData();
        MapSet<Long, PathwayNode> location = hierarchies.getPathwayLocation();
        List<EntityNode> entities = sortedEntities(data.getEntitiesContainer().getAllNodes());
        List<String> keys = sortedKeys(data.getEntitiesMap());
        List<String> interactorKeys = sortedKeys(data.getInteractorsMap());

        resources(data, keys, interactorKeys, entities);
        species(hierarchies.getPathwayHierarchies().keySet(), entities);
        pathways(location);
        reactions(entities, data.getInteractorsMap(), interactorKeys);
        entities(entities, location);
        identifiers(data.getEntitiesMap(), keys);
        interactors(data.getInteractorsMap(), interactorKeys);
        section("strings.offsets", "u32", stringOffsets.toArray());
        sections.add(new Section("strings.values", "u8", stringBytes.toArray(), null, null));
    }

    // ---- The tables, each in a sorted order ----

    /** Main resources in analysis-core's order (MAIN, then AUX), then every other resource by name. */
    private void resources(DataContainer data, List<String> keys, List<String> interactorKeys, List<EntityNode> entities) {
        for (ResourceFactory.MAIN main : ResourceFactory.MAIN.values()) addResource(ResourceFactory.getResource(main.name()));
        for (ResourceFactory.AUX aux : ResourceFactory.AUX.values()) addResource(ResourceFactory.getResource(aux.name()));
        mainResources = resources.size();
        Set<String> others = new TreeSet<>();
        for (String key : keys) for (Resource r : data.getEntitiesMap().get(key).keySet()) others.add(r.getName());
        for (String key : interactorKeys) for (Resource r : data.getInteractorsMap().get(key).keySet()) others.add(r.getName());
        for (EntityNode node : entities) others.add(node.getIdentifier().getResource().getName());
        for (String name : others) {
            Resource r = ResourceFactory.getResource(name);
            if (!resourceIndex.containsKey(r)) addResource(r);
        }
        int[] name = new int[resources.size()];
        byte[] kind = new byte[resources.size()];
        for (int i = 0; i < resources.size(); i++) {
            Resource r = resources.get(i);
            name[i] = string(r.getName());
            kind[i] = (byte) (!(r instanceof MainResource) ? KIND_OTHER : ((MainResource) r).isAuxMainResource() ? KIND_AUX : KIND_MAIN);
        }
        section("resources.name", "u32", name);
        sections.add(new Section("resources.kind", "u8", kind, null, null));
    }

    private void addResource(Resource r) {
        resourceIndex.put(r, resources.size());
        resources.add(r);
    }

    /** Every species with a hierarchy or an entity, by database id. */
    private void species(Set<SpeciesNode> withHierarchy, List<EntityNode> entities) {
        Map<Long, SpeciesNode> all = new TreeMap<>();
        for (SpeciesNode s : withHierarchy) all.put(s.getSpeciesID(), s);
        for (EntityNode node : entities) if (node.getSpecies() != null) all.putIfAbsent(node.getSpecies().getSpeciesID(), node.getSpecies());
        double[] dbId = new double[all.size()];
        int[] name = new int[all.size()];
        int[] taxId = new int[all.size()];
        int i = 0;
        for (SpeciesNode s : all.values()) {
            speciesIndex.put(s.getSpeciesID(), i);
            dbId[i] = exact(s.getSpeciesID());
            name[i] = string(s.getName());
            taxId[i] = string(s.getTaxID() == null ? "" : s.getTaxID());
            i++;
        }
        section("species.dbId", dbId);
        section("species.name", "u32", name);
        section("species.taxId", "u32", taxId);
    }

    /**
     * One row per pathway, by database id, whatever its routes: its routes must agree on their
     * species, names and every counter, or nothing is written.
     */
    private void pathways(MapSet<Long, PathwayNode> location) throws Refused {
        List<Long> ids = new ArrayList<>(location.keySet());
        ids.sort(Comparator.naturalOrder());
        for (int i = 0; i < ids.size(); i++) pathwayIndex.put(ids.get(i), i);
        int slots = 2 + mainResources;
        int n = ids.size();
        int[] species = new int[n], stId = new int[n], name = new int[n], totals = new int[n * slots * TOTALS];
        byte[] flags = new byte[n], present = new byte[n * slots];
        double[] dbId = new double[n], ratios = new double[n * slots * RATIOS];
        Lists ancestors = new Lists();
        int multiRoute = 0, routes = 0;
        for (int p = 0; p < n; p++) {
            Long id = ids.get(p);
            List<PathwayNode> nodes = new ArrayList<>(location.getElements(id));
            routes += nodes.size();
            PathwayNode first = nodes.get(0);
            Counters counters = new Counters(first.getPathwayNodeData(), slots);
            boolean llp = false;
            Set<Integer> above = new TreeSet<>();
            for (PathwayNode node : nodes) {
                if (!node.getSpecies().equals(first.getSpecies()) || !Objects.equals(node.getStId(), first.getStId())
                        || !Objects.equals(node.getName(), first.getName()) || node.isInDisease() != first.isInDisease())
                    throw new Refused(String.format("pathway %d: its routes differ in species, stable id, name or inDisease", id));
                if (!counters.equals(new Counters(node.getPathwayNodeData(), slots)))
                    throw new Refused(String.format("pathway %s (%d): its %d routes carry different counters", first.getStId(), id, nodes.size()));
                llp |= node.isLowerLevelPathway();
                for (PathwayNode up = node.getParent(); up != null; up = up.getParent()) {
                    Integer index = pathwayIndex.get(up.getPathwayId());
                    if (index == null) throw new Refused(String.format("pathway %d: its ancestor %d has no place in the hierarchies", id, up.getPathwayId()));
                    above.add(index);
                }
            }
            if (nodes.size() > 1) multiRoute++;
            Integer s = speciesIndex.get(first.getSpecies().getSpeciesID());
            species[p] = s;
            dbId[p] = exact(id);
            stId[p] = string(first.getStId());
            name[p] = string(first.getName());
            flags[p] = (byte) ((first.isInDisease() ? FLAG_IN_DISEASE : 0) | (llp ? FLAG_LLP : 0) | (nodes.size() > 1 ? FLAG_MULTI_ROUTE : 0));
            System.arraycopy(counters.totals, 0, totals, p * slots * TOTALS, slots * TOTALS);
            System.arraycopy(counters.ratios, 0, ratios, p * slots * RATIOS, slots * RATIOS);
            System.arraycopy(counters.present, 0, present, p * slots, slots);
            for (int a : above) ancestors.values.add(a);
            ancestors.endRow();
        }
        if (routes != location.elementsCount()) throw new Refused("pathway routes written " + routes + ", loaded " + location.elementsCount());
        report.put("pathways", n);
        report.put("multi-route pathways", multiRoute);
        section("pathways.species", "u32", species);
        section("pathways.dbId", dbId);
        section("pathways.stId", "u32", stId);
        section("pathways.name", "u32", name);
        sections.add(new Section("pathways.flags", "u8", flags, null, null));
        sections.add(new Section("pathways.present", "u8", present, null, null));
        section("pathways.totals", "u32", totals);
        section("pathways.ratios", ratios);
        lists("pathways.ancestors", ancestors);
    }

    /** One pathway route's counters, as analysis-core loaded them: every slot's totals, ratios and nulls. */
    private final class Counters {
        final int[] totals;
        final double[] ratios;
        final byte[] present;

        Counters(PathwayNodeData d, int slots) throws Refused {
            totals = new int[slots * TOTALS];
            ratios = new double[slots * RATIOS];
            present = new byte[slots];
            for (MainResource r : d.getResources())
                if (!resourceIndex.containsKey(r) || resourceIndex.get(r) >= mainResources)
                    throw new Refused("a pathway counts a resource that is not a main resource: " + r.getName());
            for (int slot = 0; slot < slots; slot++) {
                boolean importable = slot == SLOT_IMPORTABLE;
                MainResource r = slot < 2 ? null : (MainResource) resources.get(slot - 2);
                boolean exists = r == null || d.getResources().contains(r);
                totals[slot * TOTALS] = r == null ? d.getEntitiesCount(importable) : d.getEntitiesCount(r);
                totals[slot * TOTALS + 1] = r == null ? d.getInteractorsCount(importable) : d.getInteractorsCount(r);
                totals[slot * TOTALS + 2] = r == null ? d.getEntitiesAndInteractorsCount(importable) : d.getEntitiesAndInteractorsCount(r);
                totals[slot * TOTALS + 3] = r == null ? d.getReactionsCount(importable) : d.getReactionsCount(r);
                Double entities = r == null ? d.getEntitiesRatio(importable) : d.getEntitiesRatio(r);
                Double interactors = r == null ? d.getInteractorsRatio(importable) : d.getInteractorsRatio(r);
                Double reactions = r == null ? d.getReactionsRatio(importable) : d.getReactionsRatio(r);
                ratios[slot * RATIOS] = entities == null ? 0 : entities;
                ratios[slot * RATIOS + 1] = interactors == null ? 0 : interactors;
                ratios[slot * RATIOS + 2] = reactions == null ? 0 : reactions;
                present[slot] = (byte) ((exists ? PRESENT_COUNTER : 0) | (entities != null ? PRESENT_ENTITIES : 0)
                        | (interactors != null ? PRESENT_INTERACTORS : 0) | (reactions != null ? PRESENT_REACTIONS : 0));
            }
        }

        /** Equal totals, nulls, and ratios bit for bit. */
        @Override
        public boolean equals(Object o) {
            if (!(o instanceof Counters)) return false;
            Counters that = (Counters) o;
            if (!Arrays.equals(totals, that.totals) || !Arrays.equals(present, that.present)) return false;
            for (int i = 0; i < ratios.length; i++)
                if (Double.doubleToRawLongBits(ratios[i]) != Double.doubleToRawLongBits(that.ratios[i])) return false;
            return true;
        }

        @Override
        public int hashCode() {
            return Arrays.hashCode(totals);
        }
    }

    /** Every reaction an entity or an interactor names, by database id; one stable id each. */
    private void reactions(List<EntityNode> entities, IdentifiersMap<InteractorNode> interactors, List<String> interactorKeys) throws Refused {
        Map<Long, String> all = new TreeMap<>();
        List<MapSet<Long, AnalysisReaction>> sets = new ArrayList<>();
        for (EntityNode node : entities) if (node.getPathwayReactions() != null) sets.add(node.getPathwayReactions());
        // Each resource's own set: MapSet.values() would merge two interactors of one accession.
        for (String key : interactorKeys) {
            MapSet<Resource, InteractorNode> found = interactors.get(key);
            for (Resource r : found.keySet())
                for (InteractorNode node : found.getElements(r)) if (node.getPathwayReactions() != null) sets.add(node.getPathwayReactions());
        }
        for (MapSet<Long, AnalysisReaction> set : sets)
            for (Long pathway : set.keySet())
                for (AnalysisReaction reaction : set.getElements(pathway)) {
                    String before = all.putIfAbsent(reaction.getDbId(), reaction.getStId());
                    if (before != null && !before.equals(reaction.getStId()))
                        throw new Refused(String.format("reaction %d: two stable ids, %s and %s", reaction.getDbId(), before, reaction.getStId()));
                }
        double[] dbId = new double[all.size()];
        int[] stId = new int[all.size()];
        int i = 0;
        for (Map.Entry<Long, String> entry : all.entrySet()) {
            reactionIndex.put(entry.getKey(), i);
            dbId[i] = exact(entry.getKey());
            stId[i] = string(entry.getValue() == null ? "" : entry.getValue());
            i++;
        }
        section("reactions.dbId", dbId);
        section("reactions.stId", "u32", stId);
    }

    /**
     * Each entity node: its species, main identifier, projection to every species it has one in,
     * and per pathway its reactions. A pathway with no place in the hierarchies is skipped, as
     * analysis-core skips it, and counted.
     */
    private void entities(List<EntityNode> entities, MapSet<Long, PathwayNode> location) throws Refused {
        for (int i = 0; i < entities.size(); i++) entityIndex.put(entities.get(i), i);
        int n = entities.size();
        int[] species = new int[n], resource = new int[n], mainId = new int[n];
        Lists projection = new Lists(), pathways = new Lists(), reactions = new Lists();
        int skipped = 0, otherSpecies = 0, loaded = 0, noSpecies = 0;
        for (int e = 0; e < n; e++) {
            EntityNode node = entities.get(e);
            SpeciesNode own = node.getSpecies();
            species[e] = own == null ? -1 : speciesIndex.get(own.getSpeciesID());
            resource[e] = resourceIndex.get(node.getIdentifier().getResource());
            mainId[e] = string(node.getIdentifier().getValue().getId());
            // The projection as EntityNode.getProjection reads it: inferredFrom first, then inferredTo.
            Map<Integer, Integer> projected = new TreeMap<>();
            Set<SpeciesNode> targets = new HashSet<>(node.getInferredFrom().keySet());
            targets.addAll(node.getInferredTo().keySet());
            for (SpeciesNode target : targets) {
                // An inferred entity with no species (a small molecule's) is keyed by null, which
                // getProjection is never asked for: a projection is always to a species.
                if (target == null) {
                    noSpecies++;
                    continue;
                }
                if (own != null && own.equals(target)) continue;
                EntityNode to = node.getProjection(target);
                if (to == null) continue;
                int index = entity(to);
                Integer s = speciesIndex.get(target.getSpeciesID());
                if (s == null) throw new Refused("a projection to a species with no entity: " + target.getSpeciesID());
                projected.put(s, index);
            }
            for (Map.Entry<Integer, Integer> pair : projected.entrySet()) {
                projection.values.add(pair.getKey());
                projection.values.add(pair.getValue());
            }
            projection.endRow();
            Map<Integer, Long> rows = new TreeMap<>();
            for (Long pathway : node.getPathwayIds()) {
                loaded++;
                Integer p = pathwayIndex.get(pathway);
                if (p == null) {
                    skipped++;
                    continue;
                }
                rows.put(p, pathway);
                Set<PathwayNode> routes = location.getElements(pathway);
                if (own != null && !routes.iterator().next().getSpecies().equals(own)) otherSpecies++;
            }
            for (Map.Entry<Integer, Long> row : rows.entrySet()) {
                pathways.values.add(row.getKey());
                Set<Integer> ids = new TreeSet<>();
                for (AnalysisReaction reaction : node.getReactions(row.getValue())) ids.add(reactionIndex.get(reaction.getDbId()));
                for (int r : ids) reactions.values.add(r);
                reactions.endRow();
            }
            pathways.endRow();
        }
        if (pathways.values.size + skipped != loaded) throw new Refused("entity pathways written " + pathways.values.size + ", loaded " + loaded);
        report.put("entities", n);
        report.put("entity pathways with no place in the hierarchies, skipped", skipped);
        report.put("entity pathways in another species' hierarchy, written", otherSpecies);
        report.put("orthologues with no species, not written", noSpecies);
        section("entities.species", "i32", species);
        section("entities.resource", "u32", resource);
        section("entities.mainId", "u32", mainId);
        lists("entities.projection", projection);
        lists("entities.pathways", pathways);
        lists("entities.reactions", reactions);
    }

    private int entity(EntityNode node) throws Refused {
        Integer index = entityIndex.get(node);
        if (index == null) throw new Refused("an entity outside the loaded entities: " + node.getIdentifier().getValue().getId());
        return index;
    }

    /** Each upper-cased key, sorted by its UTF-8 bytes, to its (resource, entity) pairs. */
    private void identifiers(IdentifiersMap<EntityNode> map, List<String> keys) throws Refused {
        Lists entities = new Lists();
        long loaded = 0;
        for (String key : keys) {
            MapSet<Resource, EntityNode> found = map.get(key);
            loaded += found.elementsCount();
            List<int[]> pairs = new ArrayList<>();
            for (Resource r : found.keySet()) for (EntityNode node : found.getElements(r)) pairs.add(new int[]{resourceIndex.get(r), entity(node)});
            pairs.sort(PAIRS);
            for (int[] pair : pairs) {
                entities.values.add(pair[0]);
                entities.values.add(pair[1]);
            }
            entities.endRow();
        }
        if (entities.values.size != 2 * loaded) throw new Refused("identifier pairs written " + entities.values.size / 2 + ", loaded " + loaded);
        report.put("identifier keys", keys.size());
        keys("identifiers", keys);
        lists("identifiers.entities", entities);
    }

    /**
     * Each interactor key to its (resource, interactor) pairs, and each interactor: its accession
     * and per pathway what it interacts with (resource, main identifier) and the reactions. An
     * interactor is numbered when first met, keys in order, so the numbering is the same each run.
     */
    private void interactors(IdentifiersMap<InteractorNode> map, List<String> keys) throws Refused {
        Map<InteractorNode, Integer> index = new IdentityHashMap<>();
        List<InteractorNode> nodes = new ArrayList<>();
        Lists entities = new Lists();
        long loaded = 0;
        for (String key : keys) {
            MapSet<Resource, InteractorNode> found = map.get(key);
            loaded += found.elementsCount();
            List<Resource> rs = new ArrayList<>(found.keySet());
            rs.sort(Comparator.comparing(resourceIndex::get));
            for (Resource r : rs) {
                List<InteractorNode> sorted = new ArrayList<>(found.getElements(r));
                sorted.sort(Comparator.comparing(InteractorNode::getAccession));
                for (InteractorNode node : sorted) {
                    Integer i = index.get(node);
                    if (i == null) {
                        i = nodes.size();
                        index.put(node, i);
                        nodes.add(node);
                    }
                    entities.values.add(resourceIndex.get(r));
                    entities.values.add(i);
                }
            }
            entities.endRow();
        }
        if (entities.values.size != 2 * loaded) throw new Refused("interactor pairs written " + entities.values.size / 2 + ", loaded " + loaded);
        int[] accession = new int[nodes.size()];
        Lists pathways = new Lists(), with = new Lists(), reactions = new Lists();
        for (int i = 0; i < nodes.size(); i++) {
            InteractorNode node = nodes.get(i);
            accession[i] = string(node.getAccession());
            Map<Integer, Long> rows = new TreeMap<>();
            MapSet<Long, AnalysisReaction> pathwayReactions = node.getPathwayReactions();
            if (pathwayReactions != null) {
                for (Long pathway : pathwayReactions.keySet()) {
                    Integer p = pathwayIndex.get(pathway);
                    // analysis-core looks both up with no check: either missing fails every analysis that meets it.
                    if (p == null || node.getInteractsWith(pathway) == null)
                        throw new Refused(String.format("interactor %s: pathway %d has no place in the hierarchies, or nothing it interacts with", node.getAccession(), pathway));
                    rows.put(p, pathway);
                }
            }
            for (Map.Entry<Integer, Long> row : rows.entrySet()) {
                pathways.values.add(row.getKey());
                List<int[]> pairs = new ArrayList<>();
                for (MainIdentifier main : node.getInteractsWith(row.getValue()))
                    pairs.add(new int[]{resourceIndex.get(main.getResource()), string(main.getValue().getId())});
                pairs.sort(PAIRS);
                for (int[] pair : pairs) {
                    with.values.add(pair[0]);
                    with.values.add(pair[1]);
                }
                with.endRow();
                Set<Integer> ids = new TreeSet<>();
                for (AnalysisReaction reaction : pathwayReactions.getElements(row.getValue())) ids.add(reactionIndex.get(reaction.getDbId()));
                for (int r : ids) reactions.values.add(r);
                reactions.endRow();
            }
            pathways.endRow();
        }
        report.put("interactor keys", keys.size());
        report.put("interactors", nodes.size());
        keys("interactors", keys);
        lists("interactors.entities", entities);
        section("interactors.accession", "u32", accession);
        lists("interactors.pathways", pathways);
        lists("interactors.with", with);
        lists("interactors.reactions", reactions);
    }

    // ---- Helpers ----

    private static final Comparator<int[]> PAIRS = Comparator.<int[]>comparingInt(p -> p[0]).thenComparingInt(p -> p[1]);

    /** The entities in a fixed order: resource, identifier, species, then their modifications. */
    private static List<EntityNode> sortedEntities(Set<EntityNode> all) {
        List<EntityNode> list = new ArrayList<>(all);
        list.sort(Comparator.<EntityNode, String>comparing(n -> n.getIdentifier().getResource().getName())
                .thenComparing(n -> n.getIdentifier().getValue().getId())
                .thenComparingLong(n -> n.getSpecies() == null ? -1 : n.getSpecies().getSpeciesID())
                .thenComparing(Flat::modifications));
        return list;
    }

    private static String modifications(EntityNode node) {
        StringBuilder text = new StringBuilder();
        if (node.getModifications() != null)
            for (Modification m : node.getModifications())
                text.append(m.getCoordinate()).append(':').append(m.getPsiMod() == null ? "" : m.getPsiMod().getIdentifier()).append(',');
        return text.toString();
    }

    /** A map's keys, sorted by their UTF-8 bytes, which is how the reader searches them. */
    private static List<String> sortedKeys(IdentifiersMap<?> map) {
        List<String> keys = new ArrayList<>(map.keySet());
        keys.sort((a, b) -> Arrays.compareUnsigned(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8)));
        return keys;
    }

    private void keys(String prefix, List<String> keys) {
        ByteArrayList bytes = new ByteArrayList();
        Ints offsets = new Ints();
        offsets.add(0);
        for (String key : keys) {
            bytes.add(key.getBytes(StandardCharsets.UTF_8));
            offsets.add(bytes.size);
        }
        sections.add(new Section(prefix + ".keys", "u8", bytes.toArray(), null, null));
        section(prefix + ".keyOffsets", "u32", offsets.toArray());
    }

    private int string(String value) {
        Integer index = strings.get(value);
        if (index != null) return index;
        index = strings.size();
        strings.put(value, index);
        stringBytes.add(value.getBytes(StandardCharsets.UTF_8));
        stringOffsets.add(stringBytes.size);
        return index;
    }

    /** A database id as a double, refused unless exact. */
    private static double exact(long id) {
        if (Math.abs(id) > (1L << 53)) throw new IllegalArgumentException("a database id a double cannot hold: " + id);
        return id;
    }

    private void section(String name, String type, int[] values) {
        sections.add(new Section(name, type, null, values, null));
    }

    private void section(String name, double[] values) {
        sections.add(new Section(name, "f64", null, null, values));
    }

    private void lists(String name, Lists lists) {
        section(name + ".offsets", "u32", lists.offsets.toArray());
        section(name + ".values", "u32", lists.values.toArray());
    }

    /** A growable byte array. */
    static final class ByteArrayList {
        byte[] values = new byte[1024];
        int size;

        void add(byte[] bytes) {
            while (size + bytes.length > values.length) values = Arrays.copyOf(values, values.length * 2);
            System.arraycopy(bytes, 0, values, size, bytes.length);
            size += bytes.length;
        }

        byte[] toArray() {
            return Arrays.copyOf(values, size);
        }
    }

    // ---- Writing ----

    /** Each section's offset from the end of the header, every one on an 8-byte boundary. */
    long[] offsets() {
        long[] offsets = new long[sections.size()];
        long at = 0;
        for (int i = 0; i < sections.size(); i++) {
            offsets[i] = at;
            at = align(at + sections.get(i).byteLength());
        }
        return offsets;
    }

    private static long align(long at) {
        return (at + 7) & ~7L;
    }

    /** Every byte after the header, in order, padding included, given to the sink a buffer at a time. */
    private void body(Sink sink) throws IOException {
        long[] offsets = offsets();
        long at = 0;
        ByteBuffer buffer = ByteBuffer.allocate(1 << 16).order(ByteOrder.LITTLE_ENDIAN);
        for (int s = 0; s < sections.size(); s++) {
            Section section = sections.get(s);
            while (at < offsets[s]) {
                put(buffer, sink, 1);
                buffer.put((byte) 0);
                at++;
            }
            if (section.u8 != null) {
                buffer.flip();
                sink.accept(buffer.array(), buffer.limit());
                buffer.clear();
                sink.accept(section.u8, section.u8.length);
            } else if (section.ints != null) {
                for (int v : section.ints) {
                    put(buffer, sink, 4);
                    buffer.putInt(v);
                }
            } else {
                for (double v : section.f64) {
                    put(buffer, sink, 8);
                    buffer.putLong(Double.doubleToRawLongBits(v));
                }
            }
            at += section.byteLength();
        }
        buffer.flip();
        sink.accept(buffer.array(), buffer.limit());
    }

    private static void put(ByteBuffer buffer, Sink sink, int bytes) throws IOException {
        if (buffer.remaining() >= bytes) return;
        buffer.flip();
        sink.accept(buffer.array(), buffer.limit());
        buffer.clear();
    }

    interface Sink {
        void accept(byte[] bytes, int length) throws IOException;
    }

    /** The file: the magic, the version, the header and the sections, the digest taken over the sections first. */
    void write(OutputStream out, String analysisCore, String written) throws IOException {
        MessageDigest sha256;
        try {
            sha256 = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
        body((bytes, length) -> sha256.update(bytes, 0, length));
        StringBuilder digest = new StringBuilder();
        for (byte b : sha256.digest()) digest.append(String.format("%02x", b));
        StringBuilder json = new StringBuilder();
        json.append("{\"release\":").append(release)
                .append(",\"analysisCore\":").append(quote(analysisCore))
                .append(",\"written\":").append(quote(written))
                .append(",\"sha256\":").append(quote(digest.toString()))
                .append(",\"sections\":[");
        long[] offsets = offsets();
        for (int i = 0; i < sections.size(); i++) {
            Section s = sections.get(i);
            if (i > 0) json.append(',');
            json.append("{\"name\":").append(quote(s.name)).append(",\"type\":").append(quote(s.type))
                    .append(",\"offset\":").append(offsets[i]).append(",\"length\":").append(s.length()).append('}');
        }
        json.append("]}");
        // Spaces after the JSON, so that the sections start on an 8-byte boundary.
        while ((16 + json.toString().getBytes(StandardCharsets.UTF_8).length) % 8 != 0) json.append(' ');
        byte[] header = json.toString().getBytes(StandardCharsets.UTF_8);
        ByteBuffer start = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN);
        start.put(MAGIC.getBytes(StandardCharsets.US_ASCII)).putInt(VERSION).putInt(header.length);
        out.write(start.array());
        out.write(header);
        body((bytes, length) -> out.write(bytes, 0, length));
        out.flush();
    }

    private static String quote(String text) {
        StringBuilder rtn = new StringBuilder("\"");
        for (char c : text.toCharArray()) {
            if (c == '"' || c == '\\') rtn.append('\\').append(c);
            else if (c < 0x20) rtn.append(String.format("\\u%04x", (int) c));
            else rtn.append(c);
        }
        return rtn.append('"').toString();
    }

    public static void main(String[] args) {
        String dataFile = null;
        String out = null;
        for (int i = 0; i < args.length; i++) {
            boolean last = i + 1 == args.length;
            switch (args[i]) {
                case "--data": if (last || dataFile != null) usage(); dataFile = args[++i]; break;
                case "--out": if (last || out != null) usage(); out = args[++i]; break;
                default: usage();
            }
        }
        if (dataFile == null || out == null) usage();
        String analysisCore = System.getenv("ANALYSIS_CORE_COMMIT");
        try {
            if (analysisCore == null || analysisCore.isEmpty()) throw new IOException("ANALYSIS_CORE_COMMIT is not set");
            long start = System.nanoTime();
            DataContainer data = AnalysisDataUtils.getDataContainer(dataFile);
            long loaded = System.nanoTime();
            Flat flat = new Flat(data);
            Path dir = Paths.get(out);
            Path file = dir.resolve("analysis_v" + flat.release + ".flat");
            Path partial = dir.resolve("analysis_v" + flat.release + ".flat.partial");
            try (OutputStream stream = new BufferedOutputStream(Files.newOutputStream(partial), 1 << 20)) {
                flat.write(stream, analysisCore, Instant.now().toString());
            }
            Files.move(partial, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            long done = System.nanoTime();
            for (Map.Entry<String, Integer> entry : flat.report.entrySet()) System.err.printf("flat: %s: %d%n", entry.getKey(), entry.getValue());
            Runtime rt = Runtime.getRuntime();
            System.err.printf("flat: %s, %d bytes; loaded in %.1f s, written in %.1f s; heap in use at the end %d MiB%n",
                    file.getFileName(), Files.size(file), (loaded - start) / 1e9, (done - loaded) / 1e9,
                    (rt.totalMemory() - rt.freeMemory()) >> 20);
            System.exit(0);
        } catch (Refused e) {
            System.err.println("flat: refused: " + e.getMessage());
            System.exit(1);
        } catch (Exception e) {
            System.err.println("flat: " + e);
            e.printStackTrace();
            System.exit(2);
        }
    }

    private static void usage() {
        System.err.println("usage: Dump flat --data analysis.bin --out DIR");
        System.exit(3);
    }
}
