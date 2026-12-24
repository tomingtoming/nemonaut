import {Quaternion, Vector3} from 'three';
import {partRotation, type AeroPart} from './aero.js';
import {partPointToVessel} from './part-frame.js';
import {displacedVolume} from './buoyancy.js';
import {spec} from './catalog.js';
import {sharedPhysics} from './physics.js';

interface WaterFrame {
  pos: Vector3;
  q: Quaternion;
  com: Vector3;
  relativeVelocity: Vector3;
  relativeOmega: Vector3;
  waterAt(point: Vector3): boolean;
  altitude(point: Vector3): number;
  localUp(point: Vector3): Vector3;
  gravity(point: Vector3): Vector3;
  inverseEffectiveMass(point: Vector3, direction: Vector3): number;
}

const stride = 15,
  /** Where the water is felt along a part, in shares of its width and its length. */
  SLENDER = [
    [0, -0.32],
    [0, 0.32]
  ] as const,
  /** A ship's hull feels it on both sides as well: as far out as makes its breadth right it when it heels. */
  BROAD = [-0.289, 0.289].flatMap(across => SLENDER.map(([, side]) => [across, side] as const));

/** Where a part's water acts, in the craft's axes: the middle of its volume. */
function waterCenter(part: AeroPart): Vector3 {
  const d = spec(part);
  // Water acts on the hull's volume, about the part's own origin: a mass centre set below it (fixed
  // ballast) then gives a righting moment, as in a real hull.
  // A shaped body tapers: its volume lies where its figures say, off the middle of its box.
  return partPointToVessel(
    part,
    d.shape?.kind === 'body' ? (d.volumeCenter ?? d.massCenter ?? [0, 0, 0]) : [0, 0, 0]
  );
}
/** The points of a part, in the craft's axes, at which it feels the water: each has an equal share of its volume. */
export function waterPoints(part: AeroPart): Vector3[] {
  const d = spec(part),
    rotation = partRotation(part),
    center = waterCenter(part),
    places = d.shape?.kind === 'body' && d.shape.use === 'hull' ? BROAD : SLENDER;
  return places.map(([across, along]) =>
    new Vector3(across * d.size[0], along * d.size[1], 0).applyQuaternion(rotation).add(center)
  );
}
function waterPart(part: AeroPart) {
  const d = spec(part);
  const rotation = partRotation(part);
  return {
    definition: d,
    rotation,
    center: waterCenter(part),
    volume: displacedVolume(part),
    orientation: new Quaternion(),
    worldCenter: new Vector3(),
    samples: waterPoints(part).map(localPoint => ({
      localPoint,
      point: new Vector3(),
      wet: false,
      buoyancy: new Vector3(),
      resistance: new Vector3(),
      planing: new Vector3()
    }))
  };
}

/** Owned by one flight until its collider geometry is rebuilt. Returned vectors are valid for the current step. */
export class WaterGeometry {
  private readonly parts;
  private readonly inputs;
  private readonly planingSamples;
  private readonly count;
  constructor(parts: readonly AeroPart[]) {
    this.parts = parts.map(waterPart);
    this.count = this.parts.reduce((n, p) => n + p.samples.length, 0);
    this.inputs = new Float64Array(this.count * stride);
    this.planingSamples = this.parts.reduce(
      (n, p) => n + (p.definition.planingArea ? p.samples.length : 0),
      0
    );
    let j = -stride;
    for (const p of this.parts) {
      // The engine takes half a part's water at each sample.
      const share = 2 / p.samples.length;
      for (const _ of p.samples) {
        j += stride;
        this.inputs[j + 2] = p.volume * share;
        this.inputs.set(p.definition.waterResistance ?? [1, 1, 1], j + 10);
        this.inputs[j + 13] = (p.definition.planingArea ?? 0) * share;
      }
    }
  }

  update(frame: WaterFrame, dt: number) {
    const inputs = this.inputs;
    const inverse = new Quaternion(),
      normal = new Vector3(),
      lever = new Vector3(),
      velocity = new Vector3();
    let anyWet = false,
      offset = 0;
    for (const p of this.parts) {
      const q = p.orientation.copy(frame.q).multiply(p.rotation);
      p.worldCenter.copy(p.center).applyQuaternion(frame.q).add(frame.pos);
      inverse.copy(q).invert();
      normal.set(0, 0, -1).applyQuaternion(q);
      for (const sample of p.samples) {
        const j = offset;
        offset += stride;
        const point = sample.point.copy(sample.localPoint).applyQuaternion(frame.q).add(frame.pos);
        sample.wet = false;
        // A dry row must replace any wet input left over from the previous step.
        inputs[j] = 1;
        inputs[j + 1] = 0;
        if (!frame.waterAt(point)) continue;
        const up = frame.localUp(point).applyQuaternion(inverse),
          size = p.definition.size;
        const extent = Math.hypot(up.x * size[0], up.y * size[1], up.z * size[2]) / 2;
        const height = frame.altitude(point);
        if (height >= Math.max(0.12, extent * 1.2) / 2) continue;
        anyWet = true;
        sample.wet = true;
        inputs[j] = height;
        inputs[j + 1] = extent;
        inputs[j + 3] = frame.gravity(point).length();
        lever.copy(point).sub(frame.com);
        velocity
          .crossVectors(frame.relativeOmega, lever)
          .add(frame.relativeVelocity)
          .applyQuaternion(inverse)
          .toArray(inputs, j + 4);
        const growth = p.definition.waterDrag;
        if (growth)
          inputs[j + 11] = (p.definition.waterResistance?.[1] ?? 1) + growth * Math.abs(inputs[j + 5]);
        up.toArray(inputs, j + 7);
        inputs[j + 14] = p.definition.planingArea ? frame.inverseEffectiveMass(point, normal) : 0;
      }
    }
    if (!anyWet) return this.parts;
    const wasm = sharedPhysics();
    if (!wasm) throw Error('水力エンジンが未初期化です');
    const ptr = wasm.water_prepare(this.count);
    const rows = new Float64Array(wasm.memory.buffer, ptr, inputs.length);
    rows.set(inputs);
    wasm.water_step(dt, this.planingSamples);
    offset = 0;
    for (const p of this.parts) {
      for (const sample of p.samples) {
        const j = offset;
        offset += stride;
        if (!sample.wet) continue;
        sample.buoyancy.fromArray(rows, j + 1).applyQuaternion(p.orientation);
        sample.resistance.fromArray(rows, j + 4).applyQuaternion(p.orientation);
        sample.planing.set(0, 0, -rows[j + 7]).applyQuaternion(p.orientation);
      }
    }
    return this.parts;
  }
}
