// The rockets a newcomer built to shoot as far as they go (n5-far): capsule, tank and engine, the four fins of the hall; the
// tank made longer; then a stronger engine, a longer tank yet and the fins moved to its foot; at last its fins short and thick.
import {spec} from '../../dist/catalog.js';
import {exchange} from '../../dist/craft-exchange.js';
import {cureOf, withCure} from '../../dist/fin-cure.js';
import {reshape} from '../../dist/reshape.js';
import {weightOf} from '../../dist/craft-figures.js';
import {nextPart} from '../../dist/first-craft.js';
import {stouterFins} from '../../dist/farther.js';
import {putOn} from './hall-craft.mjs';

export const cured = parts => {
  const search = cureOf(parts);
  for (;;) {
    const next = search.next();
    if (next.done) return withCure(parts, next.value) ?? parts;
  }
};
const tankOf = parts => parts.find(p => p.shape?.kind === 'body' && spec(p).fuel);
/** The tank as long as makes the craft so heavy (kg). */
export function heavy(parts, mass) {
  const tank = tankOf(parts);
  let low = 0.3,
    high = 30;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    if (weightOf(reshape(parts, tank.id, {...tank.shape, length: mid})).mass < mass) low = mid;
    else high = mid;
  }
  return reshape(parts, tank.id, {...tank.shape, length: low});
}
function bare() {
  let parts = [];
  const passed = new Set(['chute', 'fins']);
  for (let next; (next = nextPart('rocket', parts, passed));) parts = putOn(parts, next, 'vab');
  return parts;
}
export const first = () => cured(bare());
export const second = () => heavy(first(), 3410);
export const third = () => {
  const parts = second(),
    engine = parts.find(p => p.type === 'engine');
  return cured(heavy(exchange(parts, engine.id, {type: 'engineSeaMedium', shape: undefined}).parts, 7750));
};
/** His sixth (n6-far): the medium engine under a rocket whose fins had been made larger, four fins more, a much longer tank. */
export const sixth = () => {
  const swap = (parts, type) =>
      exchange(parts, parts.find(p => spec(p).thrust).id, {type, shape: undefined}).parts,
    fifth = heavy(stouterFins(swap(second(), 'engineCluster'))[1], 5780);
  const strong = swap(fifth, 'engineSeaMedium');
  return heavy(withCure(strong, {kind: 'four', span: 1.4, at: tankOf(strong).id, instead: []}), 11180);
};
/** The third with its fins as 「翼を短く厚く」 made them. */
export const stubby = () => {
  const parts = third(),
    fin = parts.find(p => p.shape?.kind === 'wing'),
    [root, tip] = fin.shape.thick;
  return reshape(parts, fin.id, {
    ...fin.shape,
    span: fin.shape.span * 0.75,
    thick: [Math.max(root * 1.5, 0.12), Math.max(tip * 1.5, 0.1)]
  });
};
