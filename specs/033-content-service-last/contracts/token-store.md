# Contract: the token store

One file per token, `<token>.json`, UTF-8, in the folder the deployment names. Written by the one-time conversion for existing tokens, and by node for new ones. Removed only by the store's bound (research R5), as Java's checker removes them.

A token is either an upload's (32 lower-case hexadecimal digits) or a custom PSICQUIC service's (`PSI-` and a signed integer). A file name that is neither is never read or written.

```text
{
  "format": 1,
  "kind": "pairs" | "psicquic",
  "summary": { "token": "...", "interactors": <int>, "interactions": <int>, "fileName": "..." | null, "name": "..." },
                                                   // kind "psicquic": { "token": "...", "name": "..." }
  "warnings": [ ...as Java's answer writes them, in order; none is [] ],

  // kind "pairs":
  "pairs": [
    { "idA": "...", "aliasA": "..." | null, "idB": "...", "aliasB": "..." | null,
      "confidence": <number> | "NaN" | "Infinity" | "-Infinity" | "-0.0" | null,
      "evidence": [ "..." ] }                     // none is []
  ],
  "byIdentifier": {
    "<identifier>": [ <index into pairs>, ... ]   // the order Java's stored set yields
  },

  // kind "psicquic":
  "url": "..."                                     // with the "/" Java adds
}
```

**Rules:**

- **`byIdentifier` is what node answers from.** For each identifier, it lists that identifier's pairs in the order Java's stored set (`CustomResource`'s radix tree of `Set<TreeInteraction>`) yields them **once read back from its file**, which is the set every token read answers from. Node then rebuilds Java's `HashSet<CustomInteraction>` from that sequence, which decides which duplicate survives and the order of equal scores (research R5). The conversion writes it from Java's own iteration of the set read back.
- **Read back is not as written.** Kryo makes each set again as `new HashSet<>(Math.max((int) (n / .75f) + 1, 16))` and adds its pairs in their written order, so a set of 12, 24, 48… pairs (where a set filled one by one has not yet doubled) has twice the buckets it was written with, and can yield its pairs in another order; two pairs of one score whose `CustomInteraction`s share a bucket are then answered the other way round (T017's test corpus holds such a set). For a new upload, node must write the order the set read back yields: each set's pairs, in the order the parse's set yields them, added to a set of Kryo's capacity. T019's spec compared node's order with the parse's sets as written, which agree except at those sizes; T023 writes the order read back.
- **`pairs`** holds each `TreeInteraction` the sets hold once, in the order first met in `byIdentifier`: one object under several identifiers (its A, B and their aliases) is one pair, and two equal ones (A-B and B-A, which the extended parser can store both of) are two. A pair no set holds is not written.
- **`confidence`** is written as Java's `Double` writes it: 1.0 for a two-column tuple, the file's own value for the extended format, the computed score for PSI-MITAB. Every double is kept. A double JSON has no number for is the string Jackson writes for it in Java's answers (`WRITE_NAN_AS_STRINGS`, on by default and left on by content-service's `ObjectMapperConfig`; checked with jackson-databind 2.13.4.2 on JDK 11): `"NaN"`, `"Infinity"`, `"-Infinity"`. The extended format keeps a `NaN` score (its check `score < 0.45` is false for it), so these occur. Negative zero is the number `-0.0` as Jackson writes it, or the string `"-0.0"`, which node writes because `JSON.stringify` drops the sign; both read as negative zero. Any other string is a malformed file.
- **Every field the stored classes have is written.** interactor-core 1.1.5's `TupleResult` holds the summary, the `CustomResource` (its radix tree) and the warnings; `Summary` the token, the two counts, the file name and the name; `TreeInteraction` the score, the evidence, the two identifiers and their aliases; `CustomPsicquicResource` the summary and the address. Kryo stores fields, so a stored object holds these and nothing else. The conversion fails a token whose object does not fit this shape (another class, a pair without both identifiers, a list holding a null, a summary with no name or naming another token, a custom service's summary with an upload's fields), rather than write it short; T018's runs on the real stores say whether any does.
- **A file node can read whole.** Node reads a token's file into one string, which V8 holds to 2^29 − 24 (536,870,888) UTF-16 units, never more than the file's UTF-8 bytes. The conversion refuses a token whose file would be larger than 500,000,000 bytes (`ConvertTokens.MAX_JSON_BYTES`): it fails with `TokenTooLargeException`, and nothing is written for it. That limit is the string's, not memory's: parsed, a file takes four to five times its size in node's heap, so T018 judges each server's `largest` against the content service's heap too, and a file of hundreds of megabytes is a question for the owner before the route moves. The conversion itself runs in the image's 1 GB heap unless given more (`-e JAVA_TOOL_OPTIONS=-Xmx4g`); a token too large for that heap fails with `OutOfMemoryError` and is then not counted in `largest`, so T018 runs it again with a larger heap on a fresh copy. Node holds its own uploads to the same bound (T023): it writes a file in pieces, never as one string, and refuses an upload whose file would pass 500,000,000 bytes (the 413, nothing kept).
- **A file is never changed once written.** A custom PSICQUIC registration whose token already names a different service is refused (research R5), where Java overwrites.

**The folder and its files:**

- **The folder is the deployment's.** Node never creates it: a folder that is not there is the 503, as an unset `CUSTOM_INTERACTORS` is.
- **A token's file is a regular file, or the token is unknown.** What is at `<token>.json` and is not a regular file node can read (a folder, a link, a socket or pipe, a file it may not read, a name too long) is an unknown token, as Java's `FileNotFoundException` makes it. A link is never followed. A write whose name is held by such a thing fails; it is never retried in a loop.

**The conversion program's report** is printed, never written into the store. It gives the number of files read, converted and failed, and for each failure the token and the exception's class. No content of any upload is printed:

```text
read: 7
converted: 4
failed: 3
largest: 3566 bytes
failed 0123456789abcdef0123456789abcdef com.esotericsoftware.kryo.KryoException
failed PSI--7 java.nio.file.FileAlreadyExistsException
failed not-a-token.bin not a token's name
```

"Largest" is the size in bytes of the largest file the conversion made, a token refused for its size included, for T018 to record. "Read" counts every `.bin` file in the folder; other files are not the conversion's. A `.bin` whose name is neither token's form is a failure, and is not read. A token that has a `<token>.json` already is a failure, and its file is left as it was. It exits 0 when every file converted, 1 when any failed.
