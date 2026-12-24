import type * as T from 'three';
import {fireRadius, fireSeconds} from './burst-fx.js';
type FailureEvent = import('./failure-events.js').FailureEvent;
/** Age-dependent size and fade of one failure effect. */
export interface FailureEnvelope {
  age: number;
  radius: number;
  alive: boolean;
  flash: number;
  smoke: number;
}
/** Object3D node seen by traverse: either a mesh or a node without isMesh. */
type WreckNode = (T.Object3D & {isMesh?: false}) | T.Mesh;
type TintableMaterial = T.Material & {color?: T.Color; emissive?: T.Color};
export function failureEnvelope(
  event: Pick<FailureEvent, 'time' | 'effect' | 'fuel'>,
  now: number
): FailureEnvelope {
  const age = now - event.time,
    hot = event.effect === 'fuel-burst';
  const radius = hot ? fireRadius(event.fuel) : 0.25;
  return {
    age,
    radius,
    alive: age >= 0 && age < (hot ? 8 : 2),
    flash: hot ? Math.max(0, 1 - age / fireSeconds(event.fuel)) : 0,
    smoke: hot ? Math.max(0, 1 - age / 8) : 0
  };
}
export function markWreckVisual(
  object: T.Object3D,
  vessel: {failureDynamics?: unknown; failureEvents?: readonly FailureEvent[]}
): void {
  if (!vessel.failureDynamics || object.userData.wreckTinted) return;
  object.userData.wreckTinted = true;
  const event = vessel.failureEvents?.find(e => e.partId === object.userData.partId),
    burned = event?.effect === 'fuel-burst' || event?.cause === 'thermal';
  object.traverse((o: WreckNode) => {
    // Plumes keep their own materials: a clone would lose the uniforms all plumes share.
    if (!o.isMesh || o.userData.plume) return;
    o.userData.wreckMaterials = true;
    const tint = (m: TintableMaterial) => {
      const copy = m.clone();
      if (copy.color) copy.color.multiplyScalar(burned ? 0.18 : 0.55);
      if (copy.emissive) copy.emissive.set(0);
      return copy;
    };
    o.material = Array.isArray(o.material) ? o.material.map(tint) : tint(o.material);
  });
}
export function disposeWreckVisual(object: T.Object3D): void {
  object.traverse((o: T.Object3D & {material?: T.Material | T.Material[]}) => {
    if (!o.userData.wreckMaterials) return;
    const material = o.material;
    if (!material) throw Error('破損表示の材質が見つかりません');
    for (const m of Array.isArray(material) ? material : [material]) m.dispose();
    delete o.userData.wreckMaterials;
  });
}
