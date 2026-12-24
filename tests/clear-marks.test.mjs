import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/examples.js';
import {preset, spec} from '../dist/catalog.js';
import {craftDress, fitted} from '../dist/craft-livery.js';
import {CraftSurfaces, Field, onMark} from '../dist/livery-layout.js';
import {craftKind} from '../dist/livery-frame.js';
import {bodySkin} from '../dist/shape-skin.js';
import {bodyFeatures, directionAt} from '../dist/skin-body.js';
import {examples} from '../dist/examples.js';

const styleOf = parts => {
  const kind = craftKind(parts);
  return kind === 'jet' || kind === 'transport' ? 'aircraft' : kind;
};
/** Points all over a patch round a place of a body's skin. */
function* over(skin, y, theta, [across, along]) {
  const s = skin.at(y),
    r = (s.w + s.h) / 4;
  for (let i = -4; i <= 4; i++)
    for (let j = -4; j <= 4; j++)
      yield skin.point(y + (along * j) / 4, theta + ((across * i) / 4 / r) * 0.98);
}
test('Nothing the skin brings of itself lies on a mark, a window, a door or another fitting, on any craft', () => {
  let looked = 0;
  for (const [key, [title]] of Object.entries(examples)) {
    const parts = preset(key),
      dress = craftDress(parts, true, title.split(' / ')[0]),
      hull = new CraftSurfaces(parts, dress.livery),
      details = fitted(parts, dress, styleOf(parts));
    for (const p of parts) {
      const {shape} = spec(p);
      if (shape?.kind !== 'body') continue;
      const skin = bodySkin(shape),
        m = hull.place(p),
        patches = (details.get(p.id) ?? []).filter(
          // (A strake follows a curve: livery-layout.test.mjs looks along it.)
          d => !d.end && d.built?.kind !== 'strake'
        ),
        openings = bodyFeatures(shape).map(f => ({
          at: skin.point(f.y, directionAt(skin, f.y, f.girth)),
          half: [f.halfW, f.halfH]
        }));
      for (const d of patches) {
        looked++;
        for (const q of over(skin, d.y, d.theta, d.half)) {
          for (const o of openings)
            assert.ok(
              Math.abs(q.y - o.at.y) > o.half[1] || Math.hypot(q.x - o.at.x, q.z - o.at.z) > o.half[0] * 0.97,
              `${key}: fitting ${d.zone} on an opening`
            );
          q.applyMatrix4(m);
          for (const mark of dress.frame.marks)
            assert.ok(!onMark(mark, dress.livery, q, 0), `${key}: fitting ${d.zone} on the ${mark.what}`);
        }
      }
    }
  }
  assert.ok(looked > 150, `${looked} fittings`);
});
test('What a hull has on one side does not keep its twin off the other', () => {
  const parts = preset('research-sub'),
    dress = craftDress(parts, true, 'Narwhal'),
    all = [...fitted(parts, dress, 'submarine').values()].flat(),
    slots = all.filter(d => d.zone === 37);
  for (const s of slots)
    assert.ok(
      slots.some(t => Math.abs(t.y - s.y) < 0.01 && Math.abs(t.theta + s.theta) < 0.02),
      'a row of flood slots on one side only'
    );
});
test('What is taken on the back of a hull is taken on both sides of the line where it is unrolled', () => {
  const f = new Field(0, -Math.PI, 0.1, (2 * Math.PI) / 120, 20, 120, true);
  f.block(1, Math.PI, 0.3, 0.4);
  assert.equal(f.clear(1, -Math.PI + 0.2, 0.1, 0.1), -1);
  assert.equal(f.clear(1, Math.PI - 0.2, 0.1, 0.1), -1);
  assert.equal(f.clear(1, 0, 0.1, 0.1), 0);
  assert.equal(f.clear(0.4, Math.PI - 0.05, 0.1, 0.2), 0, 'a fitting may lie across that line');
});
