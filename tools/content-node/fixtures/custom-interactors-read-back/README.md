# Uploads whose stored sets Java reads back in another order

Two placeholder tuple files, and for each the order the deployed Java service's stored sets come back in (spec 033 T023, contracts/token-store.md, "Read back is not as written"):

- **`tuple-12.txt`** and **`tuple-24.txt`:** P04637 paired with 12 and with 24 other accessions. A set filled one pair at a time grows at its 13th pair and its 25th; Kryo makes a set of `n` read back as `new HashSet<>(Math.max((int) (n / .75f) + 1, 16))`, which for 12 and 24 has twice the buckets, so P04637's pairs come back in another order.
- **`<case>.java.json`:** `readBack`, each identifier's pairs as `"A B"` in the order a token read sees them, and `written`, the order as the parser left them, by `../ReadBackProbe.java`: the file parsed by interactor-core's `ParserUtils`, written with `TupleManager.saveToken`'s Kryo set-up and read with `readToken`'s, into memory, on JDK 11 with the deployed service's `WEB-INF/lib`. No request was made to a running service.

To make them again: compile `ReadBackProbe.java` against the service's `WEB-INF/lib` and run `java -cp '<lib>/*:.' ReadBackProbe tuple-12.txt placeholder-tuple-12`.
