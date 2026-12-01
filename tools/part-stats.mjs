// Triangles, vertices, draw calls (primitives per node) and bytes of every part GLB; with a second directory
// (or a JSON written by --json), the change against it.
//   node tools/part-stats.mjs [dir] [--json=out.json] [--against=before.json]
// Reads the GLB JSON chunk only: no decoder, no three.
import {readFileSync, readdirSync, writeFileSync, statSync} from 'node:fs';
import {join} from 'node:path';

const args = process.argv.slice(2),
  option = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3),
  dir = args.find(a => !a.startsWith('--')) ?? 'src/assets/parts';

/** Statistics of one GLB as it is drawn: a mesh used by several nodes counts once per node. */
export function glbStats(file) {
  const data = readFileSync(file),
    length = data.readUInt32LE(12),
    gltf = JSON.parse(data.subarray(20, 20 + length).toString('utf8'));
  let triangles = 0,
    vertices = 0,
    draws = 0;
  const materials = new Set();
  for (const node of gltf.nodes ?? []) {
    if (node.mesh === undefined) continue;
    for (const primitive of gltf.meshes[node.mesh].primitives) {
      const positions = gltf.accessors[primitive.attributes.POSITION].count;
      triangles +=
        (primitive.indices === undefined ? positions : gltf.accessors[primitive.indices].count) / 3;
      vertices += positions;
      draws++;
      if (primitive.material !== undefined) materials.add(gltf.materials[primitive.material].name);
    }
  }
  return {triangles, vertices, draws, bytes: statSync(file).size, materials: [...materials].sort()};
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const stats = {};
  for (const name of readdirSync(dir).sort())
    if (name.endsWith('.glb')) stats[name.slice(0, -4)] = glbStats(join(dir, name));
  if (option('json')) writeFileSync(option('json'), JSON.stringify(stats, null, 1));
  const before = option('against') ? JSON.parse(readFileSync(option('against'), 'utf8')) : null,
    total = {triangles: 0, vertices: 0, draws: 0, bytes: 0},
    totalBefore = {triangles: 0, bytes: 0},
    ratio = (a, b) => (b ? (a / b).toFixed(2) + 'x' : '-');
  console.log(
    [
      'part',
      'tris',
      'verts',
      'draws',
      'bytes',
      ...(before ? ['tris before', 'x', 'bytes before', 'x'] : [])
    ].join('\t')
  );
  for (const [name, s] of Object.entries(stats)) {
    for (const key of Object.keys(total)) total[key] += s[key];
    const b = before?.[name];
    if (b) for (const key of Object.keys(totalBefore)) totalBefore[key] += b[key];
    console.log(
      [
        name,
        s.triangles,
        s.vertices,
        s.draws,
        s.bytes,
        ...(before
          ? [b?.triangles ?? '-', ratio(s.triangles, b?.triangles), b?.bytes ?? '-', ratio(s.bytes, b?.bytes)]
          : [])
      ].join('\t')
    );
  }
  console.log(
    [
      'TOTAL',
      total.triangles,
      total.vertices,
      total.draws,
      total.bytes,
      ...(before
        ? [
            totalBefore.triangles,
            ratio(total.triangles, totalBefore.triangles),
            totalBefore.bytes,
            ratio(total.bytes, totalBefore.bytes)
          ]
        : [])
    ].join('\t')
  );
}
