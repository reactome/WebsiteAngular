/**
 * What makes a module not browser-safe (spec 040 FR-029, research R6): the
 * walk java-compat's boundaries spec (T025) and the analysis core's (T027)
 * share. It reads one module's source and gives what it imports, each
 * specifier as written, and every use of a Node global (Buffer, process),
 * of `import.meta.dirname` or `filename`, of text run as code (eval,
 * Function), and of an import whose path is not written out. In a browser-safe
 * module, globalThis and import.meta are read from by a name written out, and
 * used no other way. Each spec then judges the specifiers by its own rules.
 * What no reading of the source can see (`[].constructor.constructor`, which
 * is Function) is left to T032's run of the bundle in a browser's globals.
 * Refused though harmless, as a name is judged without its scope: a parameter
 * or variable named globalThis, and a key named after a Node global in a
 * destructuring pattern on any object (`const { process } = options`).
 *
 * Only specs import this.
 */
import ts from 'typescript';

/** Node's globals, which a browser has not got. */
export const NODE_GLOBALS = new Set([
  'Buffer',
  'process',
  'require',
  'global',
  '__dirname',
  '__filename',
  'setImmediate',
  'clearImmediate',
]);

/**
 * What a browser-safe module may not read from globalThis: Node's globals,
 * what runs text as code, and globalThis itself (`globalThis.globalThis`, or
 * Node's `global`, already among Node's), whose properties would otherwise be
 * read with none of these rules.
 */
const BY_NAME = new Set([...NODE_GLOBALS, 'eval', 'Function', 'globalThis']);

/** One import or re-export: its specifier, and whether it brings in types alone. */
export interface Specifier {
  readonly text: string;
  readonly typeOnly: boolean;
}

/** An expression without the parentheses and type assertions around it. */
function bare(e: ts.Expression): ts.Expression {
  let x = e;
  while (
    ts.isParenthesizedExpression(x) ||
    ts.isAsExpression(x) ||
    ts.isSatisfiesExpression(x) ||
    ts.isNonNullExpression(x) ||
    ts.isTypeAssertionExpression(x)
  )
    x = x.expression;
  return x;
}
const isGlobalThis = (e: ts.Expression) => {
  const x = bare(e);
  return ts.isIdentifier(x) && x.text === 'globalThis';
};
const isImportMeta = (e: ts.Expression) => {
  const x = bare(e);
  return ts.isMetaProperty(x) && x.keywordToken === ts.SyntaxKind.ImportKeyword;
};
/**
 * Whether `n`, through the parentheses and type assertions around it, is what a
 * property is read from (`n.x`, `n['x']`): the one way a browser-safe module
 * may use globalThis or import.meta, so the name read is written where it is
 * read. Passed on (`Reflect.get(globalThis, …)`), kept (`const g = globalThis`)
 * or taken apart (`const { process } = globalThis`), it could reach any name.
 */
const isReadFrom = (n: ts.Expression) => {
  let top: ts.Node = n;
  while (
    (ts.isParenthesizedExpression(top.parent) ||
      ts.isAsExpression(top.parent) ||
      ts.isSatisfiesExpression(top.parent) ||
      ts.isNonNullExpression(top.parent) ||
      ts.isTypeAssertionExpression(top.parent)) &&
    top.parent.expression === top
  )
    top = top.parent;
  const p = top.parent;
  return (
    (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === top
  );
};
const isPropertyName = (n: ts.Identifier) => {
  const p = n.parent;
  return (
    (ts.isPropertyAccessExpression(p) && p.name === n) ||
    (ts.isPropertyAssignment(p) && p.name === n)
  );
};

/**
 * A module's specifiers, and its problems in the order met. With `node`, the
 * module may use Node's globals (its specifiers are still listed); text run
 * as code and an import not written out are problems in any module.
 */
export function scanModule(
  name: string,
  source: string,
  node: boolean
): { specifiers: Specifier[]; problems: string[] } {
  const file = ts.createSourceFile(`${name}.ts`, source, ts.ScriptTarget.Latest, true);
  const specifiers: Specifier[] = [];
  const problems: string[] = [];
  const visit = (n: ts.Node) => {
    // `typeof x` in a type is erased: it reads nothing when the module runs.
    if (ts.isTypeQueryNode(n)) return;
    if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
      const reference = n.moduleReference.expression;
      if (ts.isStringLiteralLike(reference))
        specifiers.push({ text: reference.text, typeOnly: n.isTypeOnly });
      else problems.push('imports a path not written out');
    } else if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
      const typeOnly = ts.isImportDeclaration(n)
        ? n.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword
        : n.isTypeOnly;
      if (ts.isStringLiteralLike(n.moduleSpecifier))
        specifiers.push({ text: n.moduleSpecifier.text, typeOnly });
    } else if (ts.isImportTypeNode(n)) {
      const argument = n.argument;
      if (ts.isLiteralTypeNode(argument) && ts.isStringLiteralLike(argument.literal))
        specifiers.push({ text: argument.literal.text, typeOnly: true });
    } else if (
      ts.isCallExpression(n) &&
      (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(n.expression) && n.expression.text === 'require'))
    ) {
      const [first] = n.arguments;
      if (first && ts.isStringLiteralLike(first))
        specifiers.push({ text: first.text, typeOnly: false });
      else problems.push('imports a path not written out');
    } else if (!node && ts.isPropertyAccessExpression(n) && isGlobalThis(n.expression)) {
      if (BY_NAME.has(n.name.text)) problems.push(`uses globalThis.${n.name.text}`);
    } else if (!node && ts.isElementAccessExpression(n) && isGlobalThis(n.expression)) {
      const key = n.argumentExpression;
      if (!ts.isStringLiteralLike(key)) problems.push('reads a global not written out');
      else if (BY_NAME.has(key.text)) problems.push(`uses globalThis.${key.text}`);
    } else if (
      !node &&
      ts.isPropertyAccessExpression(n) &&
      isImportMeta(n.expression) &&
      ['dirname', 'filename'].includes(n.name.text)
    ) {
      problems.push(`uses import.meta.${n.name.text}, which a browser has not got`);
    } else if (!node && ts.isElementAccessExpression(n) && isImportMeta(n.expression)) {
      const key = n.argumentExpression;
      if (!ts.isStringLiteralLike(key)) problems.push('reads import.meta not written out');
      else if (['dirname', 'filename'].includes(key.text))
        problems.push(`uses import.meta.${key.text}, which a browser has not got`);
    } else if (
      !node &&
      ts.isMetaProperty(n) &&
      n.keywordToken === ts.SyntaxKind.ImportKeyword &&
      !isReadFrom(n)
    ) {
      problems.push('uses import.meta other than by a name written out');
    } else if (
      !node &&
      ts.isIdentifier(n) &&
      n.text === 'globalThis' &&
      !isPropertyName(n) &&
      !isReadFrom(n)
    ) {
      problems.push('uses globalThis other than by a name written out');
    } else if (ts.isIdentifier(n) && (n.text === 'eval' || n.text === 'Function')) {
      // Text run as code is code no check here reads, in any module.
      if (!isPropertyName(n) && !ts.isTypeReferenceNode(n.parent))
        problems.push(`uses ${n.text}, which runs text as code`);
    } else if (!node && ts.isIdentifier(n) && NODE_GLOBALS.has(n.text)) {
      if (!isPropertyName(n)) problems.push(`uses ${n.text}, which a browser has not got`);
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return { specifiers, problems };
}
