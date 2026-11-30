// Copied from reactome/interactors-core at 7513f42 (interactor-core 1.1.5), src/main/java/org/reactome/server/interactors/model/CustomPsicquicResource.java,
// for the token conversion (spec 033 T017). Unchanged below this note: the stored token files
// name this class, so its package, name and fields must stay as they are. The original has no
// licence header, and its repository no licence file.
package org.reactome.server.interactors.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import org.reactome.server.interactors.tuple.model.Summary;

/**
 * @author Antonio Fabregat <fabregat@ebi.ac.uk>
 */
public class CustomPsicquicResource {

    private Summary summary;
    private String url;

    public CustomPsicquicResource(String name, String url, String token) {
        this.summary = new Summary();
        this.summary.setName(name);
        this.summary.setToken(token);
        this.url = url;
    }

    public Summary getSummary() {
        return summary;
    }

    @JsonIgnore
    public String getUrl() {
        return url;
    }
}
