// A plain simplification for what is seen small or only as a shadow: vertices that fall into one cell of a grid become
// one, and the triangles that lose their area go. Quick enough to be made when it is first needed. Pure.
import * as T from 'three';

/**
 * A geometry with its vertices gathered in cells of `cell` metres; `names`: the attributes it keeps. Vertices that look
 * different ways stay apart (`facing`), so that edges keep their light; a shadow needs none of that.
 */
export function clustered(
  source: T.BufferGeometry,
  cell: number,
  names: readonly string[],
  facing: boolean
): T.BufferGeometry {
  const {position, normal} = source.attributes,
    {index} = source,
    count = index ? index.count : position.count,
    cells = new Map<string, number>(),
    member: number[] = [],
    of = new Int32Array(position.count).fill(-1),
    sum: number[] = [],
    weight: number[] = [],
    look = (v: number) => (v > 0.4 ? 2 : v < -0.4 ? 0 : 1),
    gather = (i: number): number => {
      if (of[i] >= 0) return of[i];
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      let key = `${Math.round(x / cell)},${Math.round(y / cell)},${Math.round(z / cell)}`;
      if (facing && normal) key += `,${look(normal.getX(i))}${look(normal.getY(i))}${look(normal.getZ(i))}`;
      let id = cells.get(key);
      if (id === undefined) {
        id = member.length;
        cells.set(key, id);
        member.push(i);
        sum.push(0, 0, 0);
        weight.push(0);
      }
      sum[3 * id] += x;
      sum[3 * id + 1] += y;
      sum[3 * id + 2] += z;
      weight[id]++;
      return (of[i] = id);
    },
    // Where a cell's vertices meet: by their place alone, so that no gap opens between two that face apart.
    triangles: number[] = [],
    seen = new Set<string>();
  for (let i = 0; i + 2 < count; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => gather(index ? index.getX(i + k) : i + k));
    if (a === b || b === c || c === a) continue;
    // One of two that fell together is enough.
    const least = Math.min(a, b, c),
      key = least === a ? `${a},${b},${c}` : least === b ? `${b},${c},${a}` : `${c},${a},${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    triangles.push(a, b, c);
  }
  const places = new Float32Array(member.length * 3),
    out = new T.BufferGeometry();
  for (let i = 0; i < places.length; i++) places[i] = sum[i] / weight[Math.floor(i / 3)];
  for (const name of names) {
    if (name === 'position') {
      out.setAttribute('position', new T.BufferAttribute(places, 3));
      continue;
    }
    const from = source.attributes[name];
    if (!from) continue;
    const {itemSize} = from,
      values = new Float32Array(member.length * itemSize);
    for (const [id, i] of member.entries())
      for (let k = 0; k < itemSize; k++) values[id * itemSize + k] = from.getComponent(i, k);
    out.setAttribute(name, new T.BufferAttribute(values, itemSize));
  }
  out.setIndex(triangles);
  return out;
}
