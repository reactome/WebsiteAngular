package org.reactome.server.analysis.core.data;

import org.junit.BeforeClass;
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

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;

/**
 * dump's n, counted by hand on a release made here (spec 040 T007): two human pathways, a
 * handful of entities and two interactors, built as analysis-core's own builder builds them
 * (Main.calculateNumbersInHierarchyNodesForMainResources, then the counters), and analysed by
 * analysis-core itself. Every row dump prints has passed its check against analysis-core's own
 * p-value; these say the n is the one counted by hand.
 *
 * The submission, and what each submitted identifier is:
 * <pre>
 *   P00001     human UniProt, in R-HSA-1
 *   GENE1      a gene name of P00001: the same main identifier again
 *   P00002     human UniProt, in R-HSA-2; also an interactor of P00001 in R-HSA-1
 *   15377      ChEBI, no species, in R-HSA-1
 *   P00003     human UniProt in no pathway: found, so in the sample, in no pathway's rows
 *   Q00005     mouse UniProt, inferred from P00001: P00001 again when projected to human
 *   Q99999     no entity; an interactor of P00001 in R-HSA-1
 *   NOTFOUND1, NOTFOUND2
 * </pre>
 * Interactors off, projected to human: the main identifiers are P00001, P00002, P00003 (UniProt)
 * and 15377 (ChEBI), and Q99999 and the two NOTFOUNDs are not found: n is 4 + 3 = 7 in TOTAL,
 * 3 + 3 = 6 in UNIPROT, 1 + 3 = 4 in CHEBI. Interactors on, Q99999 is found through its
 * interaction, a fifth main identifier (UniProt, the resource of what it interacts with), and
 * P00002 as an interactor is P00002 again: 5 + 2 = 7, 4 + 2 = 6, 1 + 2 = 3. The trial's count,
 * which left out what was found through an interactor, gave 4 + 2 = 6 in TOTAL there. Projection
 * off, Q00005 is a main identifier of its own, a mouse one in no pathway: 5 + 3 = 8 in TOTAL.
 */
public class DumpTest {

    private static final String INPUT = "P00001\nGENE1\nP00002\n15377\nP00003\nQ00005\nQ99999\nNOTFOUND1\nNOTFOUND2\n";

    private static Dump dump;

    @BeforeClass
    public static void release() throws Exception {
        SpeciesNode human = SpeciesNodeFactory.getSpeciesNode(SpeciesNodeFactory.HUMAN_DB_ID, SpeciesNodeFactory.HUMAN_TAX_ID, SpeciesNodeFactory.HUMAN_STR);
        SpeciesNode mouse = SpeciesNodeFactory.getSpeciesNode(48892L, "10090", "Mus musculus");
        MainResource uniprot = (MainResource) ResourceFactory.getResource("UNIPROT");
        MainResource chebi = (MainResource) ResourceFactory.getResource("CHEBI");

        PathwayHierarchy hierarchy = new PathwayHierarchy(human);
        MapSet<Long, PathwayNode> location = new MapSet<>();
        for (long id = 1; id <= 3; id++) {
            PathwayRoot root = new PathwayRoot(hierarchy, "R-HSA-" + id, id, "Pathway " + id, true, false, (int) id, "TopLevelPathway");
            root.setLowerLevelPathway(true);
            hierarchy.getChildren().add(root);
            location.add(id, root);
        }
        Map<SpeciesNode, PathwayHierarchy> hierarchies = new HashMap<>();
        hierarchies.put(human, hierarchy);
        hierarchies.put(mouse, new PathwayHierarchy(mouse));

        EntitiesContainer entities = new EntitiesContainer();
        IdentifiersMap<EntityNode> entitiesMap = new IdentifiersMap<>();
        EntityNode p1 = entity(entities, entitiesMap, human, uniprot, "P00001", 1L, 2L);
        entitiesMap.add("GENE1", ResourceFactory.getResource("HGNC"), p1);
        EntityNode p2 = entity(entities, entitiesMap, human, uniprot, "P00002", 2L);
        entity(entities, entitiesMap, null, chebi, "15377", 1L);
        entity(entities, entitiesMap, human, uniprot, "P00003");
        // Pathway 3 holds the rest of the species' entities, so no ratio is 1.
        for (int i = 10; i < 20; i++) entity(entities, entitiesMap, human, uniprot, "P000" + i, 3L);
        entity(entities, entitiesMap, human, chebi, "16000", 3L);
        EntityNode q5 = entity(entities, entitiesMap, mouse, uniprot, "Q00005");
        q5.addInferredFrom(p1);

        IdentifiersMap<InteractorNode> interactorsMap = new IdentifiersMap<>();
        interactor(interactorsMap, uniprot, "Q99999", p1, 1L);
        interactor(interactorsMap, uniprot, "P00002", p1, 1L);
        // Found through an interactor alone, in a pathway with no entity of the submission.
        interactor(interactorsMap, uniprot, "Q88888", entitiesMap.get("P00010").values().iterator().next(), 3L);

        for (EntityNode node : entities.getAllNodes())
            for (Long pathway : node.getPathwayIds())
                for (PathwayNode pNode : location.getElements(pathway))
                    pNode.process(node.getIdentifier(), node.getReactions(pathway));
        for (InteractorNode node : interactorsMap.values())
            for (Long pathway : node.getPathwayReactions().keySet())
                for (MainIdentifier with : node.getInteractsWith(pathway))
                    for (PathwayNode pNode : location.getElements(pathway))
                        pNode.processInteractor(new InteractorIdentifier(node.getAccession()), with, node.getPathwayReactions().getElements(pathway));
        for (PathwayHierarchy h : hierarchies.values()) h.setCountersAndCleanUp();

        DataContainer data = new DataContainer(new DatabaseInfo("test", 99, 0L), hierarchies, location, entities, entitiesMap, interactorsMap);
        data.initialize();
        dump = new Dump(data);
    }

    private static EntityNode entity(EntitiesContainer entities, IdentifiersMap<EntityNode> map, SpeciesNode species,
                                     MainResource resource, String id, Long... pathways) {
        EntityNode node = entities.add(new EntityNode(species, resource, id, new ArrayList<>()));
        MapSet<Long, AnalysisReaction> reactions = new MapSet<>();
        for (Long pathway : pathways) reactions.add(pathway, new AnalysisReaction(100 + pathway, "R-HSA-" + (100 + pathway)));
        node.addPathwayReactions(reactions);
        map.add(id, resource, node);
        return node;
    }

    private static void interactor(IdentifiersMap<InteractorNode> map, MainResource resource, String accession, EntityNode with, Long pathway) {
        InteractorNode node = new InteractorNode(accession);
        node.addInteractsWith(pathway, with.getIdentifier());
        MapSet<Long, AnalysisReaction> reactions = new MapSet<>();
        reactions.add(pathway, new AnalysisReaction(100 + pathway, "R-HSA-" + (100 + pathway)));
        node.addPathwayReactions(reactions);
        map.add(accession, resource, node);
    }

    /** n by resource for one pathway's rows, every resource's the same across pathways. */
    private static Map<String, Integer> n(boolean projection, boolean interactors) throws Exception {
        List<Dump.Row> rows = dump.stats(new Dump.Analysis("fixture", INPUT, null, projection, interactors)).rows;
        Map<String, Integer> n = new HashMap<>();
        for (Dump.Row row : rows) {
            Integer before = n.put(row.resource, row.n);
            if (before != null) assertEquals(row.resource, (int) before, row.n);
        }
        return n;
    }

    @Test
    public void interactorsOff() throws Exception {
        Map<String, Integer> n = n(true, false);
        assertEquals(7, (int) n.get("TOTAL"));
        assertEquals(7, (int) n.get("TOTAL-importable"));
        assertEquals(6, (int) n.get("UNIPROT"));
        assertEquals(4, (int) n.get("CHEBI"));
    }

    @Test
    public void interactorsOn() throws Exception {
        Map<String, Integer> n = n(true, true);
        assertEquals(7, (int) n.get("TOTAL"));
        assertEquals(7, (int) n.get("TOTAL-importable"));
        assertEquals(6, (int) n.get("UNIPROT"));
        assertEquals(3, (int) n.get("CHEBI"));
    }

    @Test
    public void projectionOff() throws Exception {
        assertEquals(8, (int) n(false, false).get("TOTAL"));
    }

    /** k with interactors on: R-HSA-1 holds P00001 and 15377 as entities, and Q99999 and P00002 through P00001. */
    @Test
    public void foundWithInteractors() throws Exception {
        Map<String, Integer> k = new HashMap<>();
        for (Dump.Row row : dump.stats(new Dump.Analysis("fixture", INPUT, null, true, true)).rows)
            if (row.stId.equals("R-HSA-1")) k.put(row.resource, row.k);
        assertEquals(4, (int) k.get("TOTAL"));
        assertEquals(3, (int) k.get("UNIPROT"));
        assertEquals(1, (int) k.get("CHEBI"));
    }

    /**
     * What result.json cannot show: P00003, found and in no pathway (projection off, the mouse
     * Q00005 too); and Q88888, found through an interactor alone in R-HSA-3, a pathway with no
     * entity found, which result.json leaves out, as the row's entities say.
     */
    @Test
    public void unplacedAndInteractorOnly() throws Exception {
        assertEquals(List.of("fixture\tUNIPROT\tP00003"), dump.stats(new Dump.Analysis("fixture", INPUT, null, true, true)).unplaced);
        assertEquals(List.of("fixture\tUNIPROT\tP00003", "fixture\tUNIPROT\tQ00005"),
                dump.stats(new Dump.Analysis("fixture", INPUT, null, false, false)).unplaced);
        Dump.Stats alone = dump.stats(new Dump.Analysis("alone", "Q88888\n", null, true, true));
        assertEquals(List.of("alone\tUNIPROT\tQ88888"), alone.unplaced);
        for (Dump.Row row : alone.rows) {
            assertEquals("R-HSA-3", row.stId);
            assertEquals(0, row.entities);
            assertEquals(1, row.n);
        }
    }

    @Test
    public void routesAndIdentifiers() {
        Set<String> routes = dump.routes();
        assertEquals(3, routes.size());
        assertEquals("R-HSA-1\tR-HSA-1\ttrue", routes.iterator().next());
        List<String> mouse = dump.identifiers(48892L);
        assertEquals("Q00005", mouse.get(mouse.size() - 1));
        assertEquals(5, mouse.size());
    }
}
