// Where the camera of a survey (sounding.ts) stands and looks for each of its eight pictures: round the horizon from the
// probe's place, down at the foot of the craft, up at the sky, at its shadow or its light, at the highest land about.
// Pure: positions and directions, no drawing.
import * as T from 'three';
import {spec, type Part} from './catalog.js';
import type {Satellite} from './bodies.js';
import {bodyState} from './celestial.js';
import {groundHeight} from './terrain.js';
export interface Shot {
  /** What it shows, as the caption says it. */
  name: string;
  eye: T.Vector3;
  way: T.Vector3;
  up: T.Vector3;
  /** Height of the picture (degrees). */
  field: number;
}
interface Stand {
  parts: readonly Pick<Part, 'id' | 'type' | 'shape' | 'p'>[];
  pos: T.Vector3;
  q: T.Quaternion;
}
const DEG = Math.PI / 180,
  /** Land that rises less than this over the horizon (radians) is no hill worth a picture. */
  HILL = 0.6 * DEG,
  /** Distances (m) at which land is looked for. */
  FAR = [300, 700, 1500, 3000, 6000, 12000, 24000] as const;
/** The way round (radians from `front` toward `right`) in which the land stands highest, and how high; null: level. */
function highestLand(
  eye: T.Vector3,
  up: T.Vector3,
  front: T.Vector3,
  right: T.Vector3,
  time: number,
  body: Satellite
): {way: T.Vector3; rise: number} | null {
  const {position: middle} = bodyState(body, time),
    high = eye.distanceTo(middle) - body.radius;
  let best = HILL,
    found: T.Vector3 | null = null;
  for (let k = 0; k < 36; k++) {
    const way = front
      .clone()
      .multiplyScalar(Math.cos(k * 10 * DEG))
      .addScaledVector(right, Math.sin(k * 10 * DEG));
    for (const far of FAR) {
      const land = groundHeight(eye.clone().addScaledVector(way, far), time, body),
        rise = Math.atan2(land - high - far ** 2 / (2 * body.radius), far);
      if (rise > best) {
        best = rise;
        found = way;
      }
    }
  }
  return found && {way: found, rise: best};
}
/** The eight pictures of a probe that stands on a body, in the order in which they are taken. */
export function surveyShots(
  craft: Stand,
  probeId: string,
  body: Satellite,
  time: number,
  sun: T.Vector3
): Shot[] {
  const probe = craft.parts.find(p => p.id === probeId);
  if (!probe) return [];
  const {position: middle} = bodyState(body, time),
    centre = new T.Vector3(...probe.p).applyQuaternion(craft.q).add(craft.pos),
    up = centre.clone().sub(middle).normalize(),
    level = (v: T.Vector3) => v.addScaledVector(up, -v.dot(up)),
    front = level(new T.Vector3(0, 0, 1).applyQuaternion(craft.q));
  // (A craft that lies on that side looks along its other axis.)
  if (front.lengthSq() < 0.05) level(front.set(1, 0, 0).applyQuaternion(craft.q));
  front.normalize();
  const right = front.clone().cross(up),
    solids = craft.parts.map(p => {
      const [x, y, z] = spec(p).size,
        at = new T.Vector3(...p.p).applyQuaternion(craft.q).add(craft.pos).sub(centre);
      return {at, wide: Math.max(x, z) / 2, tall: Math.max(x, y, z) / 2};
    }),
    top = Math.max(...solids.map(s => s.at.dot(up) + s.tall)),
    /** So far out that way the camera looks past the skin. */
    clear = (way: T.Vector3) =>
      0.12 +
      Math.min(
        5,
        Math.max(
          0.4,
          ...solids.filter(s => Math.abs(s.at.dot(up)) < 0.8 + s.tall).map(s => s.at.dot(way) + s.wide)
        )
      ),
    /** The camera there, at least `least` metres over the ground. */
    stand = (way: T.Vector3, out: number, least = 0.5, over = 0) => {
      const at = centre.clone().addScaledVector(way, out).addScaledVector(up, over),
        height = at.distanceTo(middle) - body.radius - groundHeight(at, time, body);
      return at.addScaledVector(up, Math.max(0, least - height));
    },
    pitched = (way: T.Vector3, pitch: number) =>
      way
        .clone()
        .multiplyScalar(Math.cos(pitch * DEG))
        .addScaledVector(up, Math.sin(pitch * DEG)),
    look = (name: string, way: T.Vector3, pitch: number, field: number): Shot => ({
      name,
      eye: stand(way, clear(way)),
      way: pitched(way, pitch),
      up,
      field
    }),
    left = right.clone().negate(),
    back = front.clone().negate();
  const foot = (): Shot => {
    const eye = stand(front, clear(front) + 0.7, 1.5),
      ground =
        eye.distanceTo(middle) -
        body.radius -
        groundHeight(centre.clone().addScaledVector(front, 0.3), time, body),
      below = centre
        .clone()
        .addScaledVector(front, clear(front) * 0.6)
        .sub(eye);
    level(below).addScaledVector(up, -ground);
    return {name: '足もとの地面', eye, way: below.normalize(), up, field: 60};
  };
  const lamp = !!spec(probe).vault,
    high = sun.dot(up),
    away = level(sun.clone().negate());
  const shadow = (): Shot => {
    // Under a cloud nothing throws a shadow; there the probe's own light is what there is to see.
    if (body.surface.look !== 'cloud' && high > 0.05 && away.lengthSq() > 1e-3) {
      away.normalize();
      // From beside it, on the craft's foot and the shadow that lies out from there.
      const side = away.clone().cross(up),
        eye = stand(side, clear(side) + 0.9, 1.7),
        foot = centre.distanceTo(middle) - body.radius - groundHeight(centre, time, body),
        long = Math.min(8, (foot + top) / Math.tan(Math.asin(Math.min(0.999, high)))),
        aim = centre
          .clone()
          .addScaledVector(up, -foot)
          .addScaledVector(away, long / 2);
      return {name: '機体の影', eye, way: aim.sub(eye).normalize(), up, field: 64};
    }
    if (!lamp) return look('左前のながめ', front.clone().add(left).normalize(), -4, 62);
    const eye = stand(right, clear(right) + 0.8);
    return {
      name: 'ライトの明かり',
      eye,
      way: pitched(front.clone().addScaledVector(right, -0.12).normalize(), -7),
      up,
      field: 50
    };
  };
  const hill = highestLand(centre, up, front, right, time, body),
    skyward = high > 0.02 ? level(sun.clone()).normalize() : front.clone();
  return [
    // (Not along its own beam: that is a wall of lit haze.)
    lamp
      ? look('左前のながめ', front.clone().multiplyScalar(1.4).add(left).normalize(), -6, 62)
      : look('前のながめ', front, -6, 62),
    foot(),
    look('右のながめ', right, -4, 62),
    look('空のながめ', skyward, 34, 70),
    shadow(),
    look('うしろのながめ', back, -4, 62),
    look('左のながめ', left, -4, 62),
    hill
      ? look('いちばん高い土地', hill.way, (hill.rise / DEG) * 0.5, 30)
      : look('遠くの地平線', front.clone().add(right).normalize(), 0, 24)
  ];
}
