import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boundMark,
  liveryIn,
  markAxes,
  markFits,
  marksOf,
  mirrorMark,
  outwardOf,
  paintWith,
  readMarks,
  takesMarks,
  uprightTurn
} from '../dist/marks.js';
import {changeMark, twinsOf} from '../dist/mark-edit.js';
import {markGeometry} from '../dist/skin-details.js';
import {drawnBody} from '../dist/skin-tail.js';
import {bodySkin} from '../dist/shape-skin.js';
import {isPaintId, paintCraft, paintParts} from '../dist/paint.js';
import {frozenLivery} from '../dist/craft-livery.js';
import {readLivery} from '../dist/livery-plan.js';
import {defaultScheme, schemeLivery} from '../dist/livery-schemes.js';
import '../dist/examples.js';
import {preset, spec} from '../dist/catalog.js';
import {validateCraft} from '../dist/core.js';
import {loadCraft, saveCraft} from '../dist/craft-save.js';

const mark = (more = {}) => ({
    kind: 'text',
    text: 'NEMO',
    at: [0, Math.PI / 2],
    side: 1,
    turn: 0,
    size: 0.3,
    long: 8,
    ink: 1,
    ...more
  }),
  near = (a, b, by = 0.003) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`),
  four = () => 4,
  plane = () => preset('regional-twin'),
  hullOf = parts =>
    parts.find(p => spec(p).shape?.kind === 'body' && Math.abs(p.p[0]) < 0.01 && spec(p).shape.length > 3),
  wingOf = parts => parts.find(p => spec(p).shape?.kind === 'wing' && Math.abs(p.p[0]) > 0.3);

test('A mark comes back from the paint as it was put on, in any script', () => {
  for (const text of ['NEMO', '星をめざす', 'Привет 42', 'a%b&c*d|e', '%26%2A', '🚀 1', '']) {
    const paint = paintWith(undefined, [mark({text, at: [-1.234, 0.5], turn: -2, side: -1})]);
    assert.ok(isPaintId(paint), text);
    const [back] = readMarks(paint);
    assert.equal(back.text, text);
    near(back.at[0], -1.234);
    near(back.turn, -2, 0.01);
    assert.equal(back.side, -1);
  }
});
test('Text is one line of at most twelve characters', () => {
  assert.equal(boundMark(mark({text: 'ABCDEFGHIJKLMNOP'})).text, 'ABCDEFGHIJKL');
  assert.equal(boundMark(mark({text: 'a\nb\u202ec\u0000d'})).text, 'a b c d');
});
test('Marks of a file that are not of this game are refused', () => {
  const good = '2.0.0.1.0.300.80.1.A',
    bad = [
      '*' + good, // no end
      '**',
      '*' + Array(9).fill(good).join('&') + '*',
      '*7.0.0.1.0.300.80.1.A*',
      '*2.0.0.1.0.9999.80.1.A*',
      '*2.0.0.1.0.300.80.5.A*',
      '*2.0.0.1.200.300.80.1.A*',
      '*2.0.0.1.0.300.80.1.A\nB*',
      '*' + good + '*not a livery'
    ];
  assert.ok(isPaintId('*' + good + '*'));
  for (const paint of bad) assert.equal(isPaintId(paint), false, paint);
  const parts = plane();
  hullOf(parts).paint = bad[2];
  assert.throws(() => validateCraft(parts));
});
test('Painting the craft or a part, launching and saving keep the marks', () => {
  const parts = plane(),
    hull = hullOf(parts),
    livery = schemeLivery(defaultScheme(parts));
  hull.paint = paintWith(hull.paint, [mark({text: '星'})]);
  const says = list => marksOf(list.find(p => p.id === hull.id)).map(m => m.text);
  assert.deepEqual(says(paintCraft(parts, livery)), ['星']);
  assert.deepEqual(says(paintParts(parts, new Set([hull.id]), livery)), ['星']);
  const flown = frozenLivery(parts, 'Heron');
  assert.deepEqual(says(flown), ['星']);
  assert.ok(readLivery(liveryIn(flown.find(p => p.id === hull.id).paint)));
  const loaded = loadCraft(JSON.parse(JSON.stringify(saveCraft(parts, 'x'))));
  assert.ok(loaded.some(p => marksOf(p)[0]?.text === '星'));
});
test('A mark stays whole: not over an end, an edge or what moves', () => {
  const parts = plane(),
    {shape} = spec(hullOf(parts)),
    wing = spec(wingOf(parts)).shape,
    end = shape.length / 2;
  assert.ok(markFits(mark(), shape, 4));
  assert.equal(markFits(mark({at: [end - 0.2, 1.5]}), shape, 4), false);
  assert.equal(markFits(mark({size: 4}), shape, 4), false);
  assert.ok(markFits(mark({at: [0.5, 0.4], size: 0.2}), wing, 2));
  assert.equal(markFits(mark({at: [0.5, 0.99], size: 0.2}), wing, 2), false);
  assert.equal(markFits(mark({at: [0.999, 0.4], size: 0.2}), wing, 2), false);
  assert.equal(takesMarks(undefined), false);
});
test('On the other side a mark is as high, stands as upright and is not mirror writing', () => {
  const parts = plane(),
    {shape} = spec(hullOf(parts)),
    // Up on the port side is toward the top line: against X round the part there, along it on the other.
    turn = uprightTurn([-1, 0]),
    here = mark({at: [0.4, 1.2], turn}),
    there = mirrorMark(here, shape, 'same part');
  near(there.at[1], -1.2);
  near(there.at[0], 0.4);
  const up = markAxes(there).up;
  near(up[0], 1);
  near(up[1], 0);
  assert.deepEqual(mirrorMark(there, shape, 'same part').at, here.at);
  const wing = spec(wingOf(parts)).shape,
    upper = mark({at: [0.5, 0.4], turn: uprightTurn([0, 1], outwardOf(wing, 1))}),
    lower = mirrorMark(upper, wing, 'same part');
  assert.equal(lower.side, -1);
  near(markAxes(lower, outwardOf(wing, -1)).up[1], 1);
});
test('A mark is put on, moved and taken off with its twin', () => {
  const parts = plane(),
    hull = hullOf(parts),
    first = {id: hull.id, mark: mark({at: [0.4, 1.2]})},
    on = changeMark(parts, null, first, true, four);
  const at = (list, id = hull.id) => marksOf(list.find(p => p.id === id));
  assert.equal(at(on.parts).length, 2);
  assert.deepEqual([...on.changed], [hull.id]);
  assert.equal(at(parts).length, 0, 'the craft before is left alone');
  // (What was read back from the paint is what the workshop moves.)
  const read = {id: hull.id, mark: at(on.parts)[on.at.index]},
    moved = changeMark(on.parts, read, {id: hull.id, mark: {...read.mark, at: [-0.5, 1]}}, true, four);
  assert.equal(at(moved.parts).length, 2);
  assert.ok(at(moved.parts).every(m => Math.abs(m.at[0] + 0.5) < 0.002));
  const wing = wingOf(parts),
    over = changeMark(
      moved.parts,
      {id: hull.id, mark: at(moved.parts)[moved.at.index]},
      {id: wing.id, mark: mark({at: [0.5, 0.4]})},
      true,
      four
    );
  assert.equal(at(over.parts).length, 0);
  assert.equal(at(over.parts, wing.id).length, 1);
  assert.equal(over.parts.filter(p => marksOf(p).length).length, 2, 'the other wing has it too');
  const off = changeMark(over.parts, {id: wing.id, mark: at(over.parts, wing.id)[0]}, null, true, four);
  assert.ok(off.parts.every(p => !marksOf(p).length));
});
test('On a standing rocket the other side is the one across it', () => {
  const parts = preset('crew-launcher'),
    tank = parts.find(p => spec(p).shape?.kind === 'body' && spec(p).shape.length > 4),
    one = {id: tank.id, mark: mark({at: [0.5, 0.2], turn: 1.5})},
    [twin, ...rest] = twinsOf(parts, one, 4);
  assert.equal(rest.length, 0);
  near(twin.mark.at[0], 0.5);
  near(twin.mark.at[1], 0.2 - Math.PI);
  near(twin.mark.turn, 1.5);
  const [back] = twinsOf(parts, twin, 4);
  near(back.mark.at[1], 0.2);
  // Put on, read back and moved: the one across goes along.
  const on = changeMark(parts, null, one, true, four),
    list = on.parts.find(p => p.id === tank.id),
    moved = changeMark(
      on.parts,
      {id: tank.id, mark: marksOf(list)[on.at.index]},
      {id: tank.id, mark: {...one.mark, at: [-0.5, -1]}},
      true,
      four
    );
  assert.deepEqual(
    marksOf(moved.parts.find(p => p.id === tank.id))
      .map(m => Math.round(m.at[1] * 100) / 100)
      .sort((a, b) => a - b),
    [-1, 2.14]
  );
});
test('A mark on the top line has no twin, and a part takes eight', () => {
  const parts = plane(),
    hull = hullOf(parts);
  assert.equal(twinsOf(parts, {id: hull.id, mark: mark({at: [0, 0]})}, 4).length, 0);
  let list = parts;
  for (let i = 0; i < 8; i++)
    list = changeMark(list, null, {id: hull.id, mark: mark({at: [i * 0.1, 1]})}, false, four).parts;
  assert.equal(changeMark(list, null, {id: hull.id, mark: mark()}, false, four), null);
  assert.ok(isPaintId(list.find(p => p.id === hull.id).paint));
});
test('Marks lie on the skin, each over the one before', () => {
  const {shape} = spec(hullOf(plane())),
    laid = [0, 1].map(() => ({mark: mark({kind: 'roundel'}), aspect: 1, code: 0})),
    g = markGeometry(shape, laid),
    p = g.getAttribute('position'),
    half = p.count / 2;
  let least = Infinity,
    apart = 0;
  for (let i = 0; i < half; i++) {
    const a = Math.hypot(p.getX(i), p.getZ(i)),
      b = Math.hypot(p.getX(i + half), p.getZ(i + half));
    least = Math.min(least, b - a);
    apart = Math.max(apart, b - a);
  }
  assert.ok(least > -1e-5 && apart > 0.0003);
});
test('A mark lies on the skin that is drawn, where that is leaner than the body reckoned with', () => {
  const bodies = preset('sport-jet').filter(p => spec(p).shape?.kind === 'body' && spec(p).shape.look);
  assert.ok(bodies.length >= 2);
  for (const p of bodies) {
    const {shape} = spec(p),
      skin = bodySkin(drawnBody(shape)),
      made = markGeometry(shape, [{mark: mark({at: [0, 0], size: 0.12}), aspect: 3, code: 0}]),
      at = made.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)],
        on = skin.point(y, skin.theta({x, y, z}));
      near(Math.hypot(x - on.x, z - on.z), 0, 0.006);
    }
  }
});
