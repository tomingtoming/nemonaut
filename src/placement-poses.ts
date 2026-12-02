import {PARTS, nodes, nodeAxis, type PartType} from './catalog.js';
import * as T from 'three';
import {
  bodyHitPose,
  bodyTarget,
  definitionMount,
  definitionMountsBySurface,
  definitionSkinRadius,
  mountPose,
  type PlacementPose,
  type SurfaceMount,
  type SurfaceTarget
} from './surface-mount.js';

export type {PlacementPose, SurfaceMount, SurfaceTarget};
/** The part a surface placement lands on: its type and pose in the frame the hit is given in. */
export interface SurfaceParent {
  type: string;
  position: T.Vector3;
  rotation: T.Quaternion;
}
const body = (parent: SurfaceParent) => ({
  definition: PARTS[parent.type],
  position: parent.position,
  rotation: parent.rotation
});
// By part type; the maths and its documentation are in surface-mount.ts.
export const surfaceMountOf = (type: string): SurfaceMount => definitionMount(PARTS[type]);
export const mountsBySurface = (type: string): boolean => definitionMountsBySurface(PARTS[type]);
export const skinRadius = (type: string, y: number): number | null => definitionSkinRadius(PARTS[type], y);
export const surfaceTarget = (parent: SurfaceParent, point: T.Vector3, normal: T.Vector3): SurfaceTarget =>
  bodyTarget(body(parent), point, normal);
export const surfacePlacementPose = (
  type: string,
  point: T.Vector3,
  normal: T.Vector3,
  parent?: Pick<SurfaceParent, 'rotation'>
): PlacementPose => mountPose(PARTS[type], point, normal, parent);
export const surfaceHitPose = (
  type: string,
  parent: SurfaceParent,
  point: T.Vector3,
  normal: T.Vector3,
  vertical?: T.Vector3
): PlacementPose => bodyHitPose(PARTS[type], body(parent), point, normal, vertical);
export function symmetryPlacementPoses(
  position: T.Vector3,
  rotation: T.Quaternion,
  mode: string,
  bay: string,
  type: string
): PlacementPose[] {
  const count = mode === 'mirror' ? 2 : Number(mode);
  if (![1, 2, 3, 4, 6, 8].includes(count)) throw Error('対称数が不正です');
  return Array.from({length: count}, (_, i) => {
    const pos = position.clone(),
      q = rotation.clone();
    if (mode === 'mirror' && i) {
      pos.x = -pos.x;
      const reflect = new T.Matrix4().makeScale(-1, 1, 1);
      q.setFromRotationMatrix(
        new T.Matrix4().makeRotationFromQuaternion(q).premultiply(reflect).multiply(reflect)
      );
      const mirror = PARTS[type]?.mirrorRotation;
      if (mirror) q.multiply(new T.Quaternion().setFromEuler(new T.Euler(...mirror)));
    } else if (i) {
      const axis = bay === 'vab' ? new T.Vector3(0, 1, 0) : new T.Vector3(0, 0, 1),
        turn = new T.Quaternion().setFromAxisAngle(axis, (i * 2 * Math.PI) / count);
      pos.applyQuaternion(turn);
      q.premultiply(turn);
    }
    return {pos, q};
  });
}

/**
 * Orient a declared attachment node; otherwise inherit the parent's orientation. A part whose placement
 * node is its surface mount (wings, fins) turns exactly as surface placement turns it, so both modes lay
 * the chord along the parent's axis.
 */
export function nodePlacementRotation(type: PartType, normal: T.Vector3, parent: T.Quaternion): T.Quaternion {
  const d = PARTS[type],
    index = d.placementNode;
  if (index === undefined) return parent.clone();
  const node = nodes(type)[index];
  if (!node) throw Error('優先接続点がありません');
  const axis = new T.Vector3(...nodeAxis(node)).normalize();
  if (
    d.surfaceUp &&
    d.surfaceMount &&
    axis.distanceTo(new T.Vector3(...d.surfaceMount.slice(3)).normalize()) < 1e-9
  )
    return mountPose(d, new T.Vector3(), normal, {rotation: parent}).q;
  return new T.Quaternion().setFromUnitVectors(axis, normal.clone().normalize().negate());
}
