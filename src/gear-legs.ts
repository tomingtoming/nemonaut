// Landing gear legs with models of their own (generate_hero_gear.py; catalog.ts `leg`): how the pieces of a leg move
// with each other. Everything follows from three numbers: how far the leg is down, how far the suspension
// has let the axle down, and the steering angle. Sliding part and wheels follow the axle, the torque link
// closes the gap, the folding brace and the jack follow the swinging leg, doors open ahead of it.
// The leg's opening and doors are laid on the skin of the parent, whatever its shape (fitGearLegs).
import * as T from 'three';
import {spec} from './catalog.js';
import {legFold} from './landing-gear.js';
import type {Shaped} from './shape.js';
import {SkinField} from './skin-field.js';
import {cutSkin, type SkinOpening} from './skin-openings.js';

interface LegPart extends Shaped {
  id: string;
  p: readonly number[];
  r: readonly number[];
  parent?: string | null;
  attachment?: {mode: string};
}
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
  swingY: number;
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
      swingY: swing.position.y,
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
  if (leg.brace) {
    end.copy(leg.braceEnd).applyQuaternion(leg.swing.quaternion).add(leg.swing.position);
    lay(leg.brace, leg.brace.a.position.clone(), end.clone(), UP);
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
    if (piece) piece.visible = !up;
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
const STOWED = 0.055;
/** Folds the leg so far that its wheels lie `STOWED` m inside the skin all over, whatever way it curves there. */
function stow(leg: Leg, p: LegPart, reach: number, field: Field, key: string) {
  const [width, height] = spec(p).size,
    radius = spec(p).leg?.tyre ?? height / 2,
    // The axle of a tyre larger than its box stands higher by so much.
    rise = radius - height / 2,
    half = width / 2,
    fold = legFold({type: p.type, shape: p.shape, p: [p.p[0], p.p[1], p.p[2]]}, true),
    points: number[] = [],
    bottoms: number[] = [];
  if (!fold) return;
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
  leg.extra = fold.lift ? missing : Math.min(0.3, missing / away);
}
/** The openings of a leg by the marks its model carries: GearCut0A and B are two corners, GearCut1 a second one. */
function openingsOf(leg: Leg, within: {lo: number; hi: number} | null): SkinOpening[] {
  const found: SkinOpening[] = [];
  for (let i = 0; ; i++) {
    const a = leg.visual.getObjectByName(`GearCut${i}A`)?.position,
      b = leg.visual.getObjectByName(`GearCut${i}B`)?.position;
    if (!a || !b) return found;
    const x0 = Math.max(Math.min(a.x, b.x), within?.lo ?? -Infinity),
      x1 = Math.min(Math.max(a.x, b.x), within?.hi ?? Infinity);
    if (x1 <= x0) continue;
    found.push({
      place: leg.visual.matrixWorld.clone().multiply(new T.Matrix4().makeTranslation(0, a.y, 0)),
      x: (x0 + x1) / 2,
      z: (a.z + b.z) / 2,
      halfWidth: (x1 - x0) / 2,
      halfLength: Math.abs(b.z - a.z) / 2,
      corner: 0.045
    });
  }
}
/** How far (m) over the mounting plane a skin may rise and still be what the leg's bay is let into. */
const WITHIN = 0.55,
  /** What the bay's frame needs beside its opening. */
  FRAME = 0.02;
/**
 * The bay stays inside what it is let into: under a narrow body its opening ends where the skin turns up into
 * the side wall. Null where it fits as modelled (as it does on every mounting it is meant for).
 */
function narrowed(leg: Leg, reach: number, field: Field, key: string): {lo: number; hi: number} | null {
  const known = limits.get(key);
  if (known !== undefined) return known;
  const skins = field(),
    bears = (x: number, z: number) => {
      const y = skins.over(x, z, reach - 2.5, v);
      return y !== null && y < reach + WITHIN && v.y < -0.2;
    };
  let lo = -Infinity,
    hi = Infinity;
  for (let i = 0; ; i++) {
    const a = leg.visual.getObjectByName(`GearCut${i}A`)?.position,
      b = leg.visual.getObjectByName(`GearCut${i}B`)?.position;
    if (!a || !b) break;
    const x0 = Math.min(a.x, b.x),
      x1 = Math.max(a.x, b.x);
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
  const result = lo > -Infinity || hi < Infinity ? {lo, hi} : null;
  limits.set(key, result);
  if (limits.size > HEIGHTS) limits.delete(limits.keys().next().value ?? '');
  return result;
}
const limits = new Map<string, {lo: number; hi: number} | null>();
/** A part and those whose skins go on from its own: its parent, their wings, the sections joined end to end. */
function neighbours(parts: readonly LegPart[], mother: LegPart): LegPart[] {
  const near = [mother, ...parts.filter(q => q.id === mother.parent)];
  return [
    ...near,
    ...parts.filter(
      q =>
        !near.includes(q) &&
        near.some(m => q.parent === m.id) &&
        (q.shape?.kind === 'wing' || (q.shape?.kind === 'body' && q.attachment?.mode === 'node'))
    )
  ];
}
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
export function fitGearLegs(
  parts: readonly LegPart[],
  objectOf: (id: string) => T.Object3D | undefined,
  only?: string
) {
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
    const pose = JSON.stringify([
      p.type,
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
      openings = openingsOf(leg, within);
    if (within) leg.visual.userData.narrowed = true;
    for (const skin of skins) cuts.set(skin, [...(cuts.get(skin) ?? []), ...openings]);
    stow(leg, p, reach, field, pose);
    // A wing is thin, and so are some bodies: the roof of a bay stays under their upper skin. Seen upside down, that skin is the first one.
    const onWing = mother.shape?.kind === 'wing';
    const thin =
      onWing || (mother.shape?.kind === 'body' && Math.min(mother.shape.front.h, mother.shape.rear.h) < 1.4);
    let above: SkinField | null = null;
    const ceiling = (x: number, z: number) => {
      above ??= new SkinField(
        skins,
        new T.Matrix4().makeScale(1, -1, 1).multiply(leg.visual.matrixWorld.clone().invert()),
        new T.Box3(new T.Vector3(-4.5, -reach - 2.5, -4.5), new T.Vector3(4.5, -reach + 0.5, 4.5))
      );
      const top = above.over(x, z, -reach - 2.5, v);
      // (Lane D: behind a wing, over its flap, the bay of a leg made for a body ends level with it.)
      return top === null ? (onWing && !/Twin|Bogie/.test(p.type) ? reach + 0.06 : Infinity) : -top - 0.025;
    };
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
          if (within) position.setX(i, fit(position.getX(i) + hinge) - node.position.x);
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
  }
  // Openings are cut with everything in place; a detailed level that joins later finds them.
  if (only === undefined) for (const [skin, openings] of cuts) cutSkin(skin, openings);
}
