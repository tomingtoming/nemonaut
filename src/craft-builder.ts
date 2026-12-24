// Puts sample craft together by the workshop's own rules: a part joins a node, stands on a skin as surface placement
// puts it there, and is copied by symmetric placement. What it makes loads, edits and flies as a craft built by hand.
//
// A craft lies or stands in its hall's frame: in the horizontal bay the nose looks along +Z and up is +Y, in the
// vertical bay the nose looks up.
import * as T from 'three';
import {
  nodeAxis,
  nodePoint,
  nodes,
  part,
  spec,
  typeOnly,
  type Part,
  type PartType,
  type PartVector
} from './catalog.js';
import {partPointToVessel, partRotation, vesselPointToPart} from './part-frame.js';
import {surfaceHitPose} from './placement-poses.js';
import {completeShapes, uprightShape} from './reshape.js';
import {
  normalizeShape,
  type BodyShape,
  type Cap,
  type Cut,
  type Section,
  type CoverShape,
  type ShellShape,
  type WingShape
} from './shape.js';
import {bodySkin, wingSkin} from './shape-skin.js';
import {symmetricParts, type PlacedPart} from './symmetry-placement.js';

export type Bay = 'sph' | 'vab';
export type Side = 'mirror' | '1' | '2' | '3' | '4' | '6' | '8';
/** A part's own settings (stage, thrust limit, paint …), given to every copy. */
export type Settings = Partial<Omit<Part, 'id' | 'type' | 'p' | 'r' | 'parent' | 'shape'>>;
const DEGREE = Math.PI / 180;
/** Nose forward, a part's +Z up: how fuselages and cockpits lie in the horizontal bay. */
const LEVEL: PartVector = [Math.PI / 2, Math.PI, 0];

/** The lowest point of the box around a part (m). */
const lowest = (p: Part): number => {
  const turn = new T.Matrix4().makeRotationFromQuaternion(partRotation(p)).elements,
    size = spec(p).size;
  return p.p[1] - size.reduce((sum, along, i) => sum + Math.abs(turn[4 * i + 1]) * along, 0) / 2;
};
export const round = (d: number): Section => ({w: d, h: d, n: 2});
export const oval = (w: number, h: number, n = 2): Section => ({w, h, n});
export const cap = (length: number, blunt = 1, droop = 0): Cap => ({length, blunt, droop});
/** A flat end whose edge is rounded with this radius: a box's. */
export const flat = (edge: number): Cap => ({length: edge, blunt: 0, droop: 0, face: true});
export const body = (
  length: number,
  front: Section,
  rear: Section = front,
  more: Partial<Omit<BodyShape, 'kind' | 'length' | 'front' | 'rear'>> = {}
): BodyShape => ({kind: 'body', length, front, rear, use: 'empty', ...more});
/** Angles in degrees; `lead` is the sweep of the leading edge, as drawings give it. */
export function panel(
  {
    span,
    root,
    tip,
    lead,
    ...more
  }: {span: number; root: number; tip: number; lead: number} & Partial<
    Omit<WingShape, 'kind' | 'span' | 'root' | 'tip' | 'sweep' | 'cuts'>
  >,
  cuts: Record<string, readonly [role: Cut['role'], from: number, to: number, chord: number]> = {}
): WingShape {
  return {
    kind: 'wing',
    span,
    root,
    tip,
    sweep: Math.atan(Math.tan(lead * DEGREE) - (root - tip) / (4 * span)),
    thick: [0.12, 0.1],
    camber: 0,
    hand: 1,
    tipStyle: 'round',
    fillet: 0.1 * root,
    ...more,
    cuts: Object.entries(cuts).map(([key, [role, from, to, chord]]) => ({key, role, from, to, chord}))
  };
}
/** A ring that parts two stages, of the diameters of the tanks it stands between; its wall reaches `up` round an engine. */
export const interstage = (length: number, front: Section, rear: Section = front, up = 0): ShellShape => ({
  kind: 'shell',
  form: 'interstage',
  length,
  front,
  rear,
  inset: up
});
/** The closed foot of a stage: engines stand on its plate, `inset` inside its rear edge. */
export const skirt = (length: number, front: Section, rear: Section = front, inset = 0.2): ShellShape => ({
  kind: 'shell',
  form: 'skirt',
  length,
  front,
  rear,
  inset
});
type What = PartType | BodyShape | WingShape | ShellShape | CoverShape;
const TYPES = {body: 'shapedBody', wing: 'shapedWing', shell: 'shapedShell', cover: 'shapedCover'} as const;
const placed = (what: What): PlacedPart =>
  typeof what === 'string' ? typeOnly(what) : {type: TYPES[what.kind], shape: normalizeShape(what)};

export class CraftBuilder {
  readonly parts: Part[] = [];
  constructor(private readonly bay: Bay) {}
  /** The first part, with its middle at `at`. */
  root(what: What, at: PartVector, settings: Settings = {}): Part {
    const p = {...part(placed(what).type, at, this.bay === 'sph' ? LEVEL : [0, 0, 0]), ...placed(what)};
    return this.keep(p, settings);
  }
  private keep(p: Part, settings: Settings): Part {
    if (p.shape === undefined) Reflect.deleteProperty(p, 'shape');
    // A craft made here says itself when its solar wings start folded (most start in orbit).
    delete p.solarOpen;
    Object.assign(p, structuredClone(settings));
    this.parts.push(p);
    return p;
  }
  /**
   * Joins a part's node `own` (0 front, 1 rear) to a parent's node `end`, axis on axis and the same way up, or `rolled`
   * half a turn (a hold with its doors below).
   */
  join(
    parent: Part,
    what: What,
    {rolled = false, ...settings}: Settings & {rolled?: boolean} = {},
    end = 1,
    own = end === 1 ? 0 : 1
  ): Part {
    const p = {...part(placed(what).type, [0, 0, 0], [...parent.r], parent.id), ...placed(what)};
    if (rolled) {
      const e = new T.Euler().setFromQuaternion(
        partRotation(parent).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI))
      );
      p.r = [e.x, e.y, e.z];
    }
    const at = partPointToVessel(parent, nodePoint(nodes(parent)[end])),
      off = partPointToVessel(p, nodePoint(nodes(p)[own]));
    p.p = at.sub(off).toArray();
    p.attachment = {mode: 'node', parentNode: end, ownNode: own};
    return this.keep(p, settings);
  }
  /** Hangs a part by its node `own` from any node of a parent, straight out of it. */
  hang(parent: Part, node: number, what: What, own = 1, settings: Settings = {}): Part {
    const p = {...part(placed(what).type, [0, 0, 0], [0, 0, 0], parent.id), ...placed(what)},
      from = nodes(parent)[node],
      out = new T.Vector3(...nodeAxis(from)).applyQuaternion(partRotation(parent)),
      e = new T.Euler().setFromQuaternion(
        new T.Quaternion().setFromUnitVectors(new T.Vector3(...nodeAxis(nodes(p)[own])), out.negate())
      );
    p.r = [e.x, e.y, e.z];
    p.p = partPointToVessel(parent, nodePoint(from))
      .sub(partPointToVessel(p, nodePoint(nodes(p)[own])))
      .toArray();
    p.attachment = {mode: 'node', parentNode: node, ownNode: own};
    return this.keep(p, settings);
  }
  /** How far out the middle of a lying body's section stands at a station along the craft. */
  middle(on: Part, along: number): number {
    if (on.shape?.kind !== 'body') throw Error('Not a shaped body');
    const y = vesselPointToPart(on, new T.Vector3(...on.p).setZ(along)).y,
      s = bodySkin(on.shape).at(y);
    return partPointToVessel(on, [s.x, y, s.z]).x;
  }
  /** Height of a lying body's underside at a station along the craft. */
  keel(on: Part, along: number): number {
    if (on.shape?.kind !== 'body') throw Error('Not a shaped body');
    const y = vesselPointToPart(on, new T.Vector3(...on.p).setZ(along)).y;
    return partPointToVessel(on, bodySkin(on.shape).point(y, Math.PI).toArray()).y;
  }
  /** The point on a shaped body's side at a station along the craft and a height over its axis, right (+1) or left. */
  flank(on: Part, along: number, height: number, side = 1): T.Vector3 {
    if (on.shape?.kind !== 'body') throw Error('Not a shaped body');
    const skin = bodySkin(on.shape),
      station = this.bay === 'sph' ? new T.Vector3(0, on.p[1], along) : new T.Vector3(0, along, 0),
      y = vesselPointToPart(on, station).y;
    const up = partPointToVessel(on, skin.point(y, 0).toArray()).y > on.p[1];
    let low = up ? 0 : Math.PI,
      high = Math.PI - low;
    // The section's direction round which the skin stands at that height: monotone from its top to its bottom.
    for (let i = 0; i < 40; i++) {
      const middle = (low + high) / 2,
        p = partPointToVessel(on, skin.point(y, middle).toArray());
      if (p.y - on.p[1] > height) low = middle;
      else high = middle;
    }
    const p = partPointToVessel(on, skin.point(y, low).toArray());
    p.x = Math.abs(p.x) * side;
    return p;
  }
  /**
   * Stands a part on a part's surface at a point aimed at, with its symmetric copies. `sink` moves it into the skin,
   * `dihedral` and `incidence` (degrees) turn a wing about its root: tip up, leading edge up.
   */
  mount(
    on: Part,
    what: What,
    at: T.Vector3 | PartVector,
    out: PartVector,
    {
      copies = '1',
      sink = 0,
      dihedral = 0,
      incidence = 0,
      ...settings
    }: Settings & {copies?: Side; sink?: number; dihedral?: number; incidence?: number} = {}
  ): Part[] {
    const point = Array.isArray(at) ? new T.Vector3(...at) : at.clone(),
      outward = new T.Vector3(...out).normalize(),
      up = new T.Vector3(0, 1, 0),
      item = placed(what),
      pose = surfaceHitPose(
        item,
        {...on, position: new T.Vector3(...on.p), rotation: partRotation(on)},
        point,
        outward,
        this.bay === 'sph' ? up : undefined
      );
    pose.pos.addScaledVector(outward, -sink);
    if (dihedral || incidence) {
      const turn = new T.Quaternion()
          .setFromAxisAngle(new T.Vector3(0, 0, 1), dihedral * DEGREE * Math.sign(outward.x || 1))
          .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -incidence * DEGREE)),
        root = point.clone().addScaledVector(outward, -sink);
      pose.pos.sub(root).applyQuaternion(turn).add(root);
      pose.q.premultiply(turn);
    }
    if (item.shape)
      item.shape = uprightShape(item.shape, pose.q, Math.abs(outward.y) > 0.5 ? new T.Vector3(1, 0, 0) : up);
    const made = symmetricParts(
      this.parts,
      item,
      {...pose, parent: on.id, attachment: {mode: 'surface'}},
      copies,
      this.bay
    );
    for (const p of made) this.keep(p, settings);
    return made;
  }
  /** The point of a wing at a share of its span and of the chord there, on its chord plane. */
  onWing(on: Part, along: number, chord: number): T.Vector3 {
    if (on.shape?.kind !== 'wing') throw Error('Not a shaped wing');
    return partPointToVessel(on, wingSkin(on.shape).point(along, chord).toArray());
  }
  /**
   * A part at a place of its own beside or under a parent, as running gear on a leg or an engine on its pylon, with
   * its symmetric copies: upright, or `lying` with its nose forward.
   */
  place(
    on: Part,
    what: What,
    at: PartVector,
    {
      copies = '1',
      lying = false,
      across = false,
      ...settings
    }: Settings & {copies?: Side; lying?: boolean; across?: boolean} = {}
  ): Part[] {
    const q = new T.Quaternion();
    if (lying) q.setFromEuler(new T.Euler(...LEVEL));
    // Turned a quarter: its length across the craft.
    if (across) q.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2));
    const made = symmetricParts(
      this.parts,
      placed(what),
      {pos: new T.Vector3(...at), q, parent: on.id, attachment: {mode: 'surface'}},
      copies,
      this.bay
    );
    for (const p of made) this.keep(p, settings);
    return made;
  }
  /** How far (m) the lower skin of a wing lies under its chord plane at a share of its span, at its thickest. */
  underWing(on: Part, along: number): number {
    if (on.shape?.kind !== 'wing') throw Error('Not a shaped wing');
    const skin = wingSkin(on.shape);
    return (skin.thickness(along) * skin.chord(along)) / 2;
  }
  /** A round strut of `d` metres from `from`, on the part it hangs on, to `to`. */
  strut(on: Part, from: PartVector, to: PartVector, d: number, copies: Side = '1'): Part[] {
    const a = new T.Vector3(...from),
      way = new T.Vector3(...to).sub(a),
      made = symmetricParts(
        this.parts,
        placed(body(way.length(), round(d))),
        {
          pos: a.addScaledVector(way, 0.5),
          q: new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), way.clone().normalize()),
          parent: on.id,
          attachment: {mode: 'surface'}
        },
        copies,
        this.bay
      );
    for (const p of made) this.keep(p, {});
    return made;
  }
  /** The finished craft: control surfaces cut from their wings, smooth joints blended. */
  done(): Part[] {
    // Rounding noise and negative zeros would not survive a stored design unchanged.
    const tidy = (n: number) => (Math.abs(n) < 1e-12 ? 0 : n);
    // It stands on the floor: the hall draws none under what hangs above it.
    const above = Math.max(0, Math.min(...this.parts.map(lowest)));
    // A copy's frame maps the craft onto itself: about the same axis after the craft has come down.
    const moved = (m: number[]) =>
      m.map((n, i) => (i > 11 && i < 15 ? n + above * (m[i - 8] - (i === 13 ? 1 : 0)) : n));
    return completeShapes(this.parts).map(p => ({
      ...p,
      p: [tidy(p.p[0]), tidy(p.p[1] - above), tidy(p.p[2])],
      r: [tidy(p.r[0]), tidy(p.r[1]), tidy(p.r[2])],
      ...(p.symmetryFrame && {symmetryFrame: moved(p.symmetryFrame).map(tidy)})
    }));
  }
  mass(): number {
    return this.parts.reduce((sum, p) => sum + spec(p).mass + (spec(p).fuel ?? 0), 0);
  }
}
