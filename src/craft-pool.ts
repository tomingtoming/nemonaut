// Meshes of one material drawn in one call. A pool holds the geometry of many meshes in one set of buffers, their
// places in a texture, and a list of ranges to draw: three.js draws an object that says `isBatchedMesh` with
// WEBGL_multi_draw. What T.BatchedMesh lacks and craft need: geometry that comes and goes without copying the rest,
// and the livery's rows per mesh (dress.ts), which cannot be instanced attributes here and ride in the texture of the
// places. What casts shadows is in pools of its own that hold positions only: the shadow maps ask for nothing else.
// Pure three.js, no game state; craft-batch.ts decides what is in which pool.
import * as T from 'three';

/** Rows of a mesh in the texture beside its matrix: paintX, paintY, paintZ, paintInfo, paintStain; flownA to flownD (flown-look.ts). */
export const PAINT_ROWS = 9,
  /** The first of the rows of its history, and how many there are. */
  FLOWN_ROW = 5;
/** How a pool keeps an attribute: fewer bytes than the models' floats where that shows nowhere. */
type Kind = 'float' | 'normal';
const PACKED: Record<string, Kind> = {normal: 'normal', partNrm: 'normal'};
/** A range of a pool's buffers that holds one geometry. */
export interface PoolRange {
  vertexStart: number;
  vertexCount: number;
  indexStart: number;
  indexCount: number;
}
/** One mesh in a pool. */
export interface PoolItem {
  slot: number;
  /** What is drawn of it; null: nothing. */
  shown: PoolRange | null;
}
interface Space {
  start: number;
  count: number;
}
/** Hands out ranges of a line, first fit; what is given back joins its neighbours. */
export class Ranges {
  private free: Space[] = [];
  constructor(private size: number) {
    if (size) this.free.push({start: 0, count: size});
  }
  take(count: number): number | null {
    // (A stand-in so plain that nothing is left of it.)
    if (!count) return 0;
    for (const [i, space] of this.free.entries()) {
      if (space.count < count) continue;
      const {start} = space;
      space.start += count;
      space.count -= count;
      if (!space.count) this.free.splice(i, 1);
      return start;
    }
    return null;
  }
  give(start: number, count: number) {
    if (!count) return;
    this.free.push({start, count});
    this.free.sort((a, b) => a.start - b.start);
    const joined: Space[] = [];
    for (const space of this.free) {
      const last = joined.at(-1);
      if (last && last.start + last.count === space.start) last.count += space.count;
      else joined.push(space);
    }
    this.free = joined;
  }
  grow(size: number) {
    this.give(this.size, size - this.size);
    this.size = size;
  }
  /** Room left in all, in one piece or in many. */
  get left(): number {
    return this.free.reduce((sum, s) => sum + s.count, 0);
  }
}
type Source = T.BufferAttribute | T.InterleavedBufferAttribute;
/** An attribute's values where they are missing from a geometry. */
const MISSING: Record<string, readonly number[]> = {feature: [0, 0, 0, 1]};
export class CraftPool extends T.Mesh<T.BufferGeometry, T.Material> {
  readonly isBatchedMesh = true;
  // The names three.js's renderer reads.
  _multiDrawInstances = null;
  _multiDrawStarts = new Int32Array(16);
  _multiDrawCounts = new Int32Array(16);
  _multiDrawCount = 0;
  _colorsTexture = null;
  // (Undefined, the renderer would look for another program at every draw.)
  readonly colorTexture = null;
  _matricesTexture: T.DataTexture;
  _indirectTexture: T.DataTexture;
  readonly items = new Set<PoolItem>();
  private readonly slots: number[] = [];
  private nextSlot = 0;
  private capacity = 64;
  private readonly vertices = new Ranges(0);
  private readonly indices = new Ranges(0);
  private room = {vertices: 0, indices: 0};
  private stale = true;
  /** Ranges and triangles it draws in a pass. */
  ranges = 0;
  triangles = 0;
  /** Counts the changes of what is drawn (not of places). */
  changes = 0;
  constructor(
    material: T.Material,
    readonly layout: readonly {name: string; size: number}[],
    /** Drawn into the shadow maps only; the others into the picture only. */
    readonly caster = false
  ) {
    super(new T.BufferGeometry(), material);
    this._matricesTexture = placeTexture(this.capacity);
    this._indirectTexture = slotTexture(16);
    // Its bounds change with every part that moves; what lies outside the picture is left out part by part.
    this.frustumCulled = false;
    this.castShadow = caster;
    this.receiveShadow = true;
  }
  /** Nothing is picked here: rays meet the parts' own meshes. */
  raycast() {}
  /** Makes room for more geometry in one step: call it with the sum before adding many. */
  reserve(vertices: number, indices: number) {
    const v = vertices - this.vertices.left,
      i = indices - this.indices.left;
    if (v > 0 || i > 0) this.grow(Math.max(0, v), Math.max(0, i));
  }
  private grow(vertices: number, indices: number) {
    const size = {
        vertices: this.room.vertices + (vertices && Math.ceil(vertices + 0.15 * this.room.vertices)),
        indices: this.room.indices + (indices && Math.ceil(indices + 0.15 * this.room.indices))
      },
      old = this.geometry,
      next = new T.BufferGeometry();
    for (const {name, size: width} of this.layout) {
      const packed = PACKED[name] === 'normal',
        array = packed ? new Int16Array(size.vertices * 4) : new Float32Array(size.vertices * width),
        before = old.attributes[name];
      if (before instanceof T.BufferAttribute) array.set(before.array);
      next.setAttribute(name, new T.BufferAttribute(array, packed ? 4 : width, packed));
    }
    const index = new Uint32Array(size.indices);
    if (old.index) index.set(old.index.array);
    next.setIndex(new T.BufferAttribute(index, 1));
    old.dispose();
    this.geometry = next;
    this.vertices.grow(size.vertices);
    this.indices.grow(size.indices);
    this.room = size;
    this.stale = true;
  }
  /** Copies a geometry in. It must be indexed; attributes the pool has and it lacks get their neutral values. */
  admit(geometry: T.BufferGeometry): PoolRange {
    const {index} = geometry,
      position = geometry.attributes.position,
      vertexCount = position.count,
      indexCount = index ? index.count : vertexCount;
    let vertexStart = this.vertices.take(vertexCount),
      indexStart = this.indices.take(indexCount);
    if (vertexStart === null || indexStart === null) {
      if (vertexStart !== null) this.vertices.give(vertexStart, vertexCount);
      if (indexStart !== null) this.indices.give(indexStart, indexCount);
      // Whatever lies in between is too small: a piece as large as this at the end.
      this.grow(vertexStart === null ? vertexCount : 0, indexStart === null ? indexCount : 0);
      vertexStart = this.vertices.take(vertexCount);
      indexStart = this.indices.take(indexCount);
      if (vertexStart === null || indexStart === null) throw Error('描画用の領域を確保できません');
    }
    for (const {name, size} of this.layout)
      this.write(name, size, geometry.attributes[name], vertexStart, vertexCount);
    const target = this.geometry.index;
    if (target) {
      const {array} = target;
      for (let i = 0; i < indexCount; i++) array[indexStart + i] = vertexStart + (index ? index.getX(i) : i);
      target.addUpdateRange(indexStart, indexCount);
      target.needsUpdate = true;
    }
    return {vertexStart, vertexCount, indexStart, indexCount};
  }
  private write(name: string, size: number, source: Source | undefined, start: number, count: number) {
    const target = this.geometry.attributes[name];
    if (!(target instanceof T.BufferAttribute)) return;
    const {array, itemSize} = target,
      packed = PACKED[name] === 'normal',
      missing = MISSING[name];
    if (source instanceof T.BufferAttribute && !packed && !source.normalized && source.itemSize === size)
      array.set(source.array.subarray(0, count * size), start * size);
    else if (source instanceof T.BufferAttribute && packed && !source.normalized) {
      // (Lane D: the normals of every skin; straight from array to array.)
      const from = source.array,
        step = source.itemSize;
      for (let i = 0; i < count; i++)
        for (let k = 0; k < size; k++)
          array[(start + i) * itemSize + k] = Math.round(from[i * step + k] * 32767);
    } else
      for (let i = 0; i < count; i++)
        for (let k = 0; k < size; k++) {
          const v = source ? source.getComponent(i, k) : (missing?.[k] ?? 0);
          array[(start + i) * itemSize + k] = packed ? Math.round(v * 32767) : v;
        }
    target.addUpdateRange(start * itemSize, count * itemSize);
    target.needsUpdate = true;
  }
  release(range: PoolRange) {
    this.vertices.give(range.vertexStart, range.vertexCount);
    this.indices.give(range.indexStart, range.indexCount);
  }
  /** A place for one mesh, with its rows of paint. */
  join(paint: Float32Array | null): PoolItem {
    let slot = this.slots.pop();
    if (slot === undefined) {
      slot = this.nextSlot++;
      if (slot >= this.capacity) {
        const old = this._matricesTexture,
          before = {capacity: this.capacity, data: floats(old)};
        this.capacity *= 2;
        this._matricesTexture = placeTexture(this.capacity);
        const data = floats(this._matricesTexture);
        for (let i = 0; i < before.capacity; i++) {
          data.set(before.data.subarray(i * 16, i * 16 + 16), i * 16);
          const [from, to] = [paintAt(before.capacity, i), paintAt(this.capacity, i)];
          data.set(before.data.subarray(from, from + PAINT_ROWS * 4), to);
        }
        old.dispose();
      }
    }
    const data = floats(this._matricesTexture),
      at = paintAt(this.capacity, slot);
    if (paint) data.set(paint, at);
    else {
      data.fill(0, at, at + PAINT_ROWS * 4);
      // (Clean: flown-look.ts.)
      data[at + FLOWN_ROW * 4 + 3] = 1;
    }
    this._matricesTexture.needsUpdate = true;
    const item: PoolItem = {slot, shown: null};
    this.items.add(item);
    return item;
  }
  /** Writes rows of a mesh anew, from row `first` on. */
  rewrite(item: PoolItem, first: number, rows: Float32Array) {
    floats(this._matricesTexture).set(rows, paintAt(this.capacity, item.slot) + first * 4);
    this._matricesTexture.needsUpdate = true;
  }
  leave(item: PoolItem) {
    if (!this.items.delete(item)) return;
    this.slots.push(item.slot);
    if (item.shown) this.stale = true;
  }
  show(item: PoolItem, shown: PoolRange | null) {
    if (item.shown === shown) return;
    item.shown = shown;
    this.stale = true;
  }
  /** Sets a mesh's place in the pool's axes; returns whether it moved. */
  place(item: PoolItem, m: T.Matrix4): boolean {
    const data = floats(this._matricesTexture),
      {elements} = m,
      at = item.slot * 16;
    let moved = false;
    for (let i = 0; i < 16 && !moved; i++) moved = Math.abs(data[at + i] - elements[i]) > 2e-6;
    if (!moved) return false;
    data.set(elements, at);
    this._matricesTexture.needsUpdate = true;
    return true;
  }
  /** Writes the list of ranges anew after a change. */
  settle() {
    if (!this.stale) return;
    this.stale = false;
    // (For whoever keeps a shadow map while nothing changes: what the pool draws is another picture now.)
    this.changes++;
    if (this._multiDrawStarts.length < this.items.size) {
      const size = Math.max(this.items.size, 2 * this._multiDrawStarts.length);
      this._multiDrawStarts = new Int32Array(size);
      this._multiDrawCounts = new Int32Array(size);
      this._indirectTexture.dispose();
      this._indirectTexture = slotTexture(size);
    }
    const {data} = this._indirectTexture.image;
    let n = 0,
      sum = 0;
    for (const {slot, shown} of this.items) {
      if (!shown) continue;
      // In bytes: the indices have four.
      this._multiDrawStarts[n] = shown.indexStart * 4;
      this._multiDrawCounts[n] = shown.indexCount;
      if (data) data[n] = slot;
      sum += shown.indexCount / 3;
      n++;
    }
    this._indirectTexture.needsUpdate = true;
    this.ranges = n;
    this.triangles = sum;
    this.visible = n > 0;
  }
  onBeforeRender = () => {
    this._multiDrawCount = this.caster ? 0 : this.ranges;
  };
  onBeforeShadow = () => {
    this._multiDrawCount = this.ranges;
  };
  dispose() {
    this.geometry.dispose();
    this._matricesTexture.dispose();
    this._indirectTexture.dispose();
  }
}
const floats = (texture: T.DataTexture): Float32Array => {
  const {data} = texture.image;
  if (!(data instanceof Float32Array)) throw Error('place texture');
  return data;
};
/** The matrices as three.js lays them (four texels each, in a square), and below them the rows of paint. */
function placeTexture(capacity: number): T.DataTexture {
  const width = squareOf(capacity),
    height = width + Math.ceil((capacity * PAINT_ROWS) / width);
  return new T.DataTexture(new Float32Array(width * height * 4), width, height, T.RGBAFormat, T.FloatType);
}
const squareOf = (capacity: number): number => Math.max(4, Math.ceil(Math.sqrt(capacity * 4) / 4) * 4);
/** Where (in floats) the rows of paint of a slot begin. */
const paintAt = (capacity: number, slot: number): number => (squareOf(capacity) ** 2 + slot * PAINT_ROWS) * 4;
function slotTexture(capacity: number): T.DataTexture {
  const size = Math.ceil(Math.sqrt(capacity));
  return new T.DataTexture(new Uint32Array(size * size), size, size, T.RedIntegerFormat, T.UnsignedIntType);
}
/**
 * The livery's rows of a mesh in the vertex shader, by the names of the attributes they are outside a pool (dress.ts).
 * To be put after `#include <batching_pars_vertex>`.
 */
export const POOLED_PAINT = /* glsl */ `
#ifdef USE_BATCHING
vec4 pooledPaint(int row) {
  int width = textureSize(batchingTexture, 0).x, at = int(getIndirectIndex(gl_DrawID)) * ${PAINT_ROWS} + row;
  return texelFetch(batchingTexture, ivec2(at % width, width + at / width), 0);
}
#define paintX pooledPaint(0)
#define paintY pooledPaint(1)
#define paintZ pooledPaint(2)
#define paintInfo pooledPaint(3)
#define paintStain pooledPaint(4)
#else
attribute vec4 paintX;
attribute vec4 paintY;
attribute vec4 paintZ;
attribute vec4 paintInfo;
attribute vec4 paintStain;
#endif
`;
