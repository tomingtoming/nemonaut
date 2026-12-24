// Shells that stand on each other wall to wall about one axis are one room and one shroud: the cone that closes over a
// payload and the wall under it. Pure: from the parts alone.
import * as T from 'three';
import type {Part} from './catalog.js';
import {partRotation} from './part-frame.js';
import type {ShellShape} from './shape.js';

export interface StackedShell {
  id: string;
  shape: ShellShape;
  /** Its middle over that of the lowest one (m, along the axis). */
  over: number;
}
/** The shells that a wall stands in, the lowest first; it alone where nothing stands on or under it. */
export function shellStack(parts: readonly Part[], p: Part): StackedShell[] {
  const own = p.shape;
  if (own?.kind !== 'shell' || own.form === 'fairing') return [];
  const back = new T.Matrix4()
      .compose(new T.Vector3(...p.p), partRotation(p), new T.Vector3(1, 1, 1))
      .invert(),
    all = [{id: p.id, shape: own, over: 0}];
  for (const q of parts) {
    const {shape} = q;
    if (q === p || shape?.kind !== 'shell' || shape.form === 'fairing') continue;
    const at = new T.Vector3(...q.p).applyMatrix4(back),
      up = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(q)).transformDirection(back);
    if (Math.hypot(at.x, at.z) < 0.02 && up.y > 0.9999) all.push({id: q.id, shape, over: at.y});
  }
  // A wall that lets go carries one that does not.
  const joined = (low: StackedShell, high: StackedShell) =>
      low.shape.form === 'interstage' &&
      high.shape.form === 'skirt' &&
      Math.abs(high.over - low.over - (low.shape.length + high.shape.length) / 2) < 0.03 &&
      Math.abs(low.shape.front.w - high.shape.rear.w) < 0.03,
    [mine] = all,
    low = all.find(s => joined(s, mine)) ?? mine,
    high = all.find(s => joined(low, s));
  return (high ? [low, high] : [low]).map(s => ({...s, over: s.over - low.over}));
}
