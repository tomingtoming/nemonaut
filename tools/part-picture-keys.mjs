// What the picture of every card of the parts library was taken from, as a short text each: tools/part-pictures.mjs writes them down
// beside the pictures, tests/card-pictures.test.mjs compares. Paint and light are not in it: after a change of those run the tool too.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PARTS} from '../dist/catalog.js';
import {HIDDEN_PARTS} from '../dist/kompeito.js';
import {hasTwoLevels, partModelUrl} from '../dist/hero-parts.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {thumbnailEye, thumbnailScale} from '../dist/thumbnail-view.js';

const short = (...values) => {
  const h = createHash('sha256');
  for (const v of values) h.update(typeof v === 'string' || v instanceof Uint8Array ? v : JSON.stringify(v));
  return h.digest('hex').slice(0, 12);
};
/** @returns {Record<string, string>} by the name of the file, without its ending. */
export function pictureKeys() {
  const keys = {},
    shown = Object.entries(PARTS).filter(([type, d]) => !d.hidden || HIDDEN_PARTS.has(type)),
    // (The parts of a category share a scale.)
    sizes = Map.groupBy(Object.entries(PARTS), ([, d]) => d.cat);
  for (const [type, d] of shown) {
    const model = d.model || type,
      url = partModelUrl(model);
    keys['part-' + type] = short(
      readFileSync(new URL('../src/' + url, import.meta.url)),
      hasTwoLevels(model),
      d.size,
      d.stackDiameters ?? null,
      thumbnailEye(type, !!d.thrust),
      thumbnailScale(d.size),
      Math.max(...sizes.get(d.cat).flatMap(([, o]) => o.size))
    );
  }
  for (const {id, type, shape, look} of SHAPE_CARDS)
    keys['shape-' + id] = short(
      type,
      shape,
      look ?? null,
      buildSkin(shape, {}, 1).map(({role, geometry}) => [
        role,
        // To the millimetre.
        Array.from(geometry.getAttribute('position').array, v => Math.round(v * 1000) + 0)
      ])
    );
  return keys;
}
