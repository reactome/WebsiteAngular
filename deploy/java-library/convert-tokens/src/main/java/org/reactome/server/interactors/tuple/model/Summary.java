// Copied from reactome/interactors-core at 7513f42 (interactor-core 1.1.5), src/main/java/org/reactome/server/interactors/tuple/model/Summary.java,
// for the token conversion (spec 033 T017). Unchanged below this note: the stored token files
// name this class, so its package, name and fields must stay as they are. The original has no
// licence header, and its repository no licence file.
package org.reactome.server.interactors.tuple.model;

/**
 * @author Guilherme S Viteri <gviteri@ebi.ac.uk>
 */

public class Summary {

    private String token;

    private Integer interactors;
    private Integer interactions;
    private String fileName;
    private String name;

    public String getToken() {
        return token;
    }

    public void setToken(String token) {
        this.token = token;
    }

    public Integer getInteractors() {
        return interactors;
    }

    public void setInteractors(Integer interactors) {
        this.interactors = interactors;
    }

    public Integer getInteractions() {
        return interactions;
    }

    public void setInteractions(Integer interactions) {
        this.interactions = interactions;
    }

    public String getFileName() {
        return fileName;
    }

    public void setFileName(String fileName) {
        this.fileName = fileName;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    @Override
    public String toString() {
        return "Summary{" +
                "token='" + token + '\'' +
                ", interactors=" + interactors +
                ", interactions=" + interactions +
                ", fileName='" + fileName + '\'' +
                ", name='" + name + '\'' +
                '}';
    }
}
