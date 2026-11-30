package org.reactome.server.library.tokens;

/** A token whose file would be larger than node's store can read ({@link ConvertTokens#MAX_JSON_BYTES}). */
final class TokenTooLargeException extends RuntimeException {
    TokenTooLargeException() {
        super("larger than node can read");
    }
}
