// Rewrites catalogue look-ups by a part's type into look-ups by the part: `PARTS[p.type]` becomes `spec(p)`,
// so that a part instance with a shape of its own (src/shape.ts) is read with that shape. Imports from
// ./catalog.js follow, and the files are formatted. The functions of BY_PART took a type and take the part now:
// `nodes(p.type)` becomes `nodes(p)`. Idempotent: run it again after merging a branch that still
// has the old form (take that branch's version of a conflicting file, then run this on it).
// What it cannot rewrite (a bare type string: `PARTS[type]`) is listed; `npm run typecheck` then finds every
// place that copies a part's type and forgets its shape.
// Usage: node tools/spec-codemod.mjs [--check] [src/file.ts ...]   (default: every src/*.ts)
//   --check   write nothing; exit 1 if something would be rewritten
import ts from 'typescript';
import prettier from 'prettier';
import {readFileSync, writeFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  args = process.argv.slice(2),
  check = args.includes('--check'),
  named = args.filter(a => !a.startsWith('--')),
  files = named.length
    ? named.map(f => path.resolve(f))
    : readdirSync(path.join(root, 'src'))
        .filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))
        .map(f => path.join(root, 'src', f));

/** Functions whose arguments of the form `x.type` become `x`. */
const BY_PART = new Set([
  'nodes',
  'isStackEnd',
  'endRadius',
  'stackHold',
  'endInward',
  'attachmentProfile',
  'attachmentFit',
  'attachmentSizeLabel',
  'attachmentMismatch',
  'panelAspect',
  'wingThickness',
  'flapSetting',
  'fowlerIncrement',
  'seatDepth',
  'scrapes',
  'partOperations',
  'surfaceMountOf',
  'mountsBySurface',
  'skinRadius',
  'surfacePlacementPose',
  'surfaceHitPose',
  'nodePlacementRotation',
  'symmetryPlacementPoses',
  'framePose',
  'symmetryCopies'
]);
/** The rewritten text (unchanged text when there is nothing to do), the number of look-ups, and what is left. */
export function rewrite(source, name = 'file.ts') {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true),
    edits = [],
    left = [];
  let count = 0,
    // Uses of PARTS other than the rewritten ones: the import stays for them.
    others = 0;
  const visit = node => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isIdentifier(node) && node.text === 'PARTS') {
      const access = node.parent,
        by = ts.isElementAccessExpression(access) && access.expression === node && access.argumentExpression,
        // Not the type of an element access such as PARTS[a?.type]: that part may be missing.
        part =
          by && ts.isPropertyAccessExpression(by) && by.name.text === 'type' && !by.questionDotToken && by;
      if (part) {
        edits.push([access.getStart(), access.getEnd(), `spec(${rewriteInner(part.expression)})`]);
        count++;
        return;
      }
      others++;
      if (by)
        left.push(
          `${file.getLineAndCharacterOfPosition(access.getStart()).line + 1}: ${access.getText().replace(/\s+/g, ' ')}`
        );
      return;
    }
    // An element access is visited through its PARTS identifier first; the part expression inside a rewritten
    // one is handled by rewriteInner.
    if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'PARTS'
    ) {
      const before = count;
      visit(node.expression);
      if (count === before) visit(node.argumentExpression);
      return;
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && BY_PART.has(node.expression.text)) {
      for (const a of node.arguments)
        if (ts.isPropertyAccessExpression(a) && a.name.text === 'type' && !a.questionDotToken) {
          edits.push([a.getStart(), a.getEnd(), rewriteInner(a.expression)]);
          count++;
        } else visit(a);
      return;
    }
    ts.forEachChild(node, visit);
  };
  const rewriteInner = node => rewrite(node.getText()).text;
  visit(file);
  if (!count) return {text: source, count, left};
  const needsSpec = edits.some(([, , by]) => by.startsWith('spec('));
  for (const node of needsSpec ? file.statements : []) {
    if (!ts.isImportDeclaration(node) || node.moduleSpecifier.text !== './catalog.js') continue;
    const bindings = node.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings) || node.importClause.isTypeOnly) continue;
    if (!bindings.elements.some(e => e.name.text === 'PARTS')) continue;
    const names = bindings.elements
      .map(e => e.getText())
      .filter(e => (e !== 'PARTS' || others > 0) && e !== 'spec');
    names.splice(names.includes('PARTS') ? 1 : 0, 0, 'spec');
    edits.push([bindings.getStart(), bindings.getEnd(), `{${names.join(', ')}}`]);
  }
  let text = source;
  for (const [from, to, by] of edits.sort((a, b) => b[0] - a[0]))
    text = text.slice(0, from) + by + text.slice(to);
  return {text, count, left};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let total = 0;
  for (const f of files) {
    const source = readFileSync(f, 'utf8'),
      {text, count, left} = rewrite(source, f);
    total += count;
    if (count && !check)
      writeFileSync(f, await prettier.format(text, {...(await prettier.resolveConfig(f)), filepath: f}));
    if (count || left.length)
      console.log(
        `${path.relative(root, f)}: ${count} rewritten` +
          (left.length ? '; by type: ' + left.join(' | ') : '')
      );
  }
  console.log(`${total} look-ups ${check ? 'to rewrite' : 'rewritten'}`);
  if (check && total) process.exit(1);
}
