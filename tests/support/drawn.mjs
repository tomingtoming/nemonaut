// What is drawn of a craft, as text, and a hall that compares a craft changed in place (craft-rebuild.ts) with the same one
// made from nothing.
import assert from 'node:assert/strict';
import * as T from 'three';
import {state} from '../../dist/app-state.js';
import {craftDress} from '../../dist/craft-livery.js';
import {renewCraft} from '../../dist/craft-rebuild.js';
import {craftDresser} from '../../dist/dress.js';
import {LiveryLook} from '../../dist/livery-look.js';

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
export function drawn(root) {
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
export class Hall {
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
