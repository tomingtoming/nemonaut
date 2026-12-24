// The figures of shells and of holds with doors (lane B's part of shape-spec.ts): what an interstage, an engine
// skirt, half a fairing or a cargo bay weighs, and how it joins, parts and meets the air. Built on the figures of
// the plain body of the same sections, which the caller passes in. No catalogue import (types only).
import type {AttachmentNode, PartDefinition, PartVector} from './catalog.js';
import {cargoMassCenter} from './cargo-geometry.js';
import type {BodyShape, ShellShape} from './shape.js';
import {bodySkin, sectionShare, shellAxis, shellSkin, type BodySkin} from './shape-skin.js';

/** Wall of a carbon-fibre sandwich or an isogrid ring, kg per m² (the stock 2.5 m separation ring: 56 with its clamp). */
const WALL = 15,
  /** The clamp band and pushers of an interstage, kg per metre round. */
  CLAMP = 9,
  /** The plate that closes an engine skirt, with its heat shield, kg per m². */
  PLATE = 34,
  /** A fairing's wall, thinner: it carries nothing (the stock 2.5 m half: 360 kg on 29 m²). */
  FAIRING = 11,
  /** The floor, sills and door gear of a hold, kg per m² of its floor. */
  HOLD_FLOOR = 38;
/** Thickness (m) of the wall of a hold, as its boxes stand in the wind and in a collision. */
const HOLD_WALL = 0.05;

/** Area (m²) of a skin's side and its girth at the front. */
function wallFigures(skin: BodySkin): {area: number; girth: number} {
  const [, length] = skin.size,
    N = 32;
  let area = 0;
  const girthAt = (y: number) => {
    const {w, h, n} = skin.at(y),
      ellipse = (Math.PI / 2) * (3 * (w + h) - Math.sqrt((3 * w + h) * (w + 3 * h))),
      square = (sectionShare(n) - Math.PI / 4) / (1 - Math.PI / 4);
    return ellipse + (2 * (w + h) - ellipse) * square;
  };
  for (let i = 0; i < N; i++) area += (girthAt(-length / 2 + ((i + 0.5) / N) * length) * length) / N;
  return {area, girth: girthAt(length / 2)};
}
export function shellSpec(plain: PartDefinition, shape: ShellShape): PartDefinition {
  const skin = shellSkin(shape),
    {area, girth} = wallFigures(skin),
    {length, front, rear, inset} = shape,
    half = length / 2,
    {collisionBoxes: _boxes, massCenter: _center, volume: _volume, shroudSupport: _support, ...body} = plain;
  if (shape.form === 'fairing') {
    const x = shellAxis(shape),
      size: PartVector = [front.w / 2, length, front.h],
      foot: AttachmentNode = [x, -half, 0, 0, -1, 0],
      drag = plain.axialDrag ?? [0.15, 0.4];
    return {
      name: plain.name,
      code: plain.code,
      cat: plain.cat,
      desc: plain.desc,
      shape,
      size,
      mass: (FAIRING * area) / 2,
      volume: area * 0.02,
      axialDrag: [drag[0], drag[1]],
      ...(plain.axialWaveDrag && {axialWaveDrag: plain.axialWaveDrag}),
      decoupler: true,
      surfaceMount: foot,
      surfaceUp: [0, 0, 1],
      surfaceCentred: true,
      mirrorRotation: [0, Math.PI, 0],
      attachmentNodes: [foot],
      // Thrown sideways, away from the split plane, tipping outward: fast enough to be clear of the fins before the
      // rocket, which goes on burning, has drawn past them.
      separation: {direction: [1, 0, 0], spin: [0, 0, -0.15], speed: 5}
    };
  }
  if (shape.form === 'skirt')
    return {
      ...body,
      shape,
      mass: WALL * area + PLATE * rear.w * rear.h * sectionShare(rear.n),
      volume: area * 0.03,
      attachmentNodes: [
        [0, half, 0, 0, 1, 0],
        [0, -half + inset, 0, 0, -1, 0]
      ]
    };
  return {
    ...body,
    shape,
    mass: WALL * area + CLAMP * girth,
    volume: area * 0.03,
    decoupler: true,
    attachmentNodes: [
      [0, half - inset, 0, 0, 1, 0],
      [0, -half, 0, 0, -1, 0]
    ]
  };
}
/** Height (m, part axes) of a hold's floor: a chord of the section 0.4 of its height below the middle. */
export function holdFloor(shape: BodyShape): number {
  const s = bodySkin(shape).at(0);
  return s.z - 0.4 * s.h;
}
export function baySpec(plain: PartDefinition, shape: BodyShape): PartDefinition {
  const {collisionBoxes: _boxes, massCenter: _center, shroudSupport: _support, ends: _ends, ...body} = plain,
    {area} = wallFigures(bodySkin(shape)),
    s = bodySkin(shape).at(0),
    d: PartDefinition & {cargoBay: {wall: number}} = {
      ...body,
      mass: plain.mass + HOLD_FLOOR * s.w * 0.6 * shape.length,
      volume: area * HOLD_WALL,
      cargoBay: {wall: HOLD_WALL}
    };
  return {...d, massCenter: cargoMassCenter(d)};
}
/** The nodes of a hold besides a body's six: three on its floor, looking up out of the doors. */
export function holdNodes(shape: BodyShape): AttachmentNode[] {
  if (!shape.bay) return [];
  const floor = holdFloor(shape) + 0.04,
    {from, to} = shape.bay,
    middle = (from + to) / 2 - 0.5,
    reach = (to - from) * 0.3;
  return [0, reach, -reach].map((at): AttachmentNode => [0, (middle + at) * shape.length, floor, 0, 0, 1]);
}
