// The end of an air duct: a body with an intake (shape.ts) shows the first stage of a compressor where its duct ends
// in the dark, with a wall that leads from the duct's section to the round casing. Only drawn (intake-face.glb).
import * as T from 'three';
import type {Part} from './catalog.js';
import {edgeOf} from './engine-bays.js';
import type {BodyShape, Section} from './shape.js';
import {bodySkin} from './shape-skin.js';

/** Where the face stands in the body's own axes, how wide it is, and the duct's section there. */
export function facePlace(shape: BodyShape): {middle: T.Vector3; radius: number; section: Section} {
  const skin = bodySkin(shape),
    {w, h} = shape.front,
    across = Math.min(w, h),
    // The duct of skin-body.ts ends 1.7 widths behind the lip; the face stands a little before that.
    y = shape.length / 2 - Math.min(1.35 * across, 0.7 * shape.length),
    s = skin.at(y),
    // The wall of the duct: lip and taper.
    wall = 2 * (2 * Math.min(0.045 * across, 0.08) + 0.055 * across),
    section = {w: s.w - wall, h: s.h - wall, n: s.n};
  return {
    middle: new T.Vector3(s.x, y, s.z),
    radius: 0.485 * Math.min(section.w, section.h),
    section
  };
}
export function layIntakeFace(face: T.Object3D, shape: BodyShape): T.Object3D {
  const {middle, radius, section} = facePlace(shape),
    v = new T.Vector3();
  face.position.copy(middle);
  face.scale.setScalar(radius);
  face.getObjectByName('Wall')?.traverse(mesh => {
    if (!(mesh instanceof T.Mesh)) return;
    const source: T.BufferGeometry = mesh.geometry,
      geometry = source.clone(),
      position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      const r = Math.hypot(v.x, v.z),
        x = v.x / r,
        z = v.z / r,
        // 1 at the casing, 2 at the rim: led over to the section.
        to = 1.03 + ((r - 1.03) / 0.97) * (edgeOf(section, x, z) / radius + 0.01 - 1.03);
      position.setXYZ(i, x * to, v.y, z * to);
    }
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    mesh.geometry = geometry;
    mesh.userData.ownGeometry = true;
  });
  return face;
}
/** Every open intake of a craft gets its compressor; `objectOf` gives a part's object. */
export function fitIntakeFaces(
  parts: readonly Part[],
  objectOf: (id: string) => T.Object3D | undefined,
  model: () => T.Object3D
) {
  for (const p of parts)
    if (p.shape?.kind === 'body' && p.shape.intake) objectOf(p.id)?.add(layIntakeFace(model(), p.shape));
}
