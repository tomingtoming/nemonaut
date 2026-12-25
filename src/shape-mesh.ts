// Meshes of shaped parts, made in the browser from the surfaces of shape-skin.ts. Pure: the same arguments give
// the same geometry, and the caller owns (and disposes of) what it gets. The pieces are made in skin-body.ts and
// skin-wing.ts; the vertex attributes are listed in skin-grid.ts.
import * as T from 'three';
import type {PartShape, WingShape} from './shape.js';
import type {Beside} from './skin-blend.js';
import {wingSkin} from './shape-skin.js';
import {bodySkins, type Runs} from './skin-body.js';
import {Grid, ZONE} from './skin-grid.js';
import {diverterSheets} from './skin-diverter.js';
import {strapSheet, type Stacked} from './skin-joint.js';
import {coverSheets} from './skin-cover.js';
import {bulgeSheets, type Bulge} from './skin-bulge.js';
import {bulwarkSheets, coamingSheets} from './skin-ship.js';
import {fuselageSheets} from './skin-structure.js';
import {weldSheets} from './skin-weld.js';
import {drawnBody, drawnWing, tailSheets} from './skin-tail.js';
import type {HullBody} from './skin-hull.js';
import type {Behind} from './skin-root.js';
import {holdSkins, shellSkins, type Mount} from './skin-shell.js';
import {cutSkin, wingSkins} from './skin-wing.js';

/** 0 finest (tier high, near) … 2 coarsest (tier low, or far away). */
export type SkinLod = 0 | 1 | 2;
/** What a piece of skin is, for its material and its motion. */
export type SkinRole = 'skin' | 'fillet' | 'moving' | 'door' | 'spoiler' | 'glass';
export interface SkinPiece {
  role: SkinRole;
  geometry: T.BufferGeometry;
  /** A `moving` piece and the plates of a `spoiler` turn about this line (a point on it and its unit direction, +X-ward) by its deflection. */
  pivot?: T.Vector3;
  axis?: T.Vector3;
  /** A `door` of a hold swings about the line along Y through its pivot, to this side (+X or -X). */
  side?: 1 | -1;
}
/** What stands against a part and shows in its skin. Optional: a part is drawn alone too. */
export interface SkinSurroundings {
  /** The body a wing's root (or a body mounted on another's side) stands on, first, and those joined to it: each shape, and the wing's axes to its. */
  bodies?: readonly HullBody[];
  /** The first of the bodies is a fairing of the joint itself (a tail plane's, on a fin): it is drawn here too. */
  bullet?: boolean;
  /** A mirrored wing stands across the body: the two share a belly fairing. */
  paired?: boolean;
  /** The engines that stand on a skirt's base plate, in its own axes. */
  mounts?: readonly Mount[];
  /** Other wings it runs into (skin-blend.ts). */
  bend?: Beside;
  behind?: Behind;
  folded?: WingShape;
  /** The root stands in a bolted shoe instead of a fillet: a rocket's fin. */
  shoe?: boolean;
  /** A control surface is drawn from this fraction of its wing's span (skin-wing.ts rootClear). */
  clear?: number;
  /** What is stacked on a rocket's body wall to wall: a strap lies over the joint (skin-joint.ts). */
  above?: Stacked;
  /** Where on its upper joint something else stands: directions round it, each with half the angle it takes. */
  stops?: readonly (readonly [theta: number, half: number])[];
  /** Where the upper side is raised over folded landing gear (gear-room.ts). */
  bulges?: readonly Bulge[];
  /** Lane C: it wears blankets: more rings, for their lumps (skin-material.ts). */
  wrapped?: true;
  /** It is a piece of an aircraft's fuselage (skin-structure.ts). */
  fuselage?: true;
  /** Lane E: its flight deck has panes one looks through, instead of painted ones (skin-flightdeck.ts). */
  glazed?: true;
  /** The raceway and feed line of a rocket's stage run over this part. */
  runs?: Runs;
}
const piece = (role: SkinRole, grid: Grid, hinge?: {pivot: T.Vector3; axis: T.Vector3}): SkinPiece[] =>
  grid.empty ? [] : [{role, geometry: grid.geometry(), ...hinge}];
export function buildSkin(own: PartShape, around: SkinSurroundings = {}, lod: SkinLod = 0): SkinPiece[] {
  const shape = own.kind === 'body' ? drawnBody(own) : own.kind === 'wing' ? drawnWing(own) : own;
  if (shape.kind === 'shell') {
    const joint = new Grid();
    if (around.above) strapSheet(joint, shape, around.above, lod, around.stops);
    return [
      ...piece('skin', shellSkins(shape, around.mounts ?? [], around.runs, lod)),
      ...piece('fillet', joint)
    ];
  }
  if (shape.kind === 'cover') {
    // (Lane E: an add-on that lies on the hull.)
    const cover = new Grid();
    coverSheets(cover, shape, around.bodies ?? [], lod);
    return piece('fillet', cover);
  }
  if (shape.kind === 'body') {
    const weld = new Grid();
    if (!coamingSheets(weld, shape, around.bodies ?? [], lod))
      weldSheets(weld, shape, around.bodies ?? [], lod);
    bulwarkSheets(weld, shape, lod);
    diverterSheets(weld, shape, around.bodies ?? [], lod);
    if (around.above) strapSheet(weld, shape, around.above, lod, around.stops);
    if (around.fuselage || shape.use === 'tank') fuselageSheets(weld, shape, lod);
    if (!shape.bay) {
      const glass = new Grid(),
        skin = bodySkins(shape, lod, around.runs, undefined, around.wrapped, around.glazed && glass);
      tailSheets(skin, shape, lod);
      if (around.bulges) {
        const {rear, front, length} = shape;
        bulgeSheets(skin, around.bulges, lod, [skin], p => ({
          skin: [p.x, p.y],
          seam: [length / 2 - p.y, length / 2 + p.y],
          girth: (Math.PI * (front.w + front.h + rear.w + rear.h)) / 4
        }));
      }
      return [...piece('skin', skin), ...piece('fillet', weld), ...piece('glass', glass)];
    }
    const {grid, doors} = holdSkins(shape, shape.bay, lod);
    return [
      ...piece('skin', bodySkins(shape, lod, undefined, grid)),
      ...piece('fillet', weld),
      ...doors.map(d => ({role: 'door' as const, geometry: d.grid.geometry(), pivot: d.hinge, side: d.side}))
    ];
  }
  if (shape.kind === 'cut') {
    const {grid, pivot, axis} = cutSkin(shape, lod, around.clear);
    return piece('moving', grid, {pivot, axis});
  }
  const {skin, fillet, spoilers} = wingSkins(shape, around, lod);
  if (around.bulges) {
    const own = wingSkin(shape);
    bulgeSheets(skin, around.bulges, lod, [skin, fillet], p => {
      const {s, x} = own.locate(p),
        chord = own.chord(s);
      return {skin: [s * shape.span, p.y], seam: [x * chord, (1 - x) * chord], girth: chord};
    });
  }
  if (around.bullet && around.bodies?.length) {
    const [{shape: bullet, toBody}] = around.bodies;
    fillet.add(bodySkins(bullet, lod), toBody.clone().invert(), ZONE.fillet);
  }
  if (!shape.moves)
    return [
      ...piece('skin', skin),
      ...piece('fillet', fillet),
      ...(spoilers ? piece('spoiler', spoilers.grid, {pivot: spoilers.pivot, axis: spoilers.axis}) : [])
    ];
  // A whole panel turns about the span: about its rear spar as the trim, or about its quarter chord.
  const pivot = wingSkin(shape).point(0, shape.moves === 'trim' ? 0.7 : 0.25);
  return [...piece('moving', skin, {pivot, axis: new T.Vector3(1, 0, 0)}), ...piece('fillet', fillet)];
}
