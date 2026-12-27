import * as T from 'three';
import {PLANET, center} from './planet.js';
import {WORLDS, satelliteById, type CelestialBodyId} from './bodies.js';
import {bodyState} from './celestial.js';
import {compileReady} from './compile-ready.js';
import {moonMaterial, surfaceMaterial, viewBody} from './flight-scenery.js';

// Inverse of projectTrackingPoint: screen right/up/toward camera to inertial.
export function mapViewVector(x: number, y: number, z: number, yaw: number, pitch: number): T.Vector3 {
  const yy = Math.cos(pitch) * y + Math.sin(pitch) * z,
    zz = -Math.sin(pitch) * y + Math.cos(pitch) * z;
  const east = Math.cos(yaw) * x - Math.sin(yaw) * zz,
    out = Math.sin(yaw) * x + Math.cos(yaw) * zz;
  return new T.Vector3(yy, out, east);
}
export type MapBodyKind = CelestialBodyId;
export interface MapBodyImage {
  canvas: HTMLCanvasElement;
  key: string | null;
}
// One small reusable WebGL context; the map's lines and picking remain Canvas.
// Surface colours reuse the flight materials, not an independent fictional map: they light themselves
// (sun, terminator, haze), so the scene holds no lights. The cloud layer is left out to keep the ground
// readable.
export class MapBodies {
  /** Bodies whose programs are there, and those whose are being made, one after the other. */
  private readonly there = new Set<MapBodyKind>();
  private readonly asked = new Set<MapBodyKind>();
  private making: Promise<unknown> = Promise.resolve();
  declare cache: Map<MapBodyKind, MapBodyImage>;
  declare camera: T.OrthographicCamera;
  declare materials: Map<MapBodyKind, T.MeshStandardMaterial>;
  declare mesh: T.Mesh<T.SphereGeometry, T.MeshStandardMaterial>;
  declare renderer: T.WebGLRenderer;
  declare scene: T.Scene;
  constructor() {
    this.renderer = new T.WebGLRenderer({alpha: true, antialias: true});
    this.renderer.setSize(512, 512);
    this.renderer.setClearColor(0, 0);
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.scene = new T.Scene();
    const r = PLANET.radius;
    this.camera = new T.OrthographicCamera(-r, r, r, -r, r * 0.1, r * 6);
    const planet = surfaceMaterial({tier: 'medium', clouds: false});
    this.materials = new Map<MapBodyKind, T.MeshStandardMaterial>([
      ['planet', planet],
      ...WORLDS.map((moon): [MapBodyKind, T.MeshStandardMaterial] => [
        moon.id,
        moonMaterial({tier: 'medium', moon})
      ])
    ]);
    this.mesh = new T.Mesh(new T.SphereGeometry(r, 96, 64), planet);
    this.mesh.position.copy(center);
    this.scene.add(this.mesh);
    this.cache = new Map();
  }
  /** Whether a body can be drawn without waiting for the driver; if not its program is begun, and `then` told of it. */
  ready(kind: MapBodyKind, then: () => void): boolean {
    if (this.there.has(kind)) return true;
    if (!this.asked.has(kind)) {
      this.asked.add(kind);
      const made = () => {
        this.there.add(kind);
        then();
      };
      this.making = this.making
        .then(() => {
          const material = this.materials.get(kind);
          if (!material || this.there.has(kind)) return undefined;
          this.mesh.material = material;
          return compileReady(this.renderer, this.scene, this.camera);
        })
        .then(made, made);
    }
    return false;
  }
  image(
    body: Pick<import('./celestial.js').CelestialBody, 'id'>,
    yaw: number,
    pitch: number,
    time: number
  ): HTMLCanvasElement {
    const kind: MapBodyKind = body.id,
      tick = Math.floor(time / 10),
      key = [yaw, pitch, tick, kind].join(':');
    let entry = this.cache.get(kind);
    if (entry?.key === key) return entry.canvas;
    if (!entry) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 512;
      entry = {canvas, key: null};
      this.cache.set(kind, entry);
    }
    // The Moon is drawn where it is, at its own size: its material works relative to the Moon's centre.
    const moon = satelliteById(kind),
      origin = moon ? bodyState(moon, tick * 10).position : center,
      radius = moon ? moon.radius : PLANET.radius,
      material = this.materials.get(kind);
    if (!material) throw Error('未知の天体です');
    this.mesh.material = material;
    this.mesh.position.copy(origin);
    this.mesh.scale.setScalar(radius / PLANET.radius);
    Object.assign(this.camera, {left: -radius, right: radius, top: radius, bottom: -radius});
    this.camera.near = radius * 0.1;
    this.camera.far = radius * 6;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(origin).addScaledVector(mapViewVector(0, 0, 1, yaw, pitch), radius * 3);
    this.camera.up.copy(mapViewVector(0, 1, 0, yaw, pitch));
    this.camera.lookAt(origin);
    viewBody(this.mesh.material, this.camera.position, tick * 10);
    this.camera.updateMatrixWorld();
    this.renderer.render(this.scene, this.camera);
    this.there.add(kind);
    const ctx = entry.canvas.getContext('2d');
    if (!ctx) throw Error('2D描画を初期化できません');
    ctx.clearRect(0, 0, 512, 512);
    ctx.drawImage(this.renderer.domElement, 0, 0);
    entry.key = key;
    return entry.canvas;
  }
}
