// Mesh hygiene of the part GLBs: finds mesh islands that face inwards, which a pointer ray or a surface
// attachment would pass through from outside (three.js raycasts front faces only on single-sided
// materials, and shades a back face with a flipped normal).
//   node tools/part-winding.mjs [dir] [--all]
// An island is a set of triangles connected through shared positions. A closed island must have a positive
// signed volume. An open one (a panel, a skin) is judged by its vertex normals: the stored normal of each
// triangle must agree with its winding, and, as a hint only (listed with --all), it should face away
// from the part's axis.
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

const args = process.argv.slice(2),
  dir = args.find(a => !a.startsWith('--')) ?? 'src/assets/parts',
  all = args.includes('--all');
const SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4},
  READ = {5121: 'readUInt8', 5123: 'readUInt16LE', 5125: 'readUInt32LE', 5126: 'readFloatLE'},
  COUNT = {SCALAR: 1, VEC3: 3};

function accessor(gltf, bin, index) {
  const a = gltf.accessors[index],
    view = gltf.bufferViews[a.bufferView],
    n = COUNT[a.type],
    stride = view.byteStride ?? SIZE[a.componentType] * n,
    start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0),
    out = new Float64Array(a.count * n);
  for (let i = 0; i < a.count; i++)
    for (let k = 0; k < n; k++)
      out[i * n + k] = bin[READ[a.componentType]](start + i * stride + k * SIZE[a.componentType]);
  return out;
}

/** Islands of one GLB with their findings: {node, material, triangles, closed, volume, agree, outward}. */
export function windingReport(file) {
  const data = readFileSync(file),
    length = data.readUInt32LE(12),
    gltf = JSON.parse(data.subarray(20, 20 + length).toString('utf8')),
    bin = data.subarray(20 + length + 8),
    islands = [];
  for (const node of gltf.nodes ?? []) {
    if (node.mesh === undefined) continue;
    const offset = node.translation ?? [0, 0, 0];
    for (const primitive of gltf.meshes[node.mesh].primitives) {
      const position = accessor(gltf, bin, primitive.attributes.POSITION),
        normal = accessor(gltf, bin, primitive.attributes.NORMAL),
        index = accessor(gltf, bin, primitive.indices);
      // Weld by position (the exporter splits vertices at hard edges).
      const weld = new Map(),
        id = new Int32Array(position.length / 3);
      for (let i = 0; i < id.length; i++) {
        const key = [0, 1, 2].map(k => Math.round(position[i * 3 + k] * 1e5)).join();
        if (!weld.has(key)) weld.set(key, weld.size);
        id[i] = weld.get(key);
      }
      const parent = Int32Array.from({length: weld.size}, (_, i) => i),
        find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      for (let t = 0; t < index.length; t += 3) {
        const a = find(id[index[t]]);
        parent[find(id[index[t + 1]])] = a;
        parent[find(id[index[t + 2]])] = a;
      }
      const groups = new Map();
      for (let t = 0; t < index.length; t += 3) {
        const root = find(id[index[t]]);
        if (!groups.has(root)) groups.set(root, []);
        groups.get(root).push(t);
      }
      for (const triangles of groups.values()) {
        const edges = new Map();
        let volume = 0,
          agree = 0,
          outward = 0,
          area = 0;
        for (const t of triangles) {
          const v = [0, 1, 2].map(k => {
            const i = index[t + k];
            return [0, 1, 2].map(c => position[i * 3 + c] + offset[c]);
          });
          const e1 = v[1].map((x, c) => x - v[0][c]),
            e2 = v[2].map((x, c) => x - v[0][c]),
            n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
          volume += (v[0][0] * n[0] + v[0][1] * n[1] + v[0][2] * n[2]) / 6;
          const stored = [0, 1, 2].map(c => [0, 1, 2].reduce((s, k) => s + normal[index[t + k] * 3 + c], 0));
          agree += n[0] * stored[0] + n[1] * stored[1] + n[2] * stored[2];
          // Away from the Y axis through the island's own place (radial parts), weighted by area.
          const mid = [0, 2].map(c => (v[0][c] + v[1][c] + v[2][c]) / 3);
          outward += n[0] * mid[0] + n[2] * mid[1];
          area += Math.hypot(...n) / 2;
          for (let k = 0; k < 3; k++) {
            const a = id[index[t + k]],
              b = id[index[t + ((k + 1) % 3)]],
              key = a < b ? a + '_' + b : b + '_' + a;
            edges.set(key, (edges.get(key) ?? 0) + 1);
          }
        }
        islands.push({
          node: node.name,
          material: gltf.materials[primitive.material]?.name,
          triangles: triangles.length,
          closed: [...edges.values()].every(count => count === 2),
          volume,
          agree,
          outward,
          area
        });
      }
    }
  }
  return islands;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let bad = 0;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.glb')) continue;
    for (const island of windingReport(join(dir, name))) {
      const problems = [];
      if (island.closed && island.volume < -1e-9) problems.push('closed island wound inwards');
      if (island.agree < 0) problems.push('normals disagree with winding');
      if (all && !island.closed && island.outward < -0.3 * island.area && island.area > 2e-3)
        problems.push('hint: open island faces the axis');
      if (!problems.length) continue;
      if (!problems[0].startsWith('hint')) bad++;
      console.log(
        `${name}\t${island.node}\t${island.material}\t${island.triangles} tris\t${problems.join('; ')}`
      );
    }
  }
  console.log(bad ? `${bad} inward islands` : 'no inward islands');
  process.exitCode = bad ? 1 : 0;
}
