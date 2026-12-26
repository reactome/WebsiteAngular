package org.reactome.server.analysis.core.data;

import org.junit.Test;
import org.reactome.server.analysis.core.model.AnalysisReaction;
import org.reactome.server.analysis.core.model.DataContainer;
import org.reactome.server.analysis.core.model.DatabaseInfo;
import org.reactome.server.analysis.core.model.EntitiesContainer;
import org.reactome.server.analysis.core.model.EntityNode;
import org.reactome.server.analysis.core.model.IdentifiersMap;
import org.reactome.server.analysis.core.model.InteractorNode;
import org.reactome.server.analysis.core.model.PathwayHierarchy;
import org.reactome.server.analysis.core.model.PathwayNode;
import org.reactome.server.analysis.core.model.PathwayRoot;
import org.reactome.server.analysis.core.model.SpeciesNode;
import org.reactome.server.analysis.core.model.SpeciesNodeFactory;
import org.reactome.server.analysis.core.model.identifier.InteractorIdentifier;
import org.reactome.server.analysis.core.model.identifier.MainIdentifier;
import org.reactome.server.analysis.core.model.resource.MainResource;
import org.reactome.server.analysis.core.model.resource.ResourceFactory;
import org.reactome.server.analysis.core.util.MapSet;
import org.reactome.server.graph.domain.model.Pathway;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The flat file (spec 040 T027), written from a release made here as analysis-core's own builder
 * makes one (as {@link DumpTest} does): human and mouse hierarchies, R-HSA-3 on two routes (under
 * R-HSA-1 and under R-HSA-2), an orthologue, a ChEBI entity with no species, an entity in a
 * pathway with no place in the hierarchies, and an interactor.
 *
 * <p>The file it writes is the fixture the Node reader's specs read,
 * {@code src/test/resources/fixture.flat}, held here byte for byte. To write it again after a
 * change of format: {@code mvn test -Dtest=FlatTest -Dflat.fixture=<path to that file>}.
 */
public class FlatTest {

    static final String WRITTEN = "2026-12-26T00:00:00Z";
    static final String ANALYSIS_CORE = "fixture";

    /** What a release is given that the exporter must refuse, or nothing. */
    enum Defect {
        NONE,
        /** One route of R-HSA-3 is given an entity the other has not. */
        COUNTERS,
        /** Pathway 3 also placed in the mouse hierarchy. */
        SPECIES,
        /** A third route of pathway 3 under another stable id. */
        STABLE_ID,
        /** A third route of pathway 3 under another name. */
        NAME,
        /** A third route of pathway 3 in disease, where the others are not. */
        IN_DISEASE,
        /** A pathway whose parent has no place in the hierarchies. */
        ANCESTOR,
        /** An interactor in pathway 999, which no hierarchy holds. */
        INTERACTOR_PATHWAY,
        /** A key naming an entity not among those loaded. */
        OUTSIDE_ENTITY,
        /** Reaction 101 under a second stable id. */
        TWO_STABLE_IDS
    }

    static DataContainer release(boolean skewed) {
        return release(skewed ? Defect.COUNTERS : Defect.NONE);
    }

    static DataContainer release(Defect defect) {
        SpeciesNode human = SpeciesNodeFactory.getSpeciesNode(SpeciesNodeFactory.HUMAN_DB_ID, SpeciesNodeFactory.HUMAN_TAX_ID, SpeciesNodeFactory.HUMAN_STR);
        SpeciesNode mouse = SpeciesNodeFactory.getSpeciesNode(48892L, "10090", "Mus musculus");
        MainResource uniprot = (MainResource) ResourceFactory.getResource("UNIPROT");
        MainResource chebi = (MainResource) ResourceFactory.getResource("CHEBI");

        PathwayHierarchy humans = new PathwayHierarchy(human);
        PathwayHierarchy mice = new PathwayHierarchy(mouse);
        MapSet<Long, PathwayNode> location = new MapSet<>();
        PathwayRoot r1 = root(humans, location, "R-HSA-1", 1L, false);
        PathwayRoot r2 = root(humans, location, "R-HSA-2", 2L, true);
        PathwayNode r3a = child(r1, location, "R-HSA-3", 3L);
        PathwayNode r3b = child(r2, location, "R-HSA-3", 3L);
        r3a.setLowerLevelPathway(true);
        root(mice, location, "R-MMU-10", 10L, false).setLowerLevelPathway(true);
        switch (defect) {
            case SPECIES: root(mice, location, "R-HSA-3", 3L, false); break;
            case STABLE_ID: child(r1, location, "R-HSA-3X", 3L, "Pathway R-HSA-3", false); break;
            case NAME: child(r1, location, "R-HSA-3", 3L, "Another name", false); break;
            case IN_DISEASE: child(r1, location, "R-HSA-3", 3L, "Pathway R-HSA-3", true); break;
            case ANCESTOR: {
                PathwayRoot unplaced = new PathwayRoot(humans, "R-HSA-50", 50L, "Pathway R-HSA-50", true, false, 50, "TopLevelPathway");
                humans.getChildren().add(unplaced);
                child(unplaced, location, "R-HSA-51", 51L);
                break;
            }
            default: break;
        }
        Map<SpeciesNode, PathwayHierarchy> hierarchies = new HashMap<>();
        hierarchies.put(human, humans);
        hierarchies.put(mouse, mice);

        EntitiesContainer entities = new EntitiesContainer();
        IdentifiersMap<EntityNode> entitiesMap = new IdentifiersMap<>();
        EntityNode p1 = DumpTest.entity(entities, entitiesMap, human, uniprot, "P00001", 3L);
        entitiesMap.add("GENE1", ResourceFactory.getResource("HGNC"), p1);
        DumpTest.entity(entities, entitiesMap, human, uniprot, "P00002", 1L);
        DumpTest.entity(entities, entitiesMap, null, chebi, "15377", 1L, 10L);
        // In pathway 999, which no hierarchy holds: skipped, as analysis-core skips it.
        DumpTest.entity(entities, entitiesMap, human, uniprot, "P00004", 2L, 999L);
        EntityNode q5 = DumpTest.entity(entities, entitiesMap, mouse, uniprot, "Q00005", 10L);
        q5.addInferredFrom(p1);
        if (defect == Defect.OUTSIDE_ENTITY)
            entitiesMap.add("LOST", uniprot, new EntityNode(human, uniprot, "P00077", new ArrayList<>()));
        if (defect == Defect.TWO_STABLE_IDS) {
            EntityNode p8 = DumpTest.entity(entities, entitiesMap, human, uniprot, "P00008", 2L);
            MapSet<Long, AnalysisReaction> other = new MapSet<>();
            other.add(1L, new AnalysisReaction(101L, "R-HSA-OTHER"));
            p8.addPathwayReactions(other);
        }

        IdentifiersMap<InteractorNode> interactorsMap = new IdentifiersMap<>();
        DumpTest.interactor(interactorsMap, uniprot, "Q99999", p1, 3L);
        if (defect == Defect.INTERACTOR_PATHWAY) DumpTest.interactor(interactorsMap, uniprot, "Q77777", p1, 999L);

        for (EntityNode node : entities.getAllNodes())
            for (Long pathway : node.getPathwayIds()) {
                Set<PathwayNode> routes = location.getElements(pathway);
                if (routes == null) continue;
                for (PathwayNode pNode : routes) pNode.process(node.getIdentifier(), node.getReactions(pathway));
            }
        for (InteractorNode node : interactorsMap.values())
            for (Long pathway : node.getPathwayReactions().keySet()) {
                Set<PathwayNode> routes = location.getElements(pathway);
                if (routes == null) continue;
                for (MainIdentifier with : node.getInteractsWith(pathway))
                    for (PathwayNode pNode : routes)
                        pNode.processInteractor(new InteractorIdentifier(node.getAccession()), with, node.getPathwayReactions().getElements(pathway));
            }
        if (defect == Defect.COUNTERS) {
            Set<AnalysisReaction> reactions = Set.of(new AnalysisReaction(200L, "R-HSA-200"));
            r3b.process(new MainIdentifier(uniprot, new org.reactome.server.analysis.core.model.AnalysisIdentifier("P00009")), reactions);
        }
        for (PathwayHierarchy h : hierarchies.values()) h.setCountersAndCleanUp();

        DataContainer data = new DataContainer(new DatabaseInfo("test", 99, 0L), hierarchies, location, entities, entitiesMap, interactorsMap);
        data.initialize();
        return data;
    }

    private static PathwayRoot root(PathwayHierarchy hierarchy, MapSet<Long, PathwayNode> location, String stId, long id, boolean inDisease) {
        PathwayRoot root = new PathwayRoot(hierarchy, stId, id, "Pathway " + stId, true, inDisease, (int) id, "TopLevelPathway");
        hierarchy.getChildren().add(root);
        location.add(id, root);
        return root;
    }

    private static PathwayNode child(PathwayNode parent, MapSet<Long, PathwayNode> location, String stId, long id) {
        return child(parent, location, stId, id, "Pathway " + stId, false);
    }

    private static PathwayNode child(PathwayNode parent, MapSet<Long, PathwayNode> location, String stId, long id, String name, boolean inDisease) {
        Pathway p = new Pathway();
        p.setStId(stId);
        p.setDbId(id);
        p.setDisplayName(name);
        p.setHasDiagram(false);
        p.setIsInDisease(inDisease);
        PathwayNode node = parent.addChild(p, 1);
        location.add(id, node);
        return node;
    }

    static byte[] bytes(Flat flat) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        flat.write(out, ANALYSIS_CORE, WRITTEN);
        return out.toByteArray();
    }

    /** The fixture the Node reader's specs read is what this writes, byte for byte. */
    @Test
    public void writesTheFixture() throws Exception {
        byte[] written = bytes(new Flat(release(false)));
        String to = System.getProperty("flat.fixture");
        if (to != null && !to.isEmpty()) {
            Files.write(Paths.get(to), written);
            return;
        }
        try (InputStream fixture = FlatTest.class.getResourceAsStream("/fixture.flat")) {
            assertNotNull("src/test/resources/fixture.flat", fixture);
            assertArrayEquals("the fixture is not what the exporter writes: write it again (FlatTest's comment)", fixture.readAllBytes(), written);
        }
    }

    /** The same data, the same bytes, whatever order the loaded sets give. */
    @Test
    public void writesTheSameBytesEachTime() throws Exception {
        assertArrayEquals(bytes(new Flat(release(false))), bytes(new Flat(release(false))));
    }

    /** The layout: magic, version, header length, the header, and the digest of every byte after it. */
    @Test
    public void layoutAndDigest() throws Exception {
        Flat flat = new Flat(release(false));
        byte[] file = bytes(flat);
        ByteBuffer start = ByteBuffer.wrap(file, 0, 16).order(ByteOrder.LITTLE_ENDIAN);
        byte[] magic = new byte[8];
        start.get(magic);
        assertEquals("RANLYS01", new String(magic, StandardCharsets.US_ASCII));
        assertEquals(1, start.getInt());
        int length = start.getInt();
        assertEquals(0, (16 + length) % 8);
        String header = new String(file, 16, length, StandardCharsets.UTF_8);
        MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
        sha256.update(file, 16 + length, file.length - 16 - length);
        StringBuilder hex = new StringBuilder();
        for (byte b : sha256.digest()) hex.append(String.format("%02x", b));
        assertTrue(header, header.startsWith("{\"release\":99,\"analysisCore\":\"fixture\",\"written\":\"" + WRITTEN + "\",\"sha256\":\"" + hex + "\""));
        long[] offsets = flat.offsets();
        for (long offset : offsets) assertEquals(0, offset % 8);
    }

    /** What the run reports: the multi-route pathway, and the entity's pathway no hierarchy holds. */
    @Test
    public void report() throws Exception {
        Map<String, Integer> report = new Flat(release(false)).report;
        assertEquals(4, (int) report.get("pathways"));
        assertEquals(1, (int) report.get("multi-route pathways"));
        assertEquals(1, (int) report.get("entity pathways with no place in the hierarchies, skipped"));
        // The ChEBI entity has no species; Q00005, mouse, in a mouse pathway: none in another's.
        assertEquals(0, (int) report.get("entity pathways in another species' hierarchy, written"));
        assertEquals(5, (int) report.get("entities"));
        assertEquals(1, (int) report.get("interactors"));
    }

    private static String refusal(Defect defect) {
        try {
            new Flat(release(defect));
            fail("written with " + defect);
            return null;
        } catch (Flat.Refused e) {
            return e.getMessage();
        }
    }

    /** A multi-route pathway whose routes disagree is refused: nothing is written. */
    @Test
    public void refusesRoutesThatDisagree() {
        assertEquals("pathway R-HSA-3 (3): its 2 routes carry different counters", refusal(Defect.COUNTERS));
        String differ = "pathway 3: its routes differ in species, stable id, name or inDisease";
        assertEquals(differ, refusal(Defect.SPECIES));
        assertEquals(differ, refusal(Defect.STABLE_ID));
        assertEquals(differ, refusal(Defect.NAME));
        assertEquals(differ, refusal(Defect.IN_DISEASE));
    }

    /** What analysis-core could not place, or would fail on, is refused. */
    @Test
    public void refusesWhatHasNoPlace() {
        assertEquals("pathway 51: its ancestor 50 has no place in the hierarchies", refusal(Defect.ANCESTOR));
        assertEquals("interactor Q77777: pathway 999 has no place in the hierarchies, or nothing it interacts with",
                refusal(Defect.INTERACTOR_PATHWAY));
        assertEquals("an entity outside the loaded entities: P00077", refusal(Defect.OUTSIDE_ENTITY));
        assertEquals("reaction 101: two stable ids, R-HSA-101 and R-HSA-OTHER", refusal(Defect.TWO_STABLE_IDS));
    }

    /** The file is written beside, then moved into place; the other file goes if the writing fails. */
    @Test
    public void writesTheFileOrLeavesNothing() throws Exception {
        Flat flat = new Flat(release(false));
        java.nio.file.Path dir = Files.createTempDirectory("flat");
        try {
            java.nio.file.Path file = flat.writeFile(dir, ANALYSIS_CORE, WRITTEN);
            assertEquals("analysis_v99.flat", file.getFileName().toString());
            assertArrayEquals(bytes(flat), Files.readAllBytes(file));
            Files.delete(file);
            try {
                // No analysis-core commit: the header cannot be written.
                flat.writeFile(dir, null, WRITTEN);
                fail("written with no analysis-core commit");
            } catch (NullPointerException expected) {
                // as it should
            }
            try (java.util.stream.Stream<java.nio.file.Path> left = Files.list(dir)) {
                assertEquals(0, left.count());
            }
        } finally {
            Files.deleteIfExists(dir.resolve("analysis_v99.flat"));
            Files.deleteIfExists(dir.resolve("analysis_v99.flat.partial"));
            Files.delete(dir);
        }
    }

    /** The sections, by name, in the order written. */
    @Test
    public void sections() throws Exception {
        List<Flat.Section> sections = new Flat(release(false)).sections;
        StringBuilder names = new StringBuilder();
        for (Flat.Section s : sections) names.append(s.name).append(':').append(s.type).append(' ');
        assertEquals("resources.name:u32 resources.kind:u8 species.dbId:f64 species.name:u32 species.taxId:u32 "
                + "pathways.species:u32 pathways.dbId:f64 pathways.stId:u32 pathways.name:u32 pathways.flags:u8 pathways.present:u8 "
                + "pathways.totals:u32 pathways.ratios:f64 pathways.ancestors.offsets:u32 pathways.ancestors.values:u32 "
                + "reactions.dbId:f64 reactions.stId:u32 "
                + "entities.species:i32 entities.resource:u32 entities.mainId:u32 entities.projection.offsets:u32 entities.projection.values:u32 "
                + "entities.pathways.offsets:u32 entities.pathways.values:u32 entities.reactions.offsets:u32 entities.reactions.values:u32 "
                + "identifiers.keys:u8 identifiers.keyOffsets:u32 identifiers.entities.offsets:u32 identifiers.entities.values:u32 "
                + "interactors.keys:u8 interactors.keyOffsets:u32 interactors.entities.offsets:u32 interactors.entities.values:u32 "
                + "interactors.accession:u32 interactors.pathways.offsets:u32 interactors.pathways.values:u32 "
                + "interactors.with.offsets:u32 interactors.with.values:u32 interactors.reactions.offsets:u32 interactors.reactions.values:u32 "
                + "strings.offsets:u32 strings.values:u8 ", names.toString());
    }
}
