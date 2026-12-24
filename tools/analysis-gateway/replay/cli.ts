/**
 * What the replay's command-line scripts share: each flag given at most once.
 * node:util's parseArgs, strict, already refuses an unknown flag and a flag
 * that takes a value given none; given twice, it keeps the last quietly.
 */

/** Whether any option in parseArgs's `tokens` is given more than once. */
export function repeated(tokens: readonly { kind: string; name?: string }[]): boolean {
  const names = tokens.flatMap((token) => (token.kind === 'option' ? [token.name] : []));
  return new Set(names).size !== names.length;
}
