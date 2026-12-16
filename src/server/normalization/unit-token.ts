/**
 * Regex source that ends a unit token (`g`, `kg`, `l`, `stk.` …).
 *
 * `\b` without the `u` flag treats Danish letters as non-word characters, so
 * `5,00 Gælder` would read as `5,00 G` (5 g). This lookahead rejects any
 * Unicode letter or digit after the token; use it in a pattern compiled with
 * the `u` flag.
 */
export const UNIT_TOKEN_END = "(?![\\p{L}\\p{N}_])";
