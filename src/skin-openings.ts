// Real holes in a craft's skin: the bays of its landing gear. The skins are made by others and shared between equal
// parts, so no triangle is cut. The meshes with an opening get a copy of their material that leaves out every
// fragment inside it; the bay's own frame and walls (gear-legs.ts) stand round the edge. Only these
// meshes pay for it. Whatever is picked, dropped or measured on the skin still meets the whole one.
import * as T from 'three';

/** A rounded rectangle on the plane of a leg's mounting: `place` takes it from there into the world. */
export interface SkinOpening {
  place: T.Matrix4;
  /** Middle (x, z), half width and half length in that plane, corner radius (m). */
  x: number;
  z: number;
  halfWidth: number;
  halfLength: number;
  corner: number;
  /** Height over the plane from which on a skin that looks up is the upper side of the craft: it stays whole. */
  upper?: number;
}
/** How far below and above the mounting plane a skin still belongs to the opening: a belly curves, a wing has an upper side. */
const BELOW = 0.45,
  ABOVE = 0.24,
  /** The same for skin that faces the leg: a round belly rises further. */
  FACING = 0.55;
const VERTEX = '\nvarying vec3 vOpeningPos;\nvarying vec3 vOpeningNrm;\n',
  VERTEX_MAIN = '\nvOpeningPos = position;\nvOpeningNrm = normal;\n',
  /** Rounded rectangle; the band of heights keeps the upper skin of a wing or a body whole, however thin it is, the slope a duct's side walls. */
  test = (room: number) => `
for (int i = 0; i < ${room}; i++) {
  if (i >= openingCount) break;
  vec3 q = (openingPlace[i] * vec4(vOpeningPos, 1.0)).xyz;
  if (q.y < -${BELOW} || q.y > ${FACING}) continue;
  float up = (openingPlace[i] * vec4(normalize(vOpeningNrm), 0.0)).y;
  if (abs(up) < 0.2 || (up > 0.0 && q.y > openingSize[i].w)) continue;
  vec2 d = abs(q.xz) - openingSize[i].xy + openingSize[i].z;
  if (length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) < openingSize[i].z) discard;
}
`;
/** A copy of `base` that is not drawn inside the openings, given in the mesh's own space. */
function pierced(base: T.Material, places: T.Matrix4[], sizes: T.Vector4[]): T.Material {
  const material = base.clone(),
    // How many there are stands in a uniform: up to four are one program, and hardly a mesh has more.
    count = places.length,
    room = 4 * Math.max(1, Math.ceil(count / 4)),
    // (An array of uniforms is written whole.)
    allPlaces = Array.from({length: room}, (_, i) => places[i] ?? new T.Matrix4()),
    allSizes = Array.from({length: room}, (_, i) => sizes[i] ?? new T.Vector4()),
    compile = material.onBeforeCompile.bind(material),
    key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    compile(shader, renderer);
    shader.uniforms.openingPlace = {value: allPlaces};
    shader.uniforms.openingCount = {value: count};
    shader.uniforms.openingSize = {value: allSizes};
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>' + VERTEX)
      .replace('#include <begin_vertex>', '#include <begin_vertex>' + VERTEX_MAIN);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vOpeningPos;\nvarying vec3 vOpeningNrm;\nuniform int openingCount;\nuniform mat4 openingPlace[${room}];\nuniform vec4 openingSize[${room}];\n`
      )
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>' + test(room));
  };
  material.customProgramCacheKey = () => key() + '-open' + room;
  return material;
}
/** Cuts the openings into every mesh under `skin` that reaches into one; cut once, a mesh stays as it is. */
export function cutSkin(skin: T.Object3D, openings: readonly SkinOpening[]) {
  skin.updateWorldMatrix(true, true);
  const box = new T.Box3(),
    hole = new T.Box3();
  skin.traverse(mesh => {
    if (!(mesh instanceof T.Mesh) || mesh.userData.pierced) return;
    const places: T.Matrix4[] = [],
      sizes: T.Vector4[] = [],
      geometry: T.BufferGeometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) return;
    for (const o of openings) {
      const own = new T.Matrix4()
        .makeTranslation(-o.x, 0, -o.z)
        .multiply(o.place.clone().invert())
        .multiply(mesh.matrixWorld);
      box.copy(geometry.boundingBox).applyMatrix4(own);
      hole.min.set(-o.halfWidth, -BELOW, -o.halfLength);
      hole.max.set(o.halfWidth, FACING, o.halfLength);
      if (!box.intersectsBox(hole)) continue;
      places.push(own);
      sizes.push(new T.Vector4(o.halfWidth, o.halfLength, o.corner, Math.min(ABOVE, o.upper ?? ABOVE)));
    }
    if (!places.length) return;
    const material: T.Material | T.Material[] = mesh.material;
    mesh.material = Array.isArray(material)
      ? material.map(m => pierced(m, places, sizes))
      : pierced(material, places, sizes);
    mesh.userData.pierced = true;
  });
}
/** Frees the materials cutSkin() made for a mesh. */
export function disposePierced(mesh: T.Mesh) {
  if (!mesh.userData.pierced) return;
  const material: T.Material | T.Material[] = mesh.material;
  // (Lane B: a little later. The craft is built anew at every change, and a program without a user is thrown away and
  // compiled again, a long frame each time.)
  setTimeout(() => {
    for (const m of Array.isArray(material) ? material : [material]) m.dispose();
  }, 3000);
}
