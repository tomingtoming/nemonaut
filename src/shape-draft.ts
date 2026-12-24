// The drawn parts of a craft while a shape is pulled: their finished meshes, with points that move along
// (shape-warp.ts). A mesh gets buffers of its own for its points and normals and gives them back at the end.
import * as T from 'three';
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import type {PartShape} from './shape.js';
import {canWarp, warpFrom, type Warp} from './shape-warp.js';

interface Piece {
  mesh: T.Mesh;
  /** The mesh's geometry as it was. */
  before: T.BufferGeometry;
  own: T.BufferGeometry;
  position: T.BufferAttribute;
  normal: T.BufferAttribute;
  /** Points in the part's axes, before they are turned into the mesh's; null where those are the same. */
  apart: {position: Float32Array; normal: Float32Array; back: T.Matrix4} | null;
  warp: Warp;
}
const floats = (a: T.BufferAttribute | T.InterleavedBufferAttribute, by: T.Matrix4 | null, turn: boolean) => {
    const out = new Float32Array(a.count * 3),
      v = new T.Vector3();
    for (let i = 0; i < a.count; i++) {
      v.fromBufferAttribute(a, i);
      if (by) {
        if (turn) v.transformDirection(by);
        else v.applyMatrix4(by);
      }
      v.toArray(out, 3 * i);
    }
    return out;
  },
  moving = (values: Float32Array) => new T.BufferAttribute(values, 3).setUsage(T.DynamicDrawUsage);

export class PulledPart {
  private readonly pieces: Piece[] = [];
  private shown: PartShape;
  constructor(
    readonly object: T.Object3D,
    private readonly base: PartShape
  ) {
    this.shown = base;
    object.updateWorldMatrix(true, true);
    const world = object.matrixWorld.clone().invert();
    object.traverse(mesh => {
      if (!(mesh instanceof T.Mesh)) return;
      const before: T.BufferGeometry = mesh.geometry,
        points = before.getAttribute('position'),
        normals = before.getAttribute('normal');
      if (!points || !normals) return;
      const toPart = world.clone().multiply(mesh.matrixWorld),
        level = toPart.elements.every((v, i) => Math.abs(v - (i % 5 ? 0 : 1)) < 1e-6),
        by = level ? null : toPart,
        position = floats(points, by, false),
        normal = floats(normals, by, true),
        own =
          before instanceof T.InstancedBufferGeometry
            ? new T.InstancedBufferGeometry()
            : new T.BufferGeometry();
      if (own instanceof T.InstancedBufferGeometry && before instanceof T.InstancedBufferGeometry)
        own.instanceCount = before.instanceCount;
      for (const [name, attribute] of Object.entries(before.attributes)) own.setAttribute(name, attribute);
      own.setIndex(before.index);
      for (const g of before.groups) own.addGroup(g.start, g.count, g.materialIndex);
      own.setDrawRange(before.drawRange.start, before.drawRange.count);
      const warp = warpFrom(base, position, normal),
        out = {position: moving(position.slice()), normal: moving(normal.slice())};
      own.setAttribute('position', out.position);
      own.setAttribute('normal', out.normal);
      own.boundingBox = new T.Box3();
      own.boundingSphere = new T.Sphere();
      this.pieces.push({
        mesh,
        before,
        own,
        ...out,
        warp,
        apart: by && {position, normal: normal.slice(), back: by.clone().invert()}
      });
      mesh.geometry = own;
    });
  }
  /** Whether the pull can go on to `shape` by moving points alone. */
  takes(shape: PartShape): boolean {
    return canWarp(this.base, shape);
  }
  to(p: FlightPart & {shape: PartShape}) {
    if (p.shape === this.shown) return;
    this.shown = p.shape;
    const half = new T.Vector3(...spec(p).size).multiplyScalar(0.5),
      box = new T.Box3(half.clone().negate(), half);
    for (const {warp, position, normal, apart, own} of this.pieces) {
      if (apart) {
        warp.to(p.shape, apart.position, apart.normal);
        const v = new T.Vector3();
        for (let i = 0; i < position.count; i++) {
          v.fromArray(apart.position, 3 * i)
            .applyMatrix4(apart.back)
            .toArray(position.array, 3 * i);
          v.fromArray(apart.normal, 3 * i)
            .transformDirection(apart.back)
            .toArray(normal.array, 3 * i);
        }
      } else if (position.array instanceof Float32Array && normal.array instanceof Float32Array)
        warp.to(p.shape, position.array, normal.array);
      position.needsUpdate = normal.needsUpdate = true;
      // (The nodes and lamps a skin has beyond its box are centimetres.)
      own.boundingBox?.copy(box);
      if (apart) own.boundingBox?.applyMatrix4(apart.back);
      if (own.boundingBox && own.boundingSphere) own.boundingBox.getBoundingSphere(own.boundingSphere);
    }
  }
  /** Gives the meshes back what they were made with; the caller draws the part anew. */
  release() {
    for (const {mesh, before, own} of this.pieces) {
      mesh.geometry = before;
      // What it shared stays with its owner.
      for (const name of Object.keys(own.attributes))
        if (name !== 'position' && name !== 'normal') own.deleteAttribute(name);
      own.setIndex(null);
      own.dispose();
    }
    this.pieces.length = 0;
  }
}
