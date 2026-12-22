import * as T from 'three';
import {loadCampus} from './campus-scenery.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {CENTER_FACILITIES} from './center-facilities.js';
import {renderQuality, tierOverride, defaultTier, setContentTier} from './render-quality.js';
import {RenderPipeline, supportedTier, gameToneMapping} from './render-pipeline.js';
import {isTouchDevice} from './touch-device.js';
import {CenterScenery, FacilityGlow} from './center-scenery.js';
export type CenterFacilityId = keyof typeof CENTER_FACILITIES;
const isFacilityId = (id: unknown): id is CenterFacilityId =>
  typeof id === 'string' && id in CENTER_FACILITIES;
export class SpaceCenter {
  declare camera: T.PerspectiveCamera;
  declare canvas: HTMLCanvasElement;
  declare controls: OrbitControls;
  declare facilities: Map<string | null, T.Object3D>;
  declare focused: string | null;
  declare glow: FacilityGlow;
  declare highlighted: string | null;
  declare hovered: string | null;
  declare model: T.Group | null;
  /** True once the player has turned or zoomed the view: the opening pose is no longer re-fitted. */
  declare moved: boolean;
  declare onHighlight: (id: string | null) => void;
  declare onSelect: (id: string) => void;
  declare pipeline: RenderPipeline;
  declare pointer: T.Vector2;
  declare ray: T.Raycaster;
  declare renderer: T.WebGLRenderer;
  declare scene: T.Scene;
  declare scenery: CenterScenery;
  declare selection: T.Box3Helper;
  constructor(
    canvas: HTMLCanvasElement,
    onSelect: (id: string) => void,
    onHighlight: (id: string | null) => void = () => {}
  ) {
    this.onHighlight = onHighlight;
    this.hovered = null;
    this.focused = null;
    this.highlighted = null;
    this.facilities = new Map<string | null, T.Object3D>();
    this.canvas = canvas;
    this.onSelect = onSelect;
    const touch = isTouchDevice(),
      tier = supportedTier(tierOverride(location.search) ?? defaultTier(touch)),
      quality = renderQuality(touch, devicePixelRatio, 'center', tier);
    setContentTier(tier);
    this.renderer = new T.WebGLRenderer({canvas, antialias: quality.antialias});
    this.renderer.setPixelRatio(quality.pixelRatio);
    this.renderer.toneMapping = gameToneMapping(location.search, tier);
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = quality.shadowType === 'pcf' ? T.PCFShadowMap : T.PCFSoftShadowMap;
    this.pipeline = new RenderPipeline(this.renderer, quality);
    // The campus is seen from hundreds of metres: occlusion at the scale of buildings, not of parts.
    Object.assign(this.pipeline, {aoRadius: 5, aoRadiusRef: 400, aoDistance: 3000});
    this.scene = new T.Scene();
    // Sky dome, sun, terrain, sea and haze come from the scenery; far enough to hold its horizon.
    this.scenery = new CenterScenery(this.scene, this.renderer, quality);
    this.camera = new T.PerspectiveCamera(41, 1, 4, 60000);
    this.controls = new OrbitControls(this.camera, canvas);
    this.moved = false;
    this.controls.addEventListener('start', () => (this.moved = true));
    this.pose();
    this.controls.enablePan = false;
    this.controls.minDistance = 180;
    this.controls.maxDistance = 800;
    this.controls.minPolarAngle = 0.2;
    // Low enough to bring the horizon and the sky into view, high enough to stay clear of the hills.
    this.controls.maxPolarAngle = 1.4;
    this.controls.update();
    canvas.title = '施設をクリック · ドラッグで視点回転 · ホイールで拡大縮小';
    this.ray = new T.Raycaster();
    this.pointer = new T.Vector2();
    this.model = null;
    this.selection = new T.Box3Helper(new T.Box3(), 0xffb16c);
    this.selection.visible = false;
    // The helper only holds the highlighted bounds (it is not in the scene): the glow draws them.
    this.glow = new FacilityGlow(this.scene);
    let origin: [number, number] | null = null,
      dragged = false;
    canvas.addEventListener('pointerdown', e => {
      origin = [e.clientX, e.clientY];
      dragged = false;
    });
    canvas.addEventListener('pointermove', e => {
      if (origin && e.buttons && Math.hypot(e.clientX - origin[0], e.clientY - origin[1]) > 5) dragged = true;
      const facility = this.hit(e);
      canvas.style.cursor = facility ? 'pointer' : 'grab';
      this.pointFacility(facility?.userData.facility || null);
    });
    canvas.addEventListener('pointerleave', () => this.pointFacility(null));
    canvas.addEventListener('click', e => {
      if (dragged) return;
      const facility = this.hit(e);
      if (facility) onSelect(facility.userData.facility);
    });
    canvas.addEventListener('focus', () => this.focusFacility(this.focused || 'vab'));
    canvas.addEventListener('blur', () => this.focusFacility(null));
    canvas.addEventListener('keydown', e => {
      const ids = Object.keys(CENTER_FACILITIES);
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        const current = Math.max(0, this.highlighted === null ? -1 : ids.indexOf(this.highlighted));
        let next =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? ids.length - 1
              : (current + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1) + ids.length) % ids.length;
        this.hovered = null;
        this.focusFacility(ids[next]);
      } else if (['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        if (!e.repeat && this.highlighted) onSelect(this.highlighted);
      }
    });
    if (document.activeElement === canvas) this.focusFacility('vab');
    new ResizeObserver(() => this.resize()).observe(canvas);
  }
  async load() {
    this.model = await loadCampus();
    this.model.traverse(o => {
      const facility: unknown = o.userData.facility;
      if (isFacilityId(facility)) this.facilities.set(facility, o);
    });
    this.scenery.dress(this.model);
    this.scene.add(this.model);
    this.refreshHighlight();
    this.resize();
  }
  pointFacility(id: string | null) {
    this.hovered = isFacilityId(id) ? id : null;
    this.refreshHighlight();
  }
  focusFacility(id: string | null) {
    this.focused = isFacilityId(id) ? id : null;
    this.refreshHighlight();
  }
  refreshHighlight() {
    const id = this.hovered || this.focused,
      object = this.facilities.get(id);
    this.selection.visible = !!object;
    if (object) this.selection.box.setFromObject(object);
    this.glow.show(object ? this.selection.box : null);
    if (id !== this.highlighted) {
      this.highlighted = id;
      this.onHighlight(id);
    }
  }
  hit(event: MouseEvent): T.Object3D | null {
    if (!this.model) return null;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      (-(event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.ray.setFromCamera(this.pointer, this.camera);
    const hit = this.ray.intersectObject(this.model, true)[0];
    for (let o: T.Object3D | null | undefined = hit?.object; o; o = o.parent)
      if (o.userData.facility) return o;
    return null;
  }
  /**
   * The opening view: from the south-east at 13 degrees, aimed at the middle of the built-up ground, as
   * close as still shows the campus from the runway to the launch pad across the frame's width (180 m
   * either side); an upright phone, too narrow for that, backs off as far as the zoom range allows.
   */
  pose() {
    const half = Math.atan(Math.tan(T.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect),
      distance = T.MathUtils.clamp(205 / Math.tan(half), 400, 760),
      elevation = T.MathUtils.degToRad(13),
      azimuth = T.MathUtils.degToRad(42.5);
    this.controls.target.set(-6, 10, 14);
    this.camera.position
      .set(
        Math.sin(azimuth) * Math.cos(elevation),
        Math.sin(elevation),
        Math.cos(azimuth) * Math.cos(elevation)
      )
      .multiplyScalar(distance)
      .add(this.controls.target);
    this.controls.update();
  }
  resize() {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this.moved) this.pose();
  }
  render() {
    const seconds = performance.now() / 1000;
    this.scenery.update(this.camera, seconds);
    this.glow.update(seconds);
    this.pipeline.render(this.scene, this.camera);
  }
}
