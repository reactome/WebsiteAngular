// The icons the site draws with the icon font, collected from its source, and
// the check of the hand-kept list (spec 034 T004, contracts/icon-list.md).
// The font request is built from that list (T005), so a name missing from it
// would draw as its own text, and a name nothing uses would be downloaded by
// every reader for nothing.
import type {
  TmplAstBoundAttribute,
  TmplAstBoundText,
  TmplAstElement,
  TmplAstText,
  TmplAstTextAttribute,
} from '@angular/compiler';
import {
  type AST,
  ASTWithSource,
  Binary,
  Conditional,
  Interpolation,
  LiteralMap,
  LiteralPrimitive,
  NonNullAssert,
  ParenthesizedExpression,
  parseTemplate,
  type TmplAstNode,
  TmplAstRecursiveVisitor,
  tmplAstVisitAll,
} from '@angular/compiler';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const ROOT = path.join(import.meta.dirname, '..', '..');

/** The list file: every name the font is asked for, and those only built at run time. */
export type IconList = {
  /** Every icon name the font request asks for, sorted and unique. */
  names: string[];
  /** Names the check cannot read in the source, each with the file that builds it. */
  dynamic: { name: string; from: string }[];
};

/** Each icon name the source draws with the font, with the files it is named in. */
export type Uses = Map<string, Set<string>>;

/** A Material Symbols name: lower-case letters, digits and `_`, as the font names them. */
const WELL_FORMED = /^[a-z0-9_]+$/;

/** Where the check looks: the site, its applications and its libraries. */
const SOURCES = ['src', 'projects'];
const READ = /\.(html|ts|json|mdx|md)$/;
// Specs, declarations, and the compilers' settings (JSON with comments, no icons).
const UNREAD = /\.spec\.ts$|\.d\.ts$|^tsconfig.*\.json$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.angular', 'contract']);

/**
 * Properties, inputs and variables that hold a font icon's name: `icon`, and
 * any name ending in `Icon` (`fontIcon`, `copyIcon`, `sectionsIcon`). SVG
 * icons (`svgIcon`, `iconSVG`) are not in the font.
 */
const ICON_NAME = /^(?:icon|[A-Za-z_]*Icon)$/;
const NOT_FONT = /svg/i;
const isIconName = (name: string): boolean => ICON_NAME.test(name) && !NOT_FONT.test(name);

/** The classes that draw an element's text with the icon font. */
const FONT_CLASS = /(?:^|\s)(?:material-icons|material-symbols-\w+|reactome-icon)(?:\s|$)/;

function add(uses: Uses, name: string, file: string): void {
  const files = uses.get(name) ?? new Set<string>();
  files.add(file);
  uses.set(name, files);
}

/** The source files the check reads, relative to the repository's root. */
function sourceFiles(root: string = ROOT): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(rel);
      } else if (READ.test(entry.name) && !UNREAD.test(entry.name)) {
        found.push(rel);
      }
    }
  };
  for (const dir of SOURCES) if (existsSync(path.join(root, dir))) walk(dir);
  return found.sort();
}

/** A parsed binding, which `instanceof` alone would narrow to `ASTWithSource<any>`. */
const withSource = (ast: AST): ast is ASTWithSource<AST> => ast instanceof ASTWithSource;

/**
 * The names an Angular expression can give as its value: a string, either
 * branch of a condition, a fallback, an interpolation's parts, or a literal
 * descriptor's `id` (`{ id: 'image' }`). A string passed to a call is not a
 * value (`sortIcon('displayName')`): what the call returns is read from the
 * TypeScript.
 */
function expressionValues(ast: AST): string[] {
  if (withSource(ast)) return expressionValues(ast.ast);
  if (ast instanceof LiteralPrimitive) return typeof ast.value === 'string' ? [ast.value] : [];
  if (ast instanceof Interpolation) return ast.expressions.flatMap(expressionValues);
  if (ast instanceof Conditional)
    return [...expressionValues(ast.trueExp), ...expressionValues(ast.falseExp)];
  if (ast instanceof Binary && (ast.operation === '||' || ast.operation === '??'))
    return [...expressionValues(ast.left), ...expressionValues(ast.right)];
  if (ast instanceof ParenthesizedExpression || ast instanceof NonNullAssert)
    return expressionValues(ast.expression);
  if (ast instanceof LiteralMap) {
    const key = (name: string): number =>
      ast.keys.findIndex((k) => k.kind === 'property' && k.key === name);
    const svg = ast.values[key('svg')];
    if (svg instanceof LiteralPrimitive && svg.value === true) return [];
    const id = ast.values[key('id')];
    return id ? expressionValues(id) : [];
  }
  return [];
}

/** The text an element draws, static and the literals in its bindings, at any depth. */
function textOf(children: TmplAstNode[]): string[] {
  const found: string[] = [];
  class Text extends TmplAstRecursiveVisitor {
    override visitText(text: TmplAstText): void {
      const value = text.value.trim();
      if (value) found.push(value);
    }
    override visitBoundText(text: TmplAstBoundText): void {
      found.push(...expressionValues(text.value));
    }
  }
  tmplAstVisitAll(new Text(), children);
  return found;
}

/** Whether an element's text is drawn with the icon font. */
function drawsWithFont(element: TmplAstElement): boolean {
  // A bound svgIcon may choose either kind (the download button's): its text is still read.
  if (element.name === 'mat-icon') return !element.attributes.some((a) => a.name === 'svgIcon');
  const classes = element.attributes.find((a) => a.name === 'class')?.value ?? '';
  return FONT_CLASS.test(classes);
}

/** The icon names an Angular template names. */
export function templateIcons(template: string, file: string): string[] {
  const parsed = parseTemplate(template, file, { preserveWhitespaces: false });
  if (parsed.errors?.length) throw new Error(`${file}: ${parsed.errors[0]?.msg ?? 'parse error'}`);
  const found: string[] = [];
  class Icons extends TmplAstRecursiveVisitor {
    override visitElement(element: TmplAstElement): void {
      if (drawsWithFont(element)) found.push(...textOf(element.children));
      super.visitElement(element);
    }
    override visitTextAttribute(attribute: TmplAstTextAttribute): void {
      // `data-icon`: the analysis legend draws it with `content: attr(data-icon)`.
      if (isIconName(attribute.name) || attribute.name === 'data-icon')
        found.push(attribute.value.trim());
    }
    override visitBoundAttribute(attribute: TmplAstBoundAttribute): void {
      // `[attr.data-icon]` is bound under its attribute's name.
      if (isIconName(attribute.name) || attribute.name === 'data-icon')
        found.push(...expressionValues(attribute.value));
      super.visitBoundAttribute(attribute);
    }
  }
  tmplAstVisitAll(new Icons(), parsed.nodes);
  return found.filter(Boolean);
}

/** A name of a TypeScript declaration, property or call target, if it has one. */
function nameOf(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isPrivateIdentifier(node))
    return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return undefined;
}

/**
 * The names a value gives: a string, either branch of a condition or a
 * fallback, a `signal('…')` call's argument, or a font icon descriptor's `id` (`{ id: 'table' }`; not with `svg: true`).
 */
function valueLiterals(node: ts.Node): string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node)
  )
    return valueLiterals(node.expression);
  if (ts.isConditionalExpression(node))
    return [...valueLiterals(node.whenTrue), ...valueLiterals(node.whenFalse)];
  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
  )
    return [...valueLiterals(node.left), ...valueLiterals(node.right)];
  if (ts.isCallExpression(node) && nameOf(node.expression) === 'signal')
    return node.arguments.flatMap(valueLiterals);
  if (ts.isObjectLiteralExpression(node)) {
    const properties = node.properties.filter(ts.isPropertyAssignment);
    const svg = properties.some(
      (p) => nameOf(p.name) === 'svg' && p.initializer.kind === ts.SyntaxKind.TrueKeyword
    );
    if (svg) return [];
    const id = properties.find((p) => nameOf(p.name) === 'id');
    return id ? valueLiterals(id.initializer) : [];
  }
  return [];
}

/** An expression without its `as`, `satisfies` and parentheses. */
function bare(node: ts.Expression): ts.Expression {
  return ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isParenthesizedExpression(node)
    ? bare(node.expression)
    : node;
}

/** The string literals a function returns. */
function returnedLiterals(body: ts.Node): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression)
      found.push(...valueLiterals(node.expression));
    // A nested function's returns are its own.
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  return found;
}

/** The icon names a TypeScript file names, and its inline templates' names. */
export function typescriptIcons(source: string, file: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    // `icon: 'hub'`, `fontIcon: …`, and an inline template.
    if (ts.isPropertyAssignment(node)) {
      const name = nameOf(node.name);
      if (name && isIconName(name)) found.push(...valueLiterals(node.initializer));
      if (
        name === 'template' &&
        (ts.isStringLiteral(node.initializer) ||
          ts.isNoSubstitutionTemplateLiteral(node.initializer))
      )
        found.push(...templateIcons(node.initializer.text, file));
    }
    // `readonly copyIcon = signal('content_copy')`, `const ICON_BY_ANCHOR = {…}`.
    if ((ts.isPropertyDeclaration(node) || ts.isVariableDeclaration(node)) && node.initializer) {
      const name = nameOf(node.name);
      if (name && isIconName(name)) found.push(...valueLiterals(node.initializer));
      // A table of names, keyed by what chooses them (`ICON_BY_ANCHOR`).
      const table = bare(node.initializer);
      if (name?.startsWith('ICON_') && ts.isObjectLiteralExpression(table))
        for (const property of table.properties)
          if (ts.isPropertyAssignment(property)) found.push(...valueLiterals(property.initializer));
    }
    // `this.copyIcon.set('done')`.
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'set'
    ) {
      const target = nameOf(node.expression.expression);
      if (target && isIconName(target)) found.push(...node.arguments.flatMap(valueLiterals));
    }
    // `iconForLink(…)`, `getGsaIcon(…)`: what a function that chooses an icon returns.
    if (
      (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
      node.body &&
      /^(?:icon[A-Z]\w*|\w*Icon)$/.test(nameOf(node.name) ?? '') &&
      !NOT_FONT.test(nameOf(node.name) ?? '')
    )
      found.push(...returnedLiterals(node.body));
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found.filter(Boolean);
}

/** The icon names in a JSON data file: string values of icon properties. */
export function jsonIcons(source: string): string[] {
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value !== null && typeof value === 'object')
      for (const [key, inner] of Object.entries(value)) {
        if (isIconName(key) && typeof inner === 'string') found.push(inner);
        else visit(inner);
      }
  };
  visit(JSON.parse(source));
  return found.filter(Boolean);
}

/** The icon names in Markdown content: the text of an element with an icon font class. */
export function markdownIcons(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/<(\w+)\s[^>]*class="([^"]*)"[^>]*>([^<]*)<\/\1>/g))
    if (FONT_CLASS.test(match[2] ?? '')) found.push((match[3] ?? '').trim());
  return found.filter(Boolean);
}

/** The icon names a file names, whatever kind it is. */
function iconsIn(source: string, file: string): string[] {
  if (file.endsWith('.html')) return templateIcons(source, file);
  if (file.endsWith('.ts')) return typescriptIcons(source, file);
  if (file.endsWith('.json')) return jsonIcons(source);
  return markdownIcons(source);
}

/** Every icon name the source names, with the files that name it. */
export function collect(root: string = ROOT): Uses {
  const uses: Uses = new Map();
  for (const file of sourceFiles(root))
    for (const name of iconsIn(readFileSync(path.join(root, file), 'utf8'), file))
      add(uses, name, file);
  return uses;
}

/** The list file, as it is committed. */
const LIST_FILE = path.join(import.meta.dirname, 'icon-list.json');

export function readList(file: string = LIST_FILE): IconList {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    !('names' in parsed) ||
    !('dynamic' in parsed) ||
    !Array.isArray(parsed.names) ||
    !Array.isArray(parsed.dynamic)
  )
    throw new Error(`${file}: not an icon list ({ names, dynamic })`);
  const names: string[] = [];
  const raw: unknown[] = parsed.names;
  for (const name of raw) {
    if (typeof name !== 'string')
      throw new Error(`${file}: a name is a string, not ${String(name)}`);
    names.push(name);
  }
  const dynamic = parsed.dynamic.map((entry: unknown) => {
    if (
      entry === null ||
      typeof entry !== 'object' ||
      !('name' in entry) ||
      !('from' in entry) ||
      typeof entry.name !== 'string' ||
      typeof entry.from !== 'string'
    )
      throw new Error(`${file}: a dynamic entry is { name, from }`);
    return { name: entry.name, from: entry.from };
  });
  return { names, dynamic };
}

/**
 * What is wrong with the list against what the source uses: each problem a
 * sentence naming the name (and, for a missing one, the files). Empty when the
 * list is right.
 */
export function problems(list: IconList, uses: Uses, root: string = ROOT): string[] {
  const found: string[] = [];
  const listed = new Set(list.names);
  const dynamic = new Set(list.dynamic.map((d) => d.name));
  for (const name of [...list.names, ...dynamic])
    if (!WELL_FORMED.test(name)) found.push(`malformed: "${name}" is not a Material Symbols name`);
  for (const [name, files] of [...uses].sort(([a], [b]) => a.localeCompare(b))) {
    if (!WELL_FORMED.test(name))
      found.push(`malformed: "${name}" used in ${[...files].join(', ')}`);
    else if (!listed.has(name))
      found.push(`missing: "${name}" used in ${[...files].join(', ')} is not in the list`);
  }
  for (const name of list.names)
    if (!uses.has(name) && !dynamic.has(name))
      found.push(`unused: "${name}" is in the list but nothing uses it`);
  for (const { name, from } of list.dynamic) {
    if (!listed.has(name)) found.push(`missing: dynamic "${name}" is not in the names`);
    if (!existsSync(path.join(root, from)))
      found.push(`dynamic: "${name}" is built in ${from}, which does not exist`);
  }
  const sorted = [...new Set(list.names)].sort();
  if (sorted.join() !== list.names.join()) found.push('order: the names are not sorted and unique');
  return found;
}

/**
 * The font's axes, cut to the ranges the site draws with (spec 034 T005,
 * measured in its styles): `opsz` follows an icon's size from 20, the font's
 * floor, to 48 (the Home page's tool cards); `wght` 300 (those cards), 400
 * and 500 (the article page's links); `FILL` 0 and 1 (the menu, the tables'
 * icons); `GRAD` 0 only.
 */
const FONT_AXES = 'opsz,wght,FILL,GRAD@20..48,300..500,0..1,0';

/**
 * Google Fonts' stylesheet for Material Symbols Rounded, with only these icons
 * and the axes above. The names go in the list's order, sorted: Google refused
 * this list unsorted (400), though it takes a short one either way.
 */
export function fontRequest(names: readonly string[]): string {
  return (
    'https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:' +
    `${FONT_AXES}&icon_names=${names.join(',')}`
  );
}

/** The Google Fonts stylesheets a page or a script asks for. */
export function fontRequests(source: string): string[] {
  return [...source.matchAll(/https:\/\/fonts\.googleapis\.com\/[^'"\s)<>]+/g)].map((match) =>
    match[0].replaceAll('&amp;', '&')
  );
}

/** Each axis's range in the request: `opsz` → [20, 48], `GRAD` → [0, 0]. */
function axisRanges(): Map<string, [number, number]> {
  const [axes = '', ranges = ''] = FONT_AXES.split('@');
  const found = new Map<string, [number, number]>();
  const values = ranges.split(',');
  axes.split(',').forEach((axis, i) => {
    const [low = '', high = low] = (values[i] ?? '').split('..');
    found.set(axis, [Number(low), Number(high)]);
  });
  return found;
}

/** The stylesheets the check reads for the variations they ask for. */
export function styleSources(root: string = ROOT): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(rel);
      } else if (/\.(scss|css)$/.test(entry.name)) {
        found.set(rel, readFileSync(path.join(root, rel), 'utf8'));
      }
    }
  };
  for (const dir of SOURCES) if (existsSync(path.join(root, dir))) walk(dir);
  return found;
}

/**
 * A variation a stylesheet asks for that the font request cuts away: it would
 * be clamped to the range's end and draw differently. `opsz` under the font's
 * own floor (20) was clamped by the whole font too, so it is not one.
 */
export function axisProblems(styles: Map<string, string>): string[] {
  const ranges = axisRanges();
  const found: string[] = [];
  for (const [file, source] of styles)
    for (const match of source.matchAll(/'(wght|opsz|GRAD|FILL)'\s+(-?\d+(?:\.\d+)?)/g)) {
      const [, axis = '', raw = ''] = match;
      const value = Number(raw);
      const [low, high] = ranges.get(axis) ?? [Number.NaN, Number.NaN];
      const underFloor = axis === 'opsz' && value < low && low === 20;
      if (!(value >= low && value <= high) && !underFloor)
        found.push(`axis: ${file} asks for '${axis}' ${raw}, outside the font's ${low}..${high}`);
    }
  return found;
}
