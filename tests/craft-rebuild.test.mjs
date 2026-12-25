// After an edit only the parts it touches are made anew (craft-rebuild.ts). What stands there then must be, to the last
// vertex, the craft that would be made from nothing: for edits, undo and redo on every sample.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {state} from '../dist/app-state.js';
import {assets, groupNodes} from '../dist/asset-loader.js';
import {PARTS, part, preset, spec} from '../dist/catalog.js';
import {craftDress, detailStyle, dressing, fitted, laidOut, provisional} from '../dist/craft-livery.js';
import {renewCraft, renewing} from '../dist/craft-rebuild.js';
import {craftDresser} from '../dist/dress.js';
import {examples} from '../dist/examples.js';
import {hasTwoLevels, partModelUrl} from '../dist/hero-parts.js';
import {LiveryLook} from '../dist/livery-look.js';
import {finish} from '../dist/livery-layout.js';
import {settledShapes} from '../dist/shape-settle.js';
import {girthFollowers, withGirth} from '../dist/girth.js';
import {adapterFor, insertBetween, jointAt} from '../dist/insert-between.js';
import {reshape} from '../dist/reshape.js';
import {normalizeShape} from '../dist/shape.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';
import {slides} from '../dist/slide-way.js';
import {moveLinkedBranch} from '../dist/symmetric-branch.js';
import {tunePartModel} from '../dist/part-materials.js';
import {renderQuality} from '../dist/render-quality.js';
import {assumeQuality} from '../dist/scene.js';
import {prepareFlex} from '../dist/engine-flex.js';

T.DefaultLoadingManager.setURLModifier(url => new URL(url, 'http://site/').href);
globalThis.fetch = async request => {
  const {pathname} = new URL(request.url ?? request);
  return new Response(await readFile(new URL('../dist' + pathname, import.meta.url)));
};
globalThis.ProgressEvent ??= class extends Event {};
async function load(type) {
  if (assets.has(type)) return;
  const model = PARTS[type]?.model || type,
    url = PARTS[type] ? partModelUrl(model) : 'assets/parts/' + type + '.glb',
    data = await readFile(new URL('../dist/' + url, import.meta.url)),
    {scene} = await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    );
  tunePartModel(scene, false);
  // (As the page groups them: marks like GearCut0A are plain nodes and stay as they are.)
  if (hasTwoLevels(model)) groupNodes(scene);
  prepareFlex(scene);
  assets.set(type, scene);
}
const arrays = new WeakMap(),
  hash = array => {
    // (A buffer is shared by many: looked at once.)
    let known = arrays.get(array);
    if (known === undefined) {
      known = 0;
      for (const v of array) known = (Math.imul(known, 31) + Math.round(v * 1e4)) | 0;
      arrays.set(array, known);
    }
    return known;
  },
  round = v => Math.round(v * 1e5) / 1e5 + 0;
/** Everything that is drawn of an object, as text: one line a node. */
function drawn(root) {
  const lines = [];
  const walk = (o, depth) => {
    // (The cover of an engine that has lost its place in the row is put away, not taken off.)
    if (!o.visible && o.name === 'Automatic engine shroud') return;
    o.updateMatrix();
    let line = `${' '.repeat(depth)}${o.type} ${o.name} ${o.visible ? '' : 'hidden'} ${o.matrix.elements.map(round)}`;
    if (o instanceof T.Mesh) {
      const g = o.geometry,
        m = [o.material].flat();
      line +=
        ' ' +
        Object.entries(g.attributes)
          .map(([name, a]) => `${name}:${a.count}:${hash(a.array ?? a.data.array)}`)
          .join() +
        ` index:${g.index ? hash(g.index.array) : ''} ` +
        m
          .map(k =>
            o.userData.pierced ? k.customProgramCacheKey() : o.userData.sharedAsset ? k.uuid : k.type
          )
          .join() +
        ` ${o.castShadow} ${o.receiveShadow}`;
    }
    lines.push(line);
    for (const c of o.children) walk(c, depth + 1);
  };
  for (const [i, o] of root.children.entries()) {
    lines.push('part ' + i + ' ' + o.userData.partId);
    walk(o, 1);
  }
  return lines;
}
/** A hall with a craft that is changed, beside one where every craft is made from nothing. */
class Hall {
  root = new T.Group();
  known = new Map();
  other = new T.Group();
  otherKnown = new Map();
  look = null;
  show(parts, name, what) {
    state.parts = parts;
    const dress = craftDress(parts, true, name);
    if (this.look) this.look.set(dress.livery, dress.frame);
    else this.look = new LiveryLook(dress.livery, dress.frame);
    const craft = craftDresser(parts, dress, 'medium', this.look),
      made = renewCraft(this.root, this.known, parts, craft),
      all = renewCraft(this.other, this.otherKnown, parts, craft, true);
    assert.equal(all, parts.length);
    const [a, b] = [drawn(this.root), drawn(this.other)],
      at = a.findIndex((l, i) => l !== b[i]);
    assert.ok(
      at < 0 && a.length === b.length,
      `${what}\n${a[at]?.slice(0, 600)}\n${b[at]?.slice(0, 600)}\nafter ${a.slice(0, at).findLast(l => l.startsWith('part'))}`
    );
    return made;
  }
}
const again = parts => JSON.parse(JSON.stringify(parts));
for (const [id, [title]] of Object.entries(examples))
  test(`${id}: edited, taken back and done again it is the craft made from nothing`, async () => {
    assumeQuality(renderQuality(false, 1, 'main', 'medium'));
    const made = preset(id),
      whole = again(made.parts ?? made),
      name = title.split(' / ')[0];
    for (const type of [
      'floodlight',
      'gear-strut',
      'engine-bay',
      'intake-face',
      'engine-shroud',
      ...whole.map(p => p.type)
    ])
      if (!PARTS[type]?.shape && !whole.find(p => p.type === type)?.shape) await load(type);
    const hall = new Hall(),
      go = (parts, what) => hall.show(again(parts), name, `${id}, ${what}`);
    assert.equal(go(whole, 'new'), whole.length);
    assert.equal(go(whole, 'nothing changed'), 0);
    // A lamp on the side of the longest body.
    const [body] = whole
        .filter(p => p.shape?.kind === 'body')
        .sort((a, b) => spec(b).size[1] - spec(a).size[1]),
      on = body ?? whole[0],
      up = new T.Vector3(0, 1, 0).applyEuler(new T.Euler(...on.r)),
      lamp = (t, key) => ({
        ...part(
          'floodlight',
          new T.Vector3(...on.p)
            .addScaledVector(up, t)
            .add(new T.Vector3(spec(on).size[0] / 2, 0, 0))
            .toArray(),
          [0, 0, 0],
          on.id
        ),
        id: key,
        attachment: {mode: 'surface'}
      }),
      one = [...whole, lamp(0.1, 'one')],
      two = [...one, lamp(0.5, 'two')],
      few = go(one, 'a lamp put on');
    assert.ok(few <= Math.max(3, whole.length / 2), `${few} of ${one.length} made anew for a lamp`);
    go(two, 'a second lamp');
    go(one, 'undone');
    go(two, 'done again');
    go(
      two.map(p => (p.id === 'two' ? {...p, p: [p.p[0], p.p[1] + 0.07, p.p[2]]} : p)),
      'nudged'
    );
    go(
      two.filter(p => p.id !== 'one'),
      'the first lamp off'
    );
    go(whole, 'all taken back');
    // One of every kind of part taken off, with all that stands on it, put back and moved.
    const below = id => new Set(whole.filter(p => p.parent === id).flatMap(p => [p.id, ...below(p.id)])),
      kinds = new Map(whole.filter(p => p.parent).map(p => [p.type + (p.shape?.kind ?? ''), p]));
    for (const p of kinds.values()) {
      const gone = below(p.id).add(p.id);
      go(
        whole.filter(q => !gone.has(q.id)),
        `without ${p.type}`
      );
      go(whole, `${p.type} back`);
      go(
        whole.map(q => (q === p ? {...q, p: [q.p[0], q.p[1] + 0.11, q.p[2] - 0.06]} : q)),
        `${p.type} moved`
      );
    }
    // A body pulled wider, under what stands on it.
    const bodies = whole.filter(p => p.shape?.kind === 'body');
    for (const p of bodies.slice(0, 5)) {
      const wider = e => ({...e, w: e.w * 1.12});
      go(
        whole.map(q =>
          q === p ? {...q, shape: {...q.shape, front: wider(q.shape.front), rear: wider(q.shape.rear)}} : q
        ),
        'a body wider'
      );
    }
    go(whole, 'all as it was');
    // What the hands do afterwards: a body thicker all along, a part between two others, a pair slid along its body.
    for (const p of bodies.slice(0, 3)) {
      const shape = normalizeShape(withGirth(p.shape, 1.15)),
        made = reshape(whole, p.id, shape, {also: girthFollowers(whole, p.id, shape)});
      go(made, 'a body thicker at both ends');
      for (const node of [0, 1]) {
        const joint = jointAt(made, p.id, node),
          card = SHAPE_CARDS.find(c => c.id === 'adapter'),
          adapter = joint && adapterFor(made, joint, card.shape, card.type);
        if (!adapter) continue;
        const put = insertBetween(made, joint, adapter).parts;
        go(put, 'an adapter put between');
        go(made, 'the adapter taken back');
        go(put, 'the adapter again');
      }
      go(whole, 'as thick as before');
    }
    for (const p of whole.filter(q => slides(q) && q.symmetryGroup).slice(0, 4)) {
      const by = new T.Vector3(0, 0.15, 0).applyEuler(new T.Euler(...whole.find(q => q.id === p.parent).r)),
        slid = moveLinkedBranch(
          whole,
          p.id,
          {
            position: new T.Vector3(...p.p).add(by).toArray(),
            rotation: [...p.r],
            parent: p.parent,
            attachment: {mode: 'surface'}
          },
          true
        );
      go(slid.parts, `${p.type} and its counterparts slid`);
      go(whole, `${p.type} slid back`);
    }
    go(
      whole.map(p => ({...p, stage: p.stage + 1})),
      'other stages'
    );
    go(
      whole.map(p => ({...p, p: [p.p[0], p.p[1] + 1, p.p[2]]})),
      'all of it higher'
    );
    go(whole, 'as it was');
    // Opened anew, made a step at a time on a stage of its own: the rebuild after it finds every object ready.
    const opened = settledShapes(again(whole)),
      stage = new T.Group(),
      known = new Map(),
      dress = finish(dressing(opened, name));
    hall.look.set(dress.livery, dress.frame);
    assert.equal(
      finish(renewing(stage, known, opened, craftDresser(opened, dress, 'medium', hall.look), true, true)),
      opened.length
    );
    hall.root = stage;
    hall.known = known;
    assert.equal(go(settledShapes(opened), 'opened'), 0);
  });
test('a craft whose fittings were not laid out yet when the next edit came is not laid out in one go when it comes back', () => {
  const made = preset('research-ship'),
    whole = again(made.parts ?? made),
    before = craftDress(whole, true, 'Petrel'),
    {livery} = before,
    fewer = whole.slice(0, -1);
  // The lettering has its place, the fittings have not.
  const frame = laidOut(fewer, livery),
    first = provisional(fewer, livery, before.frame);
  assert.ok(first);
  assert.deepEqual(first.marks, frame.marks);
  fitted(fewer, craftDress(fewer, true, 'Petrel'), detailStyle(livery));
  assert.equal(provisional(fewer, livery, before.frame), null);
});
