// Landing gear legs with models of their own (generate_hero_gear.py; catalog.ts `leg`): how the pieces of a leg move
// with each other. Everything follows from three numbers: how far the leg is down, how far the suspension
// has let the axle down, and the steering angle. Sliding part and wheels follow the axle, the torque link
// closes the gap, the folding brace and the jack follow the swinging leg, doors open ahead of it.
// The leg's opening and doors are laid on the skin of the parent, whatever its shape (fitGearLegs).
import * as T from 'three';
import {spec} from './catalog.js';
import {legFold} from './landing-gear.js';
import {foldedLeg, gearRoom, neighbours, type Around, type LegPart} from './gear-room.js';
import {finish} from './livery-layout.js';
import {SkinField} from './skin-field.js';
import {cutSkin, type SkinOpening} from './skin-openings.js';

/** Two members with a knee between a fixed end and a moving one. */
interface Linkage {
  a: T.Object3D;
  b: T.Object3D;
  /** Directions from either end to the knee as modelled, and the members' lengths. */
  restA: T.Vector3;
  restB: T.Vector3;
  la: number;
  lb: number;
}
interface Leg {
  visual: T.Object3D;
  swing: T.Group;
  axis: T.Vector3;
  angle: number;
  collar: T.Object3D | null;
  slide: T.Object3D;
  slideY: number;
  wheels: T.Object3D[];
  /** The wheels' share of the turn of `rolling`, and its angle when they were last turned. */
  rolls: number;
  rolled: number;
  link: Linkage | null;
  linkEnd: T.Vector3;
  brace: Linkage | null;
  braceEnd: T.Vector3;
  jack: {body: T.Object3D; rod: T.Object3D; end: T.Vector3; rest: T.Vector3} | null;
  /** `passing` doors stand open only while the leg swings through. */
  doors: {node: T.Object3D; sign: number; passing: boolean}[];
  /** Turned or raised this much further than the physics has it, for a skin that rises beside the mounting. */
  extra: number;
  /** How far it goes straight up instead of swinging. */
  lift: number;
  /** Brace and jack are left out where their knee comes over this height: a wing too thin for them. */
  roof: number;
  swingY: number;
  /** A leg that goes straight up: its strut and the rod of its slide with their heights in the swinging group, and the rod's own scale. */
  mast: {node: T.Object3D; low: number; top: number; rod: boolean}[];
  /** Lid over the slot of a leg that lies in a wing: there only when it is up; till then the leg's own door shows. */
  panel: T.Object3D | null;
  /** 1 down, 0 up: as drawn now. */
  down: number;
}
const legs = new WeakMap<T.Object3D, Leg>(),
  UP = new T.Vector3(0, 1, 0),
  end = new T.Vector3(),
  knee = new T.Vector3(),
  dir = new T.Vector3(),
  hint = new T.Vector3();

function linkage(visual: T.Object3D, name: string): Linkage | null {
  const a = visual.getObjectByName(name + 'A'),
    b = visual.getObjectByName(name + 'B'),
    middle = visual.getObjectByName(name + 'Knee');
  if (!a || !b || !middle) return null;
  const restA = middle.position.clone().sub(a.position),
    restB = middle.position.clone().sub(b.position),
    la = restA.length(),
    lb = restB.length();
  return {a, b, restA: restA.normalize(), restB: restB.normalize(), la, lb};
}
/**
 * Prepares a leg's cloned model: the swinging pieces go into a group that turns about the trunnion, the wheels
 * onto the sliding part. `steering` and `rolling` are what the flight's loop turns and lets down
 * (part-visuals.ts); poseGearLeg reads them. The port side's leg is the starboard one mirrored.
 */
export function makeGearLeg(
  o: T.Object3D,
  visual: T.Object3D,
  part: LegPart,
  steering: T.Object3D,
  rolling: T.Object3D
) {
  const fold = legFold({type: part.type, shape: part.shape, p: [part.p[0], part.p[1], part.p[2]]}, true),
    body = visual.getObjectByName('GearLeg'),
    slide = visual.getObjectByName('GearSlide');
  const {size, leg: own} = spec(part);
  if (!fold || !body || !slide) throw Error('脚のモデルが壊れています: ' + part.type);
  visual.scale.x = fold.side;
  const swing = new T.Group(),
    link = linkage(visual, 'GearLink'),
    collar = visual.getObjectByName('GearCollar') ?? null,
    wheels: T.Object3D[] = [];
  for (let i = 0; ; i++) {
    const wheel = visual.getObjectByName('GearWheel' + i);
    if (!wheel) break;
    wheels.push(wheel);
  }
  swing.position.copy(body.position);
  visual.add(swing);
  const hang = (node: T.Object3D, on: T.Object3D) => {
    node.position.sub(on.position);
    on.add(node);
  };
  for (const wheel of wheels) hang(wheel, slide);
  for (const node of [body, collar, slide, link?.a, link?.b]) if (node) hang(node, swing);
  const jackBody = visual.getObjectByName('GearRamBody'),
    jackRod = visual.getObjectByName('GearRamRod'),
    brace = linkage(visual, 'GearBrace'),
    leg: Leg = {
      visual,
      swing,
      // In the mirrored model's own axes the leg folds as the starboard one does.
      axis: new T.Vector3(fold.axis.x, 0, Math.abs(fold.axis.z)),
      angle: fold.angle,
      extra: 0,
      lift: fold.lift,
      roof: Infinity,
      swingY: swing.position.y,
      mast: fold.lift ? mastOf(body, slide) : [],
      collar,
      slide,
      slideY: slide.position.y,
      wheels,
      rolls: size[1] / 2 / (own?.tyre ?? size[1] / 2),
      rolled: 0,
      link,
      linkEnd: link ? link.b.position.clone() : new T.Vector3(),
      brace,
      braceEnd: brace ? brace.b.position.clone().sub(swing.position) : new T.Vector3(),
      jack:
        jackBody && jackRod
          ? {
              body: jackBody,
              rod: jackRod,
              end: jackRod.position.clone().sub(swing.position),
              rest: jackRod.position.clone().sub(jackBody.position).normalize()
            }
          : null,
      doors: [],
      panel: visual.getObjectByName('GearPanel') ?? null,
      down: 1
    };
  for (const [name, sign] of [
    ['GearDoorL', -1],
    ['GearDoorR', 1],
    ['GearDoorFrontL', -1],
    ['GearDoorFrontR', 1],
    ['GearDoorAftL', -1],
    ['GearDoorAftR', 1],
    ['GearDoorWell', -1]
  ] as const) {
    const node = visual.getObjectByName(name);
    if (node) leg.doors.push({node, sign, passing: /Front|Aft|Well/.test(name)});
  }
  legs.set(o, leg);
  o.userData.steeringVisual = steering;
  o.userData.rollingVisual = rolling;
  poseGearLeg(o);
}
/** Height range of an object's meshes over its own origin. */
function rangeOf(node: T.Object3D): [number, number] {
  node.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(node, true),
    y = node.getWorldPosition(new T.Vector3()).y;
  return [box.min.y - y, box.max.y - y];
}
/**
 * The strut of a leg that goes straight up, which would come out of the top of all but the largest body: it slides together.
 * The rod is parted from the rest of its slide, which carries the wheels.
 */
function mastOf(strut: T.Object3D, slide: T.Object3D): Leg['mast'] {
  const rod = new T.Group(),
    [low, top] = rangeOf(slide),
    from = low + 0.45 * (top - low);
  rod.name = 'GearRod';
  const inverse = slide.matrixWorld.clone().invert(),
    m = new T.Matrix4();
  for (const mesh of slide.getObjectsByProperty('isMesh', true)) {
    if (!(mesh instanceof T.Mesh)) continue;
    let node: T.Object3D | null = mesh;
    while (node && node !== slide && !/Wheel/.test(node.name)) node = node.parent;
    if (node !== slide) continue;
    const geometry: T.BufferGeometry = mesh.geometry,
      {index} = geometry,
      at = geometry.getAttribute('position'),
      above: number[] = [],
      rest: number[] = [];
    if (!index) continue;
    m.multiplyMatrices(inverse, mesh.matrixWorld);
    for (let i = 0; i < index.count; i += 3) {
      const three = [0, 1, 2].map(k => index.getX(i + k)),
        high = three.every(k => v.fromBufferAttribute(at, k).applyMatrix4(m).y > from);
      (high ? above : rest).push(...three);
    }
    if (!above.length) continue;
    const upper = mesh.clone(),
      part = (list: number[]) => {
        const own = geometry.clone();
        own.setIndex(list);
        return own;
      };
    upper.applyMatrix4(m.clone().multiply(mesh.matrix.clone().invert()));
    upper.geometry = part(above);
    mesh.geometry = part(rest);
    upper.userData = {...mesh.userData, ownGeometry: true};
    mesh.userData.ownGeometry = true;
    rod.add(upper);
  }
  slide.add(rod);
  const [a, b] = rangeOf(strut);
  return [
    {node: strut, low: a, top: b, rod: false},
    {node: rod, low: from, top, rod: true}
  ];
}
/** Other running gear that poses itself from the same steering and rolling groups (rover-wheel.ts). */
const others = new WeakMap<T.Object3D, () => void>();
export function registerRunningGear(o: T.Object3D, pose: () => void) {
  others.set(o, pose);
}
/** The model of a part's leg. */
export const legVisual = (o: T.Object3D): T.Object3D | null => legs.get(o)?.visual ?? null;
export const hasGearLeg = (o: T.Object3D): boolean => legs.has(o) || others.has(o);
/** How far a leg is down, 0 to 1; the pose follows with the next poseGearLeg. */
export function setGearLeg(o: T.Object3D, down: number) {
  const leg = legs.get(o);
  if (leg) leg.down = down;
}

/** Lays both members between their ends `from` and `to`; the knee points along `bend`. */
function lay(l: Linkage, from: T.Vector3, to: T.Vector3, bend: T.Vector3) {
  dir.copy(to).sub(from);
  const d = T.MathUtils.clamp(dir.length(), Math.abs(l.la - l.lb) + 1e-4, l.la + l.lb - 1e-4),
    along = (l.la * l.la - l.lb * l.lb + d * d) / (2 * d);
  dir.normalize();
  hint.copy(bend).addScaledVector(dir, -bend.dot(dir)).normalize();
  knee
    .copy(from)
    .addScaledVector(dir, along)
    .addScaledVector(hint, Math.sqrt(Math.max(0, l.la * l.la - along * along)));
  l.a.position.copy(from);
  l.b.position.copy(to);
  l.a.quaternion.setFromUnitVectors(l.restA, dir.copy(knee).sub(from).normalize());
  l.b.quaternion.setFromUnitVectors(l.restB, dir.copy(knee).sub(to).normalize());
}
const smooth = (v: number, a: number, b: number) => T.MathUtils.smoothstep(v, a, b);
/** Poses every piece of a leg as its steering and rolling groups and its fold stand. */
export function poseGearLeg(o: T.Object3D) {
  const leg = legs.get(o);
  if (!leg) return others.get(o)?.();
  const steering: unknown = o.userData.steeringVisual,
    rolling: unknown = o.userData.rollingVisual;
  if (!(steering instanceof T.Object3D) || !(rolling instanceof T.Object3D)) return;
  // The doors go first and last; the leg swings while they stand open.
  const swung = smooth(leg.down, 0.22, 0.82),
    open = smooth(leg.down, 0, 0.3),
    out = -steering.position.y * swung,
    steer = steering.rotation.y * swung * leg.visual.scale.x;
  leg.swing.quaternion.setFromAxisAngle(leg.axis, (leg.angle - (leg.lift ? 0 : leg.extra)) * (1 - swung));
  leg.swing.position.y = leg.swingY + (leg.lift && leg.lift + leg.extra) * (1 - swung);
  leg.slide.position.y = leg.slideY - out;
  leg.slide.rotation.y = steer;
  if (leg.collar) leg.collar.rotation.y = steer;
  // Straight up under a low roof the strut stays behind and the rod slides into it.
  for (const {node, low, top, rod} of leg.mast) {
    const base = leg.swing.position.y + (rod ? leg.slide.position.y : 0);
    if (rod) {
      const share = T.MathUtils.clamp((leg.roof - base - low) / (top - low), 0.05, 1);
      node.scale.y = share;
      node.position.y = low * (1 - share);
    } else {
      const rest = Number((node.userData.rest ??= node.position.y));
      node.position.y = rest - Math.max(0, base + rest + top + 0.08 - leg.roof);
    }
  }
  // The angle is that of a wheel as large as the box; a larger tyre turns by less for the same way.
  const turned = rolling.rotation.x - leg.rolled;
  leg.rolled = rolling.rotation.x;
  for (const wheel of leg.wheels)
    wheel.rotation.x += Math.atan2(Math.sin(turned), Math.cos(turned)) * leg.rolls;
  if (leg.link) {
    // Both ends turn with the steering about the strut's middle.
    const {link} = leg,
      from = link.a.userData.rest instanceof T.Vector3 ? link.a.userData.rest : link.a.position.clone(),
      strut = leg.slide.position;
    link.a.userData.rest = from;
    const turn = (v: T.Vector3) =>
      v
        .sub(hint.set(strut.x, 0, strut.z))
        .applyAxisAngle(UP, steer)
        .add(hint);
    const a = turn(from.clone()),
      b = turn(leg.linkEnd.clone().setY(leg.linkEnd.y - out)),
      bend = new T.Vector3(0, 0, Math.sign(leg.linkEnd.z || 1)).applyAxisAngle(UP, steer);
    lay(link, a, b, bend);
  }
  let clear = true;
  if (leg.brace) {
    end.copy(leg.braceEnd).applyQuaternion(leg.swing.quaternion).add(leg.swing.position);
    lay(leg.brace, leg.brace.a.position.clone(), end.clone(), UP);
    clear = knee.y < leg.roof - 0.05;
  }
  if (leg.jack) {
    const {body, rod, end: at, rest} = leg.jack;
    rod.position.copy(at).applyQuaternion(leg.swing.quaternion).add(leg.swing.position);
    body.quaternion.setFromUnitVectors(rest, dir.copy(rod.position).sub(body.position).normalize());
    rod.quaternion.copy(body.quaternion);
  }
  const pass = open * (1 - smooth(leg.down, 0.82, 1));
  for (const {node, sign, passing} of leg.doors) {
    const share = passing ? pass : open,
      raised = 0.014 * share;
    node.rotation.z = sign * share * 1.62;
    // Open, its edge goes up behind the skin's: no light between the two.
    node.position.y += raised - Number(node.userData.raised ?? 0);
    node.userData.raised = raised;
  }
  // Up, nothing of it is drawn: it lies behind shut doors, or in a wing whose slot a lid closes. The gap round
  // the doors stays: the skin is cut there (skin-openings.ts).
  const up = leg.down <= 0.001;
  if (leg.panel) leg.panel.visible = up;
  leg.swing.visible = !up;
  for (const piece of [leg.brace?.a, leg.brace?.b, leg.jack?.body, leg.jack?.rod])
    if (piece) piece.visible = !up && clear;
}

const v = new T.Vector3(),
  heights = new Map<string, Float32Array>(),
  HEIGHTS = 96;
/** The skins round a leg, sorted for looking up at them; made when something is to be laid on them. */
type Field = () => SkinField;
/**
 * The skin over the mounting plane at points (x, z) of the leg's model: its height and its slope along x and z,
 * three numbers a point.
 */
function skinHeights(reach: number, field: Field, points: Float32Array, key: string) {
  const known = heights.get(key);
  if (known) return known;
  const count = points.length / 2,
    result = new Float32Array(3 * count),
    skins = field(),
    last = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const y = skins.over(points[2 * i], points[2 * i + 1], reach - 2.5, v);
    // Beside the skins (a leg at the edge of a wing) the last point that had one goes on.
    if (y !== null) {
      const steep = Math.abs(v.y) > 0.2;
      last[0] = y - reach;
      last[1] = steep ? -v.x / v.y : 0;
      last[2] = steep ? -v.z / v.y : 0;
    }
    result.set(last, 3 * i);
  }
  heights.set(key, result);
  if (heights.size > HEIGHTS) heights.delete(heights.keys().next().value ?? '');
  return result;
}
/**
 * Folds a leg only so far that nothing of it comes out of the upper skin: as measured on the model itself, where the skin
 * over it is low (`ceiling`: the height of the roof over a place).
 */
function settle(
  o: T.Object3D,
  leg: Leg,
  away: number,
  ceiling: (x: number, z: number) => number,
  key: string
) {
  const {down} = leg,
    known = settled.get(key);
  if (known !== undefined) {
    leg.extra = known;
    return;
  }
  const inverse = new T.Matrix4(),
    own = new T.Matrix4(),
    q = new T.Vector3();
  for (let turn = 0; turn < 4; turn++) {
    let out = 0;
    // (On its way it stands a little higher than at the end.)
    for (const at of [0.0015, 0.3]) {
      leg.down = at;
      poseGearLeg(o);
      leg.visual.updateWorldMatrix(true, true);
      inverse.copy(leg.visual.matrixWorld).invert();
      leg.swing.traverse(m => {
        if (!(m instanceof T.Mesh)) return;
        const geometry: T.BufferGeometry = m.geometry,
          at = geometry.getAttribute('position');
        own.multiplyMatrices(inverse, m.matrixWorld);
        for (let i = 0; i < at.count; i += Math.max(1, Math.floor(at.count / 800))) {
          q.fromBufferAttribute(at, i).applyMatrix4(own);
          const above = q.y - ceiling(q.x, q.z),
            // (By the trunnion it hardly gets lower.)
            arm = leg.lift ? 1 : Math.hypot(q.x - leg.swing.position.x, q.z - leg.swing.position.z);
          if (above > 0.03 && arm > 0.25 * away) out = Math.max(out, (above + 0.01) / arm);
        }
      });
    }
    if (!out) break;
    leg.extra -= Math.min(0.3, out);
  }
  leg.down = down;
  settled.set(key, leg.extra);
  if (settled.size > HEIGHTS) settled.delete(settled.keys().next().value ?? '');
}
const settled = new Map<string, number>();
const STOWED = 0.055,
  /** No craft is higher (m) over a leg's mounting. */
  HIGH = 12;
/**
 * Folds the leg so far that its wheels lie `STOWED` m inside the skin all over, whatever way it curves there; and less far by
 * what would come out `over` the upper side.
 */
function stow(leg: Leg, p: LegPart, reach: number, field: Field, key: string, over: number) {
  const [width, height] = spec(p).size,
    radius = spec(p).leg?.tyre ?? height / 2,
    // The axle of a tyre larger than its box stands higher by so much.
    rise = radius - height / 2,
    half = width / 2,
    fold = legFold({type: p.type, shape: p.shape, p: [p.p[0], p.p[1], p.p[2]]}, true),
    points: number[] = [],
    bottoms: number[] = [];
  if (!fold) return 1;
  const flat = Math.abs(fold.axis.z) > 0.5,
    lying = Math.PI / 2 + (-fold.angle - Math.PI / 2),
    // The axle's middle when up, in the model's own frame (starboard: inboard is -X).
    long = fold.pivot.y - rise,
    away = long * Math.sin(lying),
    y = fold.lift ? fold.lift + rise : fold.pivot.y - long * Math.cos(lying),
    axles = leg.wheels.map(wheel => wheel.position.z);
  for (const axle of axles)
    for (let i = -4; i <= 4; i++)
      for (const side of [-1, 0, 1]) {
        const u = (i / 4) * radius * 0.98,
          round = Math.sqrt(radius * radius - u * u);
        if (flat) {
          points.push(-away + side * round, axle + u);
          bottoms.push(y - half);
        } else {
          points.push(side * half, (fold.lift ? 0 : away) + axle + u);
          bottoms.push(y - round);
        }
      }
  const skin = skinHeights(reach, field, Float32Array.from(points), key + 'stow');
  let missing = 0;
  for (const [i, bottom] of bottoms.entries())
    missing = Math.max(missing, reach + skin[3 * i] + STOWED - bottom);
  leg.extra = fold.lift ? missing - over : Math.min(0.3, missing / away) - Math.min(0.35, over / away);
  return away;
}
/** What holds the trunnion stands still in the bay: its upper corners end under the skin, however low that is there. */
function trimTrunnion(o: T.Object3D, leg: Leg, reach: number, ceiling: (x: number, z: number) => number) {
  const strut = leg.swing.getObjectByName('GearLeg'),
    {down} = leg;
  if (!strut || leg.lift) return;
  leg.down = 1;
  poseGearLeg(o);
  leg.visual.updateWorldMatrix(true, true);
  const inverse = leg.visual.matrixWorld.clone().invert();
  strut.traverse(mesh => {
    if (!(mesh instanceof T.Mesh) || mesh.userData.fitted) return;
    const toLeg = inverse.clone().multiply(mesh.matrixWorld),
      back = toLeg.clone().invert(),
      source: T.BufferGeometry = mesh.geometry,
      q = new T.Vector3();
    let own: T.BufferGeometry | null = null;
    for (let i = 0; i < source.getAttribute('position').count; i++) {
      q.fromBufferAttribute(source.getAttribute('position'), i).applyMatrix4(toLeg);
      const top = Math.max(reach, ceiling(q.x, q.z));
      if (q.y <= top) continue;
      own ??= source.clone();
      q.setY(top).applyMatrix4(back);
      own.getAttribute('position').setXYZ(i, q.x, q.y, q.z);
    }
    if (!own) return;
    mesh.geometry = own;
    mesh.userData.fitted = mesh.userData.ownGeometry = true;
  });
  leg.down = down;
}
/** The plates of a bay's roof are flat between their corners: they go down until none comes out between them. */
function lowerRoof(geometry: T.BufferGeometry, from: number, ceiling: (x: number, z: number) => number) {
  const at = geometry.getAttribute('position'),
    {index} = geometry,
    count = index ? index.count : at.count;
  for (let turn = 0; turn < 6; turn++) {
    let moved = false;
    for (let i = 0; i + 2 < count; i += 3) {
      const ids = [0, 1, 2].map(k => (index ? index.getX(i + k) : i + k)),
        p = ids.map(k => new T.Vector3().fromBufferAttribute(at, k));
      if (p.every(q => q.y < from)) continue;
      let out = 0,
        share: readonly number[] = [];
      for (let a = 0; a <= 4; a++)
        for (let b = 0; a + b <= 4; b++) {
          const mix = (k: 'x' | 'y' | 'z') => (a * p[0][k] + b * p[1][k] + (4 - a - b) * p[2][k]) / 4;
          const over = mix('y') - ceiling(mix('x'), mix('z'));
          if (over <= out) continue;
          out = over;
          share = [a / 4, b / 4, 1 - (a + b) / 4];
        }
      // (Its corners are 25 mm under the skin.)
      if (out < 0.015) continue;
      moved = true;
      // The corners beside that place, never below the frame round the opening.
      for (const [k, q] of p.entries())
        if (q.y > from && share[k] > 0.3) at.setY(ids[k], Math.max(from, q.y - out));
    }
    if (!moved) break;
  }
}
/** The openings of a leg by the marks its model carries: GearCut0A and B are two corners, GearCut1 a second one. */
function openingsOf(leg: Leg, within: Limits | null): SkinOpening[] {
  const found: SkinOpening[] = [];
  for (let i = 0; ; i++) {
    const a = leg.visual.getObjectByName(`GearCut${i}A`)?.position,
      b = leg.visual.getObjectByName(`GearCut${i}B`)?.position;
    if (!a || !b) return found;
    const x0 = Math.max(Math.min(a.x, b.x), within?.lo ?? -Infinity),
      x1 = Math.min(Math.max(a.x, b.x), within?.hi ?? Infinity);
    const z0 = Math.max(Math.min(a.z, b.z), within?.aft ?? -Infinity),
      z1 = Math.min(Math.max(a.z, b.z), within?.fore ?? Infinity);
    if (x1 <= x0 || z1 <= z0) continue;
    found.push({
      place: leg.visual.matrixWorld.clone().multiply(new T.Matrix4().makeTranslation(0, a.y, 0)),
      x: (x0 + x1) / 2,
      z: (z0 + z1) / 2,
      halfWidth: (x1 - x0) / 2,
      halfLength: (z1 - z0) / 2,
      corner: 0.045
    });
  }
}
/** How far (m) over the mounting plane a skin may rise and still be what the leg's bay is let into. */
interface Limits {
  lo: number;
  hi: number;
  aft: number;
  fore: number;
}
const WITHIN = 0.55,
  /** What the bay's frame needs beside its opening. */
  FRAME = 0.02;
/**
 * The bay stays inside what it is let into: under a narrow body its opening ends where the skin turns up into
 * the side wall. Null where it fits as modelled (as it does on every mounting it is meant for).
 */
function narrowed(leg: Leg, reach: number, field: Field, key: string): Limits | null {
  const known = limits.get(key);
  if (known !== undefined) return known;
  const skins = field(),
    bears = (x: number, z: number) => {
      const y = skins.over(x, z, reach - 2.5, v);
      return y !== null && y < reach + WITHIN && v.y < -0.2;
    };
  let lo = -Infinity,
    hi = Infinity,
    aft = -Infinity,
    fore = Infinity;
  for (let i = 0; ; i++) {
    const a = leg.visual.getObjectByName(`GearCut${i}A`)?.position,
      b = leg.visual.getObjectByName(`GearCut${i}B`)?.position;
    if (!a || !b) break;
    const x0 = Math.min(a.x, b.x),
      x1 = Math.max(a.x, b.x);
    // Nor does it reach out over the end of a nose or the edge of a wing.
    const [z0, z1] = [Math.min(a.z, b.z), Math.max(a.z, b.z)],
      borne = (z: number) =>
        [0.1, 0.5, 0.9].every(share => skins.over(x0 + share * (x1 - x0), z, reach - 2.5, v) !== null),
      start = T.MathUtils.clamp(0, z0 + 0.02, z1 - 0.02);
    if (borne(start))
      for (const [edge, way] of [
        [z0, -1],
        [z1, 1]
      ] as const) {
        if (borne(edge)) continue;
        let z = edge;
        while (way * (z - start) > 0.02 && !borne(z)) z -= 0.02 * way;
        if (way < 0) aft = Math.max(aft, z + FRAME);
        else fore = Math.min(fore, z - FRAME);
      }
    for (let k = 0; k <= 8; k++) {
      const z = a.z + ((b.z - a.z) * (0.3 + k)) / 8.6;
      // From the strut outwards; a stretch without any skin (between two bodies) is not looked into.
      const start = T.MathUtils.clamp(0, x0 + 0.02, x1 - 0.02);
      if (!bears(start, z)) continue;
      for (const [edge, way] of [
        [x0, -1],
        [x1, 1]
      ] as const) {
        if (bears(edge, z)) continue;
        let x = start;
        while (way * (edge - x) > 0.01 && bears(x + 0.01 * way, z)) x += 0.01 * way;
        if (way < 0) lo = Math.max(lo, x + FRAME);
        else hi = Math.min(hi, x - FRAME);
      }
    }
  }
  const result =
    lo > -Infinity || hi < Infinity || aft > -Infinity || fore < Infinity ? {lo, hi, aft, fore} : null;
  limits.set(key, result);
  if (limits.size > HEIGHTS) limits.delete(limits.keys().next().value ?? '');
  return result;
}
/** Height (m) of a bay as it was modelled, over its mounting. */
const heightOf = (bay: T.Object3D): number => {
    const known: unknown = bay.userData.height;
    if (typeof known === 'number') return known;
    let top = -Infinity,
      low = Infinity;
    bay.traverse(m => {
      if (!(m instanceof T.Mesh)) return;
      const geometry: T.BufferGeometry = m.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      top = Math.max(top, geometry.boundingBox?.max.y ?? -Infinity);
      low = Math.min(low, geometry.boundingBox?.min.y ?? Infinity);
    });
    return (bay.userData.height = top - low);
  },
  lowest = new Map<string, number[]>(),
  limits = new Map<string, Limits | null>();
/** Lane D: the legs of a craft and all they are fitted to and cut into: these are made anew together. */
export function gearFamilies(parts: readonly LegPart[]): Set<string> {
  const ids = new Set<string>();
  for (const p of parts) {
    if (spec(p).leg?.reach === undefined || !p.parent) continue;
    const mother = parts.find(q => q.id === p.parent);
    if (!mother) continue;
    ids.add(p.id);
    for (const q of neighbours(parts, mother)) ids.add(q.id);
  }
  return ids;
}
/**
 * Lays the openings and doors of a craft's legs on the skins they hang from. Call it when the craft's objects are in
 * place; again for an object whose detailed level has just joined (`only`).
 */
export const fitGearLegs = <P extends LegPart>(
  parts: readonly P[],
  objectOf: (id: string) => T.Object3D | undefined,
  only?: string,
  around?: Around<P>
): void => finish(fittingGearLegs(parts, objectOf, only, around));
/** Lane D: the same a step at a time. */
export function* fittingGearLegs<P extends LegPart>(
  parts: readonly P[],
  objectOf: (id: string) => T.Object3D | undefined,
  only?: string,
  around?: Around<P>
): Generator<void, void> {
  const cuts = new Map<T.Object3D, SkinOpening[]>();
  for (const p of parts) {
    const reach = spec(p).leg?.reach,
      o = objectOf(p.id),
      leg = o && legs.get(o),
      parent = p.parent ? objectOf(p.parent) : undefined;
    if (reach === undefined || !o || !leg || !parent || (only !== undefined && only !== p.id)) continue;
    const mother = parts.find(q => q.id === p.parent),
      family = mother ? neighbours(parts, mother) : [];
    if (!mother) continue;
    o.updateWorldMatrix(true, true);
    // The skins over the leg: what it hangs from, and what that has grown together with. A leg on a wing folds
    // toward the body; one on the body may stand under the belly fairing, which its wings draw.
    const skins = family.map(q => objectOf(q.id)).filter(skin => skin !== undefined);
    for (const skin of skins) skin.updateWorldMatrix(true, true);
    // (A skin of another level lies a little otherwise.)
    let points = 0;
    for (const skin of skins)
      skin.traverse(m => {
        if (!(m instanceof T.Mesh)) return;
        const geometry: T.BufferGeometry = m.geometry;
        points += geometry.getAttribute('position').count;
      });
    const pose = JSON.stringify([
      p.type,
      points,
      p.p.map((v, i) => +(v - mother.p[i]).toFixed(4)),
      p.r.map(v => +v.toFixed(4)),
      ...family.map(q => [
        q.type,
        q.p.map((v, i) => +(v - mother.p[i]).toFixed(4)),
        q.r.map(v => +v.toFixed(4)),
        q.shape ?? null
      ])
    ]);
    let known: SkinField | null = null;
    const field = () =>
      (known ??= new SkinField(
        skins,
        leg.visual.matrixWorld.clone().invert(),
        new T.Box3(new T.Vector3(-4.5, reach - 2.5, -4.5), new T.Vector3(4.5, reach + 2.5, 4.5))
      ));
    const within = narrowed(leg, reach, field, pose),
      fit = (x: number) => (within ? T.MathUtils.clamp(x, within.lo - 0.013, within.hi + 0.013) : x),
      fitZ = (z: number) => (within ? T.MathUtils.clamp(z, within.aft - 0.013, within.fore + 0.013) : z),
      openings = openingsOf(leg, within),
      room = gearRoom(p, parts, around);
    if (within) leg.visual.userData.narrowed = true;
    for (const skin of skins) cuts.set(skin, [...(cuts.get(skin) ?? []), ...openings]);
    const away = stow(leg, p, reach, field, pose, room.over);
    yield;
    const onWing = mother.shape?.kind === 'wing';
    let above: SkinField | null = null;
    const ceiling = (x: number, z: number) => {
      above ??= new SkinField(
        skins,
        new T.Matrix4().makeScale(1, -1, 1).multiply(leg.visual.matrixWorld.clone().invert()),
        new T.Box3(new T.Vector3(-4.5, -reach - HIGH, -4.5), new T.Vector3(4.5, -reach + 0.5, 4.5))
      );
      let top = above.over(x, z, -reach - HIGH, v);
      // Past the side of a body: as its skin would run on from the last of it that is there.
      for (let i = 1; top === null && !onWing && i <= 25; i++) {
        top = above.over(x - Math.sign(x) * 0.01 * i, z, -reach - HIGH, v);
        if (top !== null) top = Math.min(-reach - 0.05, top + 0.01 * i * Math.abs(v.x / Math.min(-0.1, v.y)));
      }
      // (Lane D: behind a wing, over its flap, the bay of a leg made for a body ends level with it.)
      return top === null ? (onWing && !/Twin|Bogie/.test(p.type) ? reach + 0.06 : Infinity) : -top - 0.025;
    };
    // The upper skin stays whole, whatever lies under it, and the roof of the bay stays under that. (Lowest over each opening.)
    let tops = lowest.get(pose);
    if (!tops) {
      tops = openings.map(o => {
        let low = Infinity;
        for (let i = -8; i <= 8; i++)
          for (let k = -14; k <= 14; k++)
            low = Math.min(low, ceiling(o.x + (i / 8) * o.halfWidth, o.z + (k / 14) * o.halfLength));
        return low;
      });
      lowest.set(pose, tops);
      if (lowest.size > HEIGHTS) lowest.delete(lowest.keys().next().value ?? '');
    }
    for (const [i, o] of openings.entries()) o.upper = tops[i] - reach - 0.03;
    const modelled = leg.visual.getObjectByName('GearBay'),
      thin = !!modelled && Math.min(...tops) < reach + heightOf(modelled) + WITHIN;
    leg.roof =
      room.over > 0 || room.humps.length || (leg.lift && thin)
        ? Math.min(...foldedLeg(p).flatMap(q => (q.of === 'strut' ? [ceiling(q.x, q.z)] : [])))
        : Infinity;
    if (thin || room.humps.length) settle(o, leg, away, ceiling, pose + modelled?.userData.height);
    if (room.humps.length) trimTrunnion(o, leg, reach, ceiling);
    for (const name of [
      'GearBay',
      'GearDoorL',
      'GearDoorR',
      'GearDoorFrontL',
      'GearDoorFrontR',
      'GearDoorAftL',
      'GearDoorAftR',
      'GearDoorWell',
      'GearPanel'
    ]) {
      const node = leg.visual.getObjectByName(name);
      if (!node) continue;
      const turned = node.rotation.z,
        hinge = node.position.x;
      if (name !== 'GearBay') node.position.x = fit(hinge);
      node.rotation.z = 0;
      node.traverse(mesh => {
        if (!(mesh instanceof T.Mesh) || mesh.userData.fitted) return;
        const source: T.BufferGeometry = mesh.geometry,
          geometry = source.clone(),
          position = geometry.getAttribute('position'),
          at = new Float32Array(position.count * 2);
        for (let i = 0; i < position.count; i++) {
          if (within) {
            position.setX(i, fit(position.getX(i) + hinge) - node.position.x);
            position.setZ(i, fitZ(position.getZ(i) + node.position.z) - node.position.z);
          }
          at[2 * i] = position.getX(i) + node.position.x;
          at[2 * i + 1] = position.getZ(i) + node.position.z;
        }
        const skin = skinHeights(reach, field, at, pose + name + position.count),
          normals = geometry.getAttribute('normal'),
          bay = name === 'GearBay';
        // A door's hinge is its node's own line: it is raised to where the skin is along that edge.
        if (node.userData.lift === undefined) {
          let sum = 0,
            count = 0;
          for (let i = 0; i < position.count; i++)
            if (!bay && Math.abs(position.getX(i)) < 0.006) {
              sum += skin[3 * i];
              count++;
            }
          node.userData.lift = count ? sum / count : 0;
          node.position.y += node.userData.lift;
        }
        const lift = Number(node.userData.lift);
        for (let i = 0; i < position.count; i++) {
          // The frame of a bay follows the skin, its walls less and less, its roof stays level.
          const rise = position.getY(i) - (reach + 0.035),
            share = bay ? 1 - T.MathUtils.clamp(rise / 0.4, 0, 1) : 1,
            tilt = normals.getY(i) * share;
          let y = position.getY(i) + skin[3 * i] * share - lift;
          if (bay && thin && rise > 0.05) y = Math.min(y, ceiling(at[2 * i], at[2 * i + 1]));
          position.setY(i, y);
          v.set(
            normals.getX(i) - skin[3 * i + 1] * tilt,
            normals.getY(i),
            normals.getZ(i) - skin[3 * i + 2] * tilt
          ).normalize();
          normals.setXYZ(i, v.x, v.y, v.z);
        }
        if (bay && thin && room.humps.length) lowerRoof(geometry, reach + 0.085, ceiling);
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        mesh.geometry = geometry;
        // Its own geometry now: freed with the visual, its materials stay shared.
        mesh.userData.fitted = true;
        mesh.userData.ownGeometry = true;
      });
      node.rotation.z = turned;
    }
    poseGearLeg(o);
    yield;
  }
  // Openings are cut with everything in place; a detailed level that joins later finds them.
  if (only === undefined) for (const [skin, openings] of cuts) cutSkin(skin, openings);
}
