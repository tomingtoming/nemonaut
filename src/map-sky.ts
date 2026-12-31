// The sky as the game's maps show it: the stars, the bodies with their air and their named places, the orbits they go
// round on, the path of a craft with what lies behind a body or in the air, and the names, clear of each other. One
// MapSky is one picture. It knows nothing of a flight: the orbit map (flight-map.ts) draws the craft in control, its
// plans and targets over it, the tracking station (station-map.ts) all craft of the parked world. The bodies' pictures
// come from map-bodies.ts, whose WebGL context is made when the first one is drawn.
import * as T from 'three';
import {
  BODIES,
  PLANETS,
  PRIMARY,
  SUN,
  WORLDS,
  orbitShape,
  satelliteById,
  type OrbitingBody
} from './bodies.js';
import {bodyState, type CelestialBody, type OrbitState} from './celestial.js';
import {center} from './planet.js';
import {MapBodies} from './map-bodies.js';
import {placeLabels, type MapLabel, type MapRect, type PlacedLabel} from './map-labels.js';
import {altitudeText} from './map-rows.js';
import {NAMED_PLACES, hasPlaces} from './named-places.js';
import {pointPosition} from './surface-point.js';
import {projectTrackingPoint} from './tracking-orbits.js';
/** The default view. */
export const YAW = 0.5,
  PITCH = 0.55;
/** Orbit fields mapConic draws from. */
export type MapConicOrbit = Pick<
  OrbitState,
  'normal' | 'p' | 'eccentricity' | 'evec' | 'r' | 'body' | 'center'
>;
/** Points of the conic every half degree, null where it is not drawn; `take` supplies the vectors to fill. */
export function mapConic(
  o: MapConicOrbit,
  limit: number,
  take: () => T.Vector3 = () => new T.Vector3()
): (T.Vector3 | null)[] {
  if (o.normal.lengthSq() < 0.5 || o.p < 1) return [];
  const x = o.eccentricity > 1e-7 ? o.evec.clone().normalize() : o.r.clone().normalize(),
    y = o.normal.clone().cross(x).normalize(),
    points: (T.Vector3 | null)[] = [];
  for (let i = 0; i <= 720; i++) {
    const a = (i * Math.PI) / 360,
      den = 1 + o.eccentricity * Math.cos(a),
      r = o.p / den;
    points.push(
      den > 0 && r >= o.body.radius && r <= Math.min(limit, o.body.sphereOfInfluence ?? Infinity)
        ? take()
            .copy(x)
            .multiplyScalar(r * Math.cos(a))
            .addScaledVector(y, r * Math.sin(a))
            .add(o.center)
        : null
    );
  }
  return points;
}
/** The discs of the Sun and of the home planet where they are too small for a picture. */
const SUN_DISC: readonly [string, string] = ['#fff6d8', '#ffce66'],
  HOME_DISC: readonly [string, string] = ['#628c83', '#274c63'];
/** The named places of a body are written on it from this radius on (px). */
const PLACES_FROM = 70,
  PLACE_COLOR = '#e3c3ab';
/** The part of an orbit that runs through the air. */
export const AIR_COLOR = '#ff5d4d';
/** What is the target, a craft or a world. */
export const TARGET_COLOR = '#ee95e8';
/** From this extent (m) on the map shows the Sun and the planets' orbits: nearer, its disc is only in the way. */
export const SOLAR = 1e9;
/** An open orbit is drawn out to here (m), where its body has no edge of its own. */
export const FARTHEST = 4e11;
/** The ellipse a body goes round on, from its parent's centre: the same at all times. */
const moonOrbits = new Map<string, T.Vector3[]>();
function moonOrbit(moon: OrbitingBody): T.Vector3[] {
  let points = moonOrbits.get(moon.id);
  if (!points) {
    const {period} = orbitShape(moon);
    points = Array.from({length: 361}, (_, i) => {
      const time = (period * i) / 360;
      return bodyState(moon, time).position.sub(bodyState({id: moon.parent}, time).position);
    });
    moonOrbits.set(moon.id, points);
  }
  return points;
}
export interface MapFocusHit {
  x: number;
  y: number;
  radius: number;
  focus: string;
}
export interface MapOrbitHit {
  x: number;
  y: number;
  point: T.Vector3;
  /** Its place along the drawn orbit: neighbours are half a degree apart. */
  index: number;
  /** Behind a body: drawn faint, and picked only where nothing in front is as near. */
  hidden: boolean;
  /** The orbit it lies on: 0 the one being flown, k the one plan k stands on or would. */
  track: number;
}
/** What says how a line on the map looks and what it means: colour, style, words. */
export type LegendLine = [color: string, style: string, words: string];
/** How the sky is looked at: the canvas, its middle, px a metre, and the point of the world in the middle. */
export interface SkyView {
  w: number;
  h: number;
  cx: number;
  cy: number;
  scale: number;
  /** Half of what the free part of the canvas shows (m). */
  size: number;
  yaw: number;
  pitch: number;
  time: number;
  origin: T.Vector3;
}
/** The pictures of the bodies; null where there is no WebGL for them. */
export type BodyImages = () => MapBodies | null;
let bodyRenderer: MapBodies | null | undefined;
/**
 * The one maker of them for all maps, made when a body is first drawn on one: its WebGL context and surface materials
 * (which need the noise volumes) do not belong in start-up. null: it could not be made.
 */
export const bodyImages: BodyImages = () => {
  if (bodyRenderer === undefined)
    try {
      bodyRenderer = new MapBodies();
    } catch (error) {
      bodyRenderer = null;
      console.warn('Map surface renderer unavailable', error);
    }
  return bodyRenderer;
};
/** How a path is drawn beside its colour. */
export interface PathLook {
  /** A press on it means this orbit (MapOrbitHit.track). */
  pick?: number | null;
  /** An orbit's body and centre: what runs below the top of its air is drawn in a warning colour. */
  air?: Pick<MapConicOrbit, 'body' | 'center'> | null;
  alpha?: number;
}
export class MapSky {
  /** It shows the Sun and the planets' orbits. */
  readonly solar: boolean;
  readonly bodies: readonly (readonly [CelestialBody, T.Vector3])[];
  /** Kinds of line on the map now that a legend must explain. */
  inAir = false;
  behind = false;
  /** Where a double press finds what to centre on, and the points of the orbits that can be pressed. */
  readonly focusHits: MapFocusHit[] = [];
  readonly orbitHits: MapOrbitHit[] = [];
  // Labels are asked for while the markers are drawn and placed together at the end, in the order of their ranks.
  private readonly wanted: (MapLabel & {lines: string[]; color: string; rank: number})[] = [];
  // What hides a path point: each body's projected centre, depth and squared radius, once per picture.
  private readonly discs: {bx: number; by: number; bz: number; rr: number}[];
  private readonly depth: number;
  /** Clears the canvas. `at`: where each body is; `middle`: what lies farther than this is drawn thinner. */
  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly view: SkyView,
    private readonly at: ReadonlyMap<string, T.Vector3>,
    middle: T.Vector3
  ) {
    const {w, h, scale, size} = view;
    ctx.fillStyle = '#03070e';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 180; i++) {
      ctx.fillStyle = i % 7 ? '#586574' : '#bac3cf';
      ctx.fillRect((((i * 7919) % 1009) / 1009) * w, (((i * 3571) % 997) / 997) * h, i % 7 ? 1 : 1.5, 1);
    }
    this.solar = size > SOLAR;
    this.bodies = BODIES.filter(b => this.solar || b !== SUN).map(b => [b, this.place(b.id)] as const);
    this.discs = this.bodies.map(([b, p]) => {
      const [bx, by, bz] = this.project(p),
        r = b.radius * scale;
      return {bx, by, bz, rr: r * r};
    });
    this.depth = this.project(middle)[2];
  }
  private place(id: string): T.Vector3 {
    return this.at.get(id) ?? center;
  }
  /** Screen x and y, and the depth toward the viewer (m). */
  readonly project = (v: T.Vector3): [number, number, number] => {
    const {origin, yaw, pitch, cx, cy, scale} = this.view,
      p = projectTrackingPoint(v.clone().sub(origin).toArray(), yaw, pitch);
    return [cx + p[0] * scale, cy - p[1] * scale, p[2]];
  };
  /** Whether a body stands before this point. */
  readonly hidden = (v: T.Vector3): boolean => {
    const [x, y, z] = this.project(v);
    return this.discs.some(d => z < d.bz && (x - d.bx) ** 2 + (y - d.by) ** 2 < d.rr);
  };
  /**
   * A path in space. What passes behind a body goes on as a faint broken line; the far side is thinner
   * than the near one. With `air`, an orbit's body and centre: what really runs below the top of its
   * atmosphere is drawn in a warning colour. The haze around the body is only its outline on screen, so
   * a tilted orbit crosses it at any height.
   */
  readonly path = (
    points: readonly (T.Vector3 | null)[],
    color: string,
    dashed: boolean | 'dotted' | readonly number[] = false,
    {pick = null, air = null, alpha = 1}: PathLook = {}
  ): void => {
    const {ctx, discs, depth, orbitHits} = this,
      {origin, yaw, pitch, cx, cy, scale} = this.view,
      // The same arithmetic as project(), without its temporaries.
      cosYaw = Math.cos(yaw),
      sinYaw = Math.sin(yaw),
      cosPitch = Math.cos(pitch),
      sinPitch = Math.sin(pitch),
      top = air?.body.atmosphereTop ? air.body.radius + air.body.atmosphereTop : 0,
      // Runs of points of one look: [x, y, x, y, …], by look (1 hidden, 2 far, 4 in the air).
      runs = new Map<number, number[][]>();
    let look = -1,
      run: number[] = [];
    for (const [index, v] of points.entries()) {
      if (!v) {
        look = -1;
        continue;
      }
      const dy = v.x - origin.x,
        dz = v.y - origin.y,
        dx = v.z - origin.z,
        xx = cosYaw * dx + sinYaw * dz,
        zz = -sinYaw * dx + cosYaw * dz,
        x = cx + xx * scale,
        y = cy - (cosPitch * dy - sinPitch * zz) * scale,
        z = sinPitch * dy + cosPitch * zz,
        hidden = discs.some(d => z < d.bz && (x - d.bx) ** 2 + (y - d.by) ** 2 < d.rr),
        low = top > 0 && air !== null && v.distanceToSquared(air.center) < top * top,
        next = (hidden ? 1 : z < depth ? 2 : 0) + (low ? 4 : 0);
      if (pick !== null) orbitHits.push({x, y, point: v, index, hidden, track: pick});
      if (next !== look) {
        // Where the look changes the new run starts at the end of the last one.
        run = look < 0 ? [] : run.slice(-2);
        runs.set(next, [...(runs.get(next) ?? []), run]);
        look = next;
      }
      run.push(x, y);
    }
    for (const [key, parts] of runs) {
      const hidden = !!(key & 1),
        low = !!(key & 4);
      this.inAir ||= low;
      this.behind ||= hidden;
      ctx.strokeStyle = low ? AIR_COLOR : color;
      ctx.globalAlpha = (hidden ? 0.65 : 1) * alpha;
      ctx.lineWidth = (hidden || key & 2 ? 1.25 : 2) + (low ? 1 : 0);
      ctx.setLineDash(
        hidden || dashed === 'dotted'
          ? [2, 5]
          : typeof dashed === 'object'
            ? [...dashed]
            : dashed
              ? [7, 5]
              : []
      );
      ctx.beginPath();
      for (const p of parts)
        for (let i = 0; i < p.length; i += 2)
          if (i) ctx.lineTo(p[i] ?? 0, p[i + 1] ?? 0);
          else ctx.moveTo(p[0] ?? 0, p[1] ?? 0);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
  };
  /** Asks for a text beside the marker at (x, y), toward (dx, dy); the lowest `rank` finds its place first. */
  readonly want = (
    key: string,
    x: number,
    y: number,
    text: string,
    color: string,
    dx: number,
    dy: number,
    rank = 5
  ): void => {
    const {ctx} = this,
      rows = text.split('\n');
    ctx.font = 'bold 12px sans-serif';
    this.wanted.push({
      key,
      x,
      y,
      dx,
      dy,
      w: Math.max(...rows.map(t => ctx.measureText(t).width)) + 6,
      h: rows.length * 15 + 2,
      lines: rows,
      color,
      rank
    });
  };
  /**
   * The bodies, the farthest first, each with its air, its name and its named places; their lines go into `legend`.
   * One that is not `ready` is a plain ball for now.
   */
  drawBodies(
    images: BodyImages,
    legend: LegendLine[] = [],
    ready: (b: CelestialBody) => boolean = () => true,
    /** The one that is the target. */
    aimed: {readonly id: string} | null = null
  ): void {
    const {ctx, project, want, focusHits} = this,
      {w, h, scale, yaw, pitch, time} = this.view;
    for (const [b, pos] of [...this.bodies].sort((a, b) => project(a[1])[2] - project(b[1])[2])) {
      const [x, y] = project(pos),
        r = b.radius * scale;
      focusHits.push({x, y, radius: Math.max(12, r), focus: b.id});
      if (x + r < 0 || y + r < 0 || x - r > w || y - r > h) continue;
      const surface = r >= 3 && b !== SUN && ready(b) ? images() : null;
      if (surface) {
        ctx.drawImage(surface.image(b, yaw, pitch, time), x - r, y - r, r * 2, r * 2);
      } else {
        const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.4, 0, x, y, Math.max(1, r));
        const [lit, limb] = satelliteById(b.id)?.surface.disc ?? (b === SUN ? SUN_DISC : HOME_DISC);
        g.addColorStop(0, lit);
        g.addColorStop(0.65, limb);
        g.addColorStop(1, b === SUN ? limb : '#0a1726');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(b === SUN ? 5 : 2, r), 0, Math.PI * 2);
        ctx.fill();
      }
      if (b.atmosphereTop) {
        // The air as a haze on the limb, thinning out to nothing at its top: a sphere seen from outside. No
        // edge: a line there is taken for a limit that an orbit crossing it on screen has passed.
        const depth = (r * b.atmosphereTop) / b.radius,
          inner = Math.max(0, r - depth * 1.2),
          tint = satelliteById(b.id)?.surface.haze ?? '#6db4e0',
          haze = ctx.createRadialGradient(x, y, inner, x, y, r + depth);
        haze.addColorStop(0, tint + '00');
        haze.addColorStop((r - inner) / (r + depth - inner), tint + '6e');
        haze.addColorStop((r + depth * 0.35 - inner) / (r + depth - inner), tint + '2c');
        haze.addColorStop(1, tint + '00');
        ctx.fillStyle = haze;
        ctx.beginPath();
        ctx.arc(x, y, r + depth, 0, Math.PI * 2);
        ctx.arc(x, y, inner, 0, Math.PI * 2, true);
        ctx.fill();
        if (depth > 2)
          legend.push([
            b.id === PRIMARY.id ? '#5ea9d870' : tint + '70',
            'band',
            b.name + 'の大気（高度 ' + altitudeText(b.atmosphereTop) + 'まで）'
          ]);
      }
      // Seen from so far that a moon stands in its planet, the planet's name is enough.
      const target = b.id === aimed?.id;
      if (target) {
        ctx.strokeStyle = TARGET_COLOR;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(7, r + 4), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (target || (satelliteById(b.id)?.orbitRadius ?? Infinity) * scale > 12)
        want(
          'body:' + b.id,
          x,
          y + Math.max(2, r) + (target ? 9 : 4),
          (target ? '◎ ' : '') + b.name,
          target ? TARGET_COLOR : '#bdc8d5',
          0,
          1
        );
      // The named places on the side one sees, once the ball is large enough to have room for them.
      if (hasPlaces(b.id) && r > PLACES_FROM) {
        const middle = project(pos)[2];
        for (const place of NAMED_PLACES.filter(p => p.landing.body === b.id))
          for (const [i, label] of place.labels.entries()) {
            const [px, py, depth] = project(pointPosition(label, time));
            if (depth <= middle || px < 4 || py < 4 || px > w - 4 || py > h - 4) continue;
            ctx.fillStyle = PLACE_COLOR;
            ctx.beginPath();
            ctx.arc(px, py, 2, 0, Math.PI * 2);
            ctx.fill();
            want('place:' + place.id + i, px, py, place.name, PLACE_COLOR, 0, -1, 7);
          }
      }
    }
  }
  /**
   * The orbits of the moons, which it returns, and seen from far away those of the planets. `clear`: the body that is
   * looked at; no line runs across its face.
   */
  drawRounds(clear: string | null = null): readonly OrbitingBody[] {
    const {ctx, project} = this,
      {scale, w, h} = this.view,
      face = this.bodies.find(([b]) => b.id === clear),
      // (No orbit of a moon is drawn that would be a dot.)
      moons = WORLDS.filter(s => s.parent !== SUN.id && s.orbitRadius * scale > 6);
    ctx.save();
    if (face) {
      const [x, y] = project(face[1]);
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.arc(x, y, face[0].radius * scale + 6, 0, Math.PI * 2);
      ctx.clip('evenodd');
    }
    for (const s of [...(this.solar ? PLANETS : []), ...moons]) {
      const about = this.place(s.parent);
      this.path(
        moonOrbit(s).map(p => p.clone().add(about)),
        '#49515c'
      );
    }
    ctx.restore();
    return moons;
  }
  /** Writes the texts, clear of each other, of the markers and of `obstacles`; returns where they stand. */
  drawTexts(obstacles: readonly MapRect[], edges: MapRect, memory: Map<string, number>): PlacedLabel[] {
    const {ctx, wanted} = this;
    wanted.sort((a, b) => a.rank - b.rank);
    const texts = new Map(wanted.map(l => [l.key, l])),
      placed = placeLabels(wanted, obstacles, edges, memory);
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    for (const box of placed) {
      const label = texts.get(box.key);
      if (!label) continue;
      const middle = (box.left + box.right) / 2;
      if (box.leader) {
        ctx.strokeStyle = label.color + '99';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(label.x, label.y);
        ctx.lineTo(
          Math.max(box.left, Math.min(box.right, label.x)),
          Math.max(box.top, Math.min(box.bottom, label.y))
        );
        ctx.stroke();
      }
      ctx.fillStyle = '#03070eb8';
      ctx.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
      ctx.fillStyle = label.color;
      for (const [i, line] of label.lines.entries()) ctx.fillText(line, middle, box.top + 13 + i * 15);
    }
    return placed;
  }
}
