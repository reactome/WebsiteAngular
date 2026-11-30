package org.reactome.server.library.tokens;

/**
 * A stored object the contract has no place for (contracts/token-store.md): the conversion of its token fails,
 * so it is looked at, rather than written short. The message names what was found, never what it holds.
 */
final class UnconvertibleTokenException extends RuntimeException {
    UnconvertibleTokenException(String message) {
        super(message);
    }
}
