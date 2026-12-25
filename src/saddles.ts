// Bed plates that follow the skin they stand on. A part's model carries its plate flat on the mounting plane, as the
// node `Saddle`; here every vertex of it is moved along the mount's direction until the plate lies on the skin.
import * as T from 'three';
import {spec} from './catalog.js';
import {SkinField} from './skin-field.js';
import type {Shaped} from './shape.js';

interface SaddlePart extends Shaped {
  id: string;
  parent?: string | null;
}
const v = new T.Vector3(),
  n = new T.Vector3(),
  lies = new T.Vector3(),
  turn = new T.Quaternion(),
  UP = new T.Vector3(0, 1, 0),
  /** Skin farther off than this from the mounting plane is another part of the body (m). */
  REACH = 0.8,
  /** …and a plate does not climb over more than this from its middle. */
  STEP = 0.16;

/** Bends one mesh of a plate. In the field's frame the skin is looked at along +Y, the plate lies on Y = 0. */
function bend(mesh: T.Mesh, toField: T.Matrix4, skins: SkinField) {
  const source: T.BufferGeometry = mesh.geometry,
    geometry = source.clone(),
    position = geometry.getAttribute('position'),
    normal = geometry.getAttribute('normal'),
    into = toField.clone().multiply(mesh.matrixWorld),
    outOf = into.clone().invert(),
    down = UP.clone().negate();
  // Where the skin lies under most of the plate: what is far from that is not the skin it stands on but the inside of an
  // open end seen past the edge (lane E: a lander's plates hung in tatters under its skirt).
  const under: number[] = [];
  for (let i = 0; i < position.count; i += 7) {
    v.fromBufferAttribute(position, i).applyMatrix4(into);
    const y = skins.over(v.x, v.z, -REACH, n);
    if (y !== null) under.push(y);
  }
  under.sort((a, b) => a - b);
  const usual = under[under.length >> 1] ?? 0;
  let height = usual;
  lies.copy(down);
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(into);
    // Past the body's edge the plate goes on as it was at the last point.
    const y = skins.over(v.x, v.z, -REACH, n);
    if (y !== null && Math.abs(y - usual) < STEP) {
      height = y;
      if (n.lengthSq() > 0.5) lies.copy(n);
    }
    // Thickness stands on the skin, not on the plane.
    const above = -v.y;
    v.setY(height).addScaledVector(lies, above).applyMatrix4(outOf);
    position.setXYZ(i, v.x, v.y, v.z);
    v.fromBufferAttribute(normal, i).transformDirection(into);
    v.applyQuaternion(turn.setFromUnitVectors(down, lies)).transformDirection(outOf);
    normal.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  mesh.geometry = geometry;
  mesh.userData.fitted = true;
  mesh.userData.ownGeometry = true;
}
/** Lays the plates of a craft's parts on their parents; again for a part whose detailed level has just joined. */
export function fitSaddles(
  parts: readonly SaddlePart[],
  objectOf: (id: string) => T.Object3D | undefined,
  only?: string
) {
  for (const p of parts) {
    if (!p.parent || (only !== undefined && only !== p.id)) continue;
    const mount = spec(p).surfaceMount,
      o = objectOf(p.id),
      plate = mount && o?.getObjectByName('Saddle'),
      parent = plate && objectOf(p.parent),
      visual = plate?.parent;
    if (!mount || !plate || !parent || !visual) continue;
    visual.updateWorldMatrix(true, true);
    parent.updateWorldMatrix(true, true);
    const fresh: T.Mesh[] = [];
    plate.traverse(mesh => {
      if (mesh instanceof T.Mesh && !mesh.userData.fitted) fresh.push(mesh);
    });
    if (!fresh.length) continue;
    // The mount's direction points into the body: the field looks that way.
    const [x, y, z, a, b, c] = mount,
      toField = new T.Matrix4()
        .compose(
          v.set(x, y, z),
          turn.setFromUnitVectors(UP, n.set(a, b, c).normalize()),
          new T.Vector3(1, 1, 1)
        )
        .premultiply(visual.matrixWorld)
        .invert(),
      reach = Math.hypot(...spec(p).size),
      skins = new SkinField(
        [parent],
        toField,
        new T.Box3(new T.Vector3(-reach, -REACH, -reach), new T.Vector3(reach, REACH, reach)),
        // (Lane D: on the skin itself: what is fixed on it a few millimetres high moves when the craft is laid out anew.)
        mesh => mesh.name === 'details' || mesh.name === 'marks'
      );
    for (const mesh of fresh) bend(mesh, toField, skins);
  }
}
