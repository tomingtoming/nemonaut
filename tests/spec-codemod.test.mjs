import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {rewrite} from '../tools/spec-codemod.mjs';

test('a part is read by itself: look-ups by its type become spec(part), imports follow', () => {
  const before = `import {PARTS, nodes, type Part} from './catalog.js';
const f = (p: Part, a: Part[]) => PARTS[p.type].mass + PARTS[a[PARTS[p.type].size[0]].type].mass + nodes(p.type).length;
`,
    {text, count, left} = rewrite(before);
  assert.equal(
    text,
    `import {spec, nodes, type Part} from './catalog.js';
const f = (p: Part, a: Part[]) => spec(p).mass + spec(a[spec(p).size[0]]).mass + nodes(p).length;
`
  );
  assert.ok(count >= 3);
  assert.deepEqual(left, []);
  assert.equal(rewrite(text).text, text, 'run again it changes nothing');
  const typed = rewrite("import {PARTS} from './catalog.js';\nPARTS[type].name;\nPARTS[p.type].name;\n");
  assert.match(typed.text, /import \{PARTS, spec\}/);
  assert.equal(typed.left.length, 1);
});
test('no source file reads a part by its type', async () => {
  const dir = new URL('../src/', import.meta.url);
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.ts')))
    assert.equal(rewrite(await readFile(new URL(f, dir), 'utf8'), f).count, 0, f);
});
