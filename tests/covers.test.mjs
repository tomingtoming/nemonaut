// Covers (lane E): add-ons that lie on a hull and take its curve. What is drawn stands on the skin under it all
// round, whatever the hull; what is flown is light and small.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {part, spec} from '../dist/catalog.js';
import {CraftBuilder} from '../dist/craft-builder.js';
import {loadCraft, saveCraft} from '../dist/craft-save.js';
import {bodyDragBoxes} from '../dist/body-drag.js';
import {Flight, descendants, validateCraft} from '../dist/core.js';
import {markFits, marksOf, mirrorMark, paintWith, takesMarks} from '../dist/marks.js';
import {LaidCover, coverRoom} from '../dist/skin-cover.js';
import {markGeometry} from '../dist/skin-details.js';
import {skinSurroundings} from '../dist/part-visuals.js';
import {completeShapes, reshape} from '../dist/reshape.js';
import {limitShape} from '../dist/shape-fit.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {partName} from '../dist/shape-names.js';
import {isShape} from '../dist/shape.js';
import {COVER_FORMS} from '../dist/shape-spec.js';
import {ZONE} from '../dist/skin-grid.js';
import {Hull} from '../dist/skin-hull.js';

const s = (w, h = w, n = 2) => ({w, h, n}),
  body = (length, front, rear, more = {}) => ({kind: 'body', length, front, rear, use: 'empty', ...more}),
  FORMS = Object.entries(COVER_FORMS);
/** A lying hull: a round piece, a flat-sided one and a tail that tapers and rises; a cover on its back over a joint. */
function onHull(shape, where = 'top') {
  const c = new CraftBuilder('sph'),
    first = c.root(body(2.4, s(1.25), s(1.5, 1.35, 3.4)), [0, 3, 1]);
  c.join(first, body(3, s(1.5, 1.35, 3.4), s(0.5), {shift: [0, -0.3]}));
  if (where === 'top') c.mount(first, shape, [0, 3.68, 0], [0, 1, 0]);
  else c.mount(first, shape, c.flank(first, 0.3, 0.1), [1, 0, 0]);
  // (The joint of the two hulls shares one slope.)
  const parts = completeShapes(c.parts);
  return {parts, cover: parts.at(-1), hull: parts[0]};
}
const corners = (geometry, visit) => {
  const at = geometry.getAttribute('position'),
    p = new T.Vector3();
  for (let i = 0; i < at.count; i++) visit(p.fromBufferAttribute(at, i), i);
};

for (const [form, shape] of FORMS)
  for (const where of ['top', 'side'])
    test(`${form}, ${where}: its edge is under the hull's skin all round, the rest stands on it`, () => {
      const {parts, cover} = onHull(shape, where),
        around = skinSurroundings(cover, parts),
        hull = new Hull(around.bodies);
      assert.equal(around.bodies.length, 2, 'it lies over the joint');
      let sizes = [];
      for (const lod of [0, 1, 2]) {
        const [piece, ...more] = buildSkin(shape, around, lod),
          index = piece.geometry.getIndex(),
          tone = piece.geometry.getAttribute('tone'),
          uses = new Map(),
          at = piece.geometry.getAttribute('position'),
          name = i => [at.getX(i), at.getY(i), at.getZ(i)].map(v => v.toFixed(4)).join();
        assert.equal(more.length, 0);
        let high = 0,
          low = 0;
        corners(piece.geometry, p => {
          assert.ok(Number.isFinite(p.x + p.y + p.z));
          const out = hull.outside(p);
          high = Math.max(high, out);
          low = Math.min(low, out);
        });
        assert.ok(
          high > 0.85 * shape.height && high < 1.15 * shape.height + 0.02,
          `lod ${lod}: ${high} high`
        );
        assert.ok(low < -0.004, `lod ${lod}: ${low} deep`);
        // Wherever the sheet ends, it ends inside the hull.
        for (let i = 0; i < index.count; i += 3) {
          // (A strap lies on the cover; its own edges are in that.)
          if (tone.getX(index.getX(i)) !== ZONE.fillet) continue;
          for (let k = 0; k < 3; k++) {
            const [a, b] = [name(index.getX(i + k)), name(index.getX(i + ((k + 1) % 3)))];
            if (a === b) continue;
            const key = a < b ? a + '|' + b : b + '|' + a;
            uses.set(key, (uses.get(key) ?? 0) + 1);
          }
        }
        for (const [key, count] of uses)
          if (count === 1)
            for (const end of key.split('|')) {
              const out = hull.outside(new T.Vector3(...end.split(',').map(Number)));
              assert.ok(out < 0.004, `lod ${lod}: an open edge ${out.toFixed(4)} m over the skin at ${end}`);
            }
        sizes.push(index.count / 3);
      }
      assert.ok(sizes[0] < 2600 && sizes[1] < 0.75 * sizes[0] && sizes[2] < 0.6 * sizes[1], sizes.join());
    });

test('a cover is light, and the air hardly feels it', () => {
  for (const [form, shape] of FORMS) {
    const {parts, cover} = onHull(shape),
      d = spec(cover),
      drag = list => bodyDragBoxes(list).reduce((sum, b) => sum + 4 * b.half.x * b.half.y, 0);
    assert.ok(d.mass > 0.2 && d.mass < 15, `${form}: ${d.mass} kg`);
    assert.ok(drag(parts) < 1.1 * drag(parts.filter(p => p !== cover)), form);
    validateCraft({version: 1, parts});
    const f = new Flight(parts, 'pad');
    f.dispose();
  }
});
test('limits, names and saving', () => {
  const wild = {...COVER_FORMS.spine, length: 1, front: 3, rear: 1, width: 9, height: 0},
    tame = limitShape(wild);
  assert.ok(isShape(tame) && tame.front + tame.rear <= tame.length && tame.front === tame.rear);
  assert.equal(tame.width, 3);
  assert.equal(isShape({...COVER_FORMS.spine, front: 5}), false);
  assert.equal(isShape({...COVER_FORMS.spine, form: 'cone'}), false);
  const {parts, cover} = onHull(COVER_FORMS.duct),
    back = loadCraft(JSON.parse(JSON.stringify(saveCraft(parts, 'x'))));
  assert.deepEqual(back.at(-1).shape, cover.shape);
  assert.equal(partName(cover), '配線ダクト');
  assert.equal(partName(part('shapedCover')), '背びれカバー');
});
test('made higher or longer it stays on its foot, and the hull stays where it is', () => {
  const {parts, cover, hull} = onHull(COVER_FORMS.spine),
    foot = p =>
      new T.Vector3(0, 0, -p.shape.height / 2).applyEuler(new T.Euler(...p.r)).add(new T.Vector3(...p.p)),
    next = reshape(parts, cover.id, {...cover.shape, height: 0.4, length: 4}),
    now = next.find(p => p.id === cover.id);
  assert.ok(foot(now).distanceTo(foot(cover)) < 1e-6);
  assert.deepEqual(next.find(p => p.id === hull.id).p, hull.p);
});

const mark = (o = {}) => ({
  kind: 'roundel',
  text: '',
  at: [0, 0],
  side: 1,
  turn: 0,
  size: 0.12,
  long: 1,
  ink: 0,
  ...o
});
test('a mark lies on the cover as on any skin: over it, facing out, saved and mirrored with it', () => {
  for (const [form, shape] of FORMS)
    for (const where of ['top', 'side']) {
      const {parts, cover} = onHull(shape, where),
        {bodies} = skinSurroundings(cover, parts),
        laid = new LaidCover(shape, bodies, 0),
        hull = new Hull(bodies),
        room = coverRoom(shape, 0),
        m = mark({at: [0.05, 0.3 * room], size: Math.min(0.3, 0.9 * room)});
      assert.equal(takesMarks(shape), true);
      assert.equal(markFits(m, shape, 1), true, form);
      assert.equal(markFits({...m, at: [0.05, shape.width / 2]}, shape, 1), false, form + ': over the edge');
      assert.equal(markFits({...m, at: [shape.length / 2, 0]}, shape, 1), false, form + ': over the end');
      const g = markGeometry(shape, [{mark: m, aspect: 1, code: 0}], undefined, laid),
        n = g.getAttribute('normal');
      let least = Infinity;
      corners(g, (p, i) => {
        const at = laid.locate(p),
          off = p.clone().sub(laid.point(at.y, at.s)).length();
        assert.ok(off < 0.02, `${form} ${where}: ${off} off the skin`);
        least = Math.min(least, hull.normal(p).dot(new T.Vector3().fromBufferAttribute(n, i)));
      });
      assert.ok(least > -0.35, `${form} ${where}: ${least}`);
      const there = laid.locate(laid.point(0.1, 0.4 * room));
      assert.ok(Math.abs(there.s - 0.4 * room) < 1e-3 && Math.abs(there.y - 0.1) < 1e-3);
    }
  const {parts, cover} = onHull(COVER_FORMS.spine),
    marked = parts.map(p =>
      p === cover ? {...p, paint: paintWith(undefined, [mark({at: [0.2, 0.05]})])} : p
    ),
    back = loadCraft(JSON.parse(JSON.stringify(saveCraft(marked, 'x'))));
  assert.deepEqual(marksOf(back.at(-1))[0].at, [0.2, 0.05]);
  assert.deepEqual(mirrorMark(mark({at: [0.2, 0.05]}), cover.shape, 'mirrored part').at, [0.2, -0.05]);
});
test('it hangs on its hull: painted, moved and staged with all that is joined there', () => {
  const {parts, cover, hull} = onHull(COVER_FORMS.duct);
  assert.ok(descendants(parts, hull.id).has(cover.id));
});
