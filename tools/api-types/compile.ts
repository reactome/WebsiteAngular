/**
 * Compile real answers as values of the types the site reads them as (spec
 * 012, research R3; first written for the AnalysisService in #540).
 *
 * Each answer becomes a virtual file `const answer: <type> = <body>`, compiled
 * with the project's own compiler options, so a field the type does not
 * declare, a field it requires that the answer lacks, or a value of the wrong
 * kind is a compile error. A wrong-kind message does not say where ("Type
 * 'string' is not assignable to type 'number'"), and an answer can be a
 * megabyte: each problem carries the JSON path of the value it points at.
 */
import path from 'node:path';
import ts from 'typescript';

/** An answer to compile: what it is read as, and where it came from. */
export interface Answer {
  key: string;
  route: string;
  source?: string;
  type: string;
  body: string;
}

/** A problem found, by route, recording and JSON path. */
export interface Problem {
  route: string;
  source: string;
  key: string;
  path: string;
  message: string;
}

export const ROOT = path.join(import.meta.dirname, '..', '..');

let options: ts.CompilerOptions | undefined;
function compilerOptions(): ts.CompilerOptions {
  if (options) return options;
  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(ROOT, 'tsconfig.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} }
  );
  if (!config) throw new Error('the root tsconfig.json cannot be read');
  options = {
    ...config.options,
    noEmit: true,
    allowJs: false,
    skipLibCheck: true,
    // An answer read as `string[]` leaves its imports unused, which says
    // nothing about the answer.
    noUnusedLocals: false,
    // The types need no ambient declarations; loading them all only slows
    // each program.
    types: [],
  };
  return options;
}

/**
 * The JSON path, from the answer's root, of the innermost value containing
 * `position` in the answer's initializer.
 */
function jsonPath(initializer: ts.Expression, position: number): string {
  let node: ts.Expression = initializer;
  let at = '$';
  for (;;) {
    if (ts.isObjectLiteralExpression(node)) {
      const property = node.properties.find((p) => p.pos <= position && position < p.end);
      if (!property || !ts.isPropertyAssignment(property)) return at;
      const name = ts.isStringLiteral(property.name) ? property.name.text : property.name.getText();
      at = step(at, name);
      // A message on the key itself (a missing or undeclared field) is about
      // this property; one inside the value goes on down.
      if (position < property.initializer.getStart()) return at;
      node = property.initializer;
    } else if (ts.isArrayLiteralExpression(node)) {
      const index = node.elements.findIndex((e) => e.pos <= position && position < e.end);
      const element = node.elements[index];
      if (!element) return at;
      at += `[${index}]`;
      node = element;
    } else if (ts.isPrefixUnaryExpression(node) || ts.isParenthesizedExpression(node)) {
      return at;
    } else return at;
  }
}

/** The answer's value: the initializer of the file's one declaration. */
const initializerOf = (sourceFile: ts.SourceFile | undefined) =>
  sourceFile?.statements.find(ts.isVariableStatement)?.declarationList.declarations[0]?.initializer;

/**
 * The compiler's codes for a field left out or not declared, which it reports
 * once per object literal, the first it meets: the rest of the object's
 * fields go unsaid, and an extra field hides a missing one. Counted that way,
 * a type could fit its answers worse and the count stay the same.
 */
const FIELD_CODES = new Set([2353, 2561, 2739, 2740, 2741]);

/** Whether the deepest message of a diagnostic is about a missing or extra field. */
function endsInField(d: ts.Diagnostic): boolean {
  if (typeof d.messageText === 'string') return false;
  let chain = d.messageText;
  for (let deeper = chain.next?.[0]; deeper; deeper = deeper.next?.[0]) chain = deeper;
  return FIELD_CODES.has(chain.code);
}

/**
 * Every field each object in the answer has that its type does not declare,
 * and every field its type requires that it lacks, by JSON path. An object
 * whose type is a union is left to the compiler; one whose type allows any
 * field is checked only for the fields it requires.
 */
function fieldProblems(
  checker: ts.TypeChecker,
  initializer: ts.Expression
): { path: string; message: string }[] {
  const found: { path: string; message: string }[] = [];
  const walk = (node: ts.Node, at: string): void => {
    if (ts.isArrayLiteralExpression(node)) {
      node.elements.forEach((e, i) => walk(e, `${at}[${i}]`));
      return;
    }
    if (!ts.isObjectLiteralExpression(node)) return;
    const contextual = checker.getContextualType(node);
    const type = contextual && checker.getNonNullableType(contextual);
    const names = new Map<string, ts.PropertyAssignment>();
    for (const p of node.properties)
      if (ts.isPropertyAssignment(p)) {
        const name = ts.isStringLiteral(p.name) ? p.name.text : p.name.getText();
        names.set(name, p);
      }
    const checkable =
      type && !type.isUnion() && !(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown));
    if (checkable) {
      const shown = checker.typeToString(type);
      const declared = new Map(checker.getPropertiesOfType(type).map((s) => [s.name, s]));
      // A type that allows any field (an index signature) still requires the
      // ones it names: only the check for extra fields is off.
      const open = checker.getIndexInfosOfType(type).length > 0;
      for (const name of names.keys())
        if (!open && !declared.has(name))
          found.push({
            path: step(at, name),
            message: `Property '${name}' does not exist in type '${shown}'.`,
          });
      for (const [name, symbol] of declared)
        if (!names.has(name) && !(symbol.flags & ts.SymbolFlags.Optional))
          found.push({ path: at, message: `Property '${name}' is missing in type '${shown}'.` });
    }
    for (const [name, p] of names) walk(p.initializer, step(at, name));
  };
  walk(initializer, '$');
  return found;
}

const step = (at: string, name: string) =>
  /^[A-Za-z_$][\w$]*$/.test(name) ? `${at}.${name}` : `${at}[${JSON.stringify(name)}]`;

/** A program of `answers`, each a file `answer-<key>.ts` under `header`. */
function programOf(
  answers: Answer[],
  header: string
): { program: ts.Program; files: Map<string, { answer: Answer; text: string }> } {
  const opts = compilerOptions();
  const prefix = `${header}\nexport const answer: `;
  const files = new Map<string, { answer: Answer; text: string }>();
  for (const a of answers)
    files.set(path.join(ROOT, `answer-${a.key}.ts`), {
      answer: a,
      text: `${prefix}${a.type} = ${a.body};\n`,
    });
  const host = ts.createCompilerHost(opts);
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  const source = host.getSourceFile.bind(host);
  host.readFile = (f) => files.get(f)?.text ?? read(f);
  host.fileExists = (f) => files.has(f) || exists(f);
  host.getSourceFile = (f, language, ...rest) => {
    const file = files.get(f);
    return file ? ts.createSourceFile(f, file.text, language, true) : source(f, language, ...rest);
  };
  return { program: ts.createProgram([...files.keys()], opts, host), files };
}

/**
 * A declared field's name as the type file writes it: the interface or alias
 * it is in, and the fields an inline object type sits under
 * (`AnalysisResult.expression.min`). Undefined for a field no declaration
 * names, as a mapped type's.
 */
function fieldName(symbol: ts.Symbol): string | undefined {
  const declaration = symbol.declarations?.[0];
  if (!declaration || !ts.isPropertySignature(declaration)) return undefined;
  const names = [symbol.name];
  for (let node: ts.Node = declaration.parent; ; node = node.parent) {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      names.unshift(node.name.text);
      return names.join('.');
    }
    if (ts.isPropertySignature(node)) names.unshift(node.name.getText());
    else if (!ts.isTypeLiteralNode(node) && !ts.isArrayTypeNode(node)) return undefined;
  }
}

/**
 * Every optional field of the types `answers` are read as, among those the
 * answers reach, with how many objects of its type leave it out. One never
 * left out is optional on no evidence: the type should require it, or say
 * why not. Objects whose type is a union are not counted, as fieldProblems
 * leaves them to the compiler.
 */
export function optionalFields(answers: Answer[], header: string): Map<string, number> {
  const { program, files } = programOf(answers, header);
  const checker = program.getTypeChecker();
  const absent = new Map<string, number>();
  const walk = (node: ts.Node): void => {
    if (ts.isArrayLiteralExpression(node)) {
      node.elements.forEach(walk);
      return;
    }
    if (!ts.isObjectLiteralExpression(node)) return;
    const contextual = checker.getContextualType(node);
    const type = contextual && checker.getNonNullableType(contextual);
    const given = new Set<string>();
    for (const p of node.properties)
      if (ts.isPropertyAssignment(p)) {
        given.add(ts.isStringLiteral(p.name) ? p.name.text : p.name.getText());
        walk(p.initializer);
      }
    if (!type || type.isUnion()) return;
    for (const symbol of checker.getPropertiesOfType(type)) {
      const name = symbol.flags & ts.SymbolFlags.Optional ? fieldName(symbol) : undefined;
      if (name) absent.set(name, (absent.get(name) ?? 0) + (given.has(symbol.name) ? 0 : 1));
    }
  };
  for (const fileName of files.keys()) {
    const initializer = initializerOf(program.getSourceFile(fileName));
    if (initializer) walk(initializer);
  }
  return absent;
}

/**
 * Compile `answers` ({key, route, source, type, body}) with `header` (the
 * import lines their types need) at the top of each. Returns the problems:
 * {route, source, key, path, message}, sorted; a diagnostic outside the
 * answers (a broken type file) comes back with route 'elsewhere'.
 */
export function compileAnswers(answers: Answer[], header: string): Problem[] {
  const { program, files } = programOf(answers, header);
  const checker = program.getTypeChecker();
  const problems: Problem[] = [];
  const walked = new Set<string>();
  for (const [fileName, file] of files) {
    const initializer = initializerOf(program.getSourceFile(fileName));
    const { route, source: from, key } = file.answer;
    if (initializer)
      for (const { path: at, message } of fieldProblems(checker, initializer)) {
        problems.push({ route, source: from ?? '', key, path: at, message });
        walked.add(`${fileName} ${at}`);
      }
  }
  for (const d of ts.getPreEmitDiagnostics(program)) {
    // Fields left out or not declared are found, all of them, by
    // fieldProblems; the compiler reports only the first of each object.
    if (FIELD_CODES.has(d.code) && d.file && files.has(d.file.fileName)) continue;
    const message = ts.flattenDiagnosticMessageText(d.messageText, ' ');
    const file = d.file && files.get(d.file.fileName);
    if (!file) {
      problems.push({
        route: 'elsewhere',
        source: d.file?.fileName ?? '',
        key: '',
        path: '',
        message,
      });
      continue;
    }
    const fileName = d.file?.fileName ?? '';
    const initializer = initializerOf(program.getSourceFile(fileName));
    const at =
      initializer && d.start !== undefined && d.start >= initializer.getStart()
        ? jsonPath(initializer, d.start)
        : '$';
    // The same missing or extra field again, wrapped in "not assignable" (an
    // intersection type reports it so); kept where fieldProblems found
    // nothing there, as for a union, which it leaves to the compiler.
    if (endsInField(d) && walked.has(`${fileName} ${at}`)) continue;
    const { route, source: from, key } = file.answer;
    problems.push({ route, source: from ?? '', key, path: at, message });
  }
  return problems.sort((a, b) =>
    `${a.route} ${a.key} ${a.path} ${a.message}`.localeCompare(
      `${b.route} ${b.key} ${b.path} ${b.message}`
    )
  );
}

/** One line per problem, as the checks report them (contracts/check-output.md). */
export const describe = (p: Problem): string =>
  p.route === 'elsewhere'
    ? `elsewhere: ${p.source}: ${p.message}`
    : `${p.route} [${p.source}]: ${p.path}: ${p.message}`;
