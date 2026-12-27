// The map of the tracking station: the sky of the orbit map (map-sky.ts) with every craft of the parked world on its true
// orbit, and handled like it: drag, wheel, pinch, a double press on a body or craft, the held arrow keys, Tab round them
// all. Time stands still here, so an orbit is worked out once. No import-time side effects.
import * as T from 'three';
import {BODIES, PLANETS, PRIMARY, SATELLITES, SUN, bodyById, isBodyId, orbitShape} from './bodies.js';
import {bodyState, type OrbitState} from './celestial.js';
import {MAP_KEYS, isCameraKey, mapViewByKeys} from './camera-up.js';
import {bodiesFrom, craftStop, OWN} from './map-round.js';
import {altitudeText, untilText} from './map-rows.js';
import {cycleSelection, isDrag, pickVessels} from './map-select.js';
import {anglesFrom, openOrbitView} from './map-site.js';
import {apsisPlan} from './orbit-plan.js';
import {FARTHEST, MapSky, PITCH, YAW, bodyImages, mapConic, type MapFocusHit} from './map-sky.js';
import type {MapRect} from './map-labels.js';
import {projectTrackingPoint} from './tracking-orbits.js';
import {clampExtent, DoubleTap, hitRadius, Pinch} from './touch-map.js';

/** A craft as the map needs it. */
export interface MapCraft {
  id: string;
  name: string;
  color: string;
  position: T.Vector3;
  orbit: OrbitState;
  /** It stands or lies somewhere: no orbit is drawn. */
  still: boolean;
  /** Debris: a dot without a name, and no stop for Tab. */
  small: boolean;
  /** Not in the list as it is filtered and folded now: debris is a faint dot, any other is left out. */
  aside: boolean;
}
export interface StationMapHooks {
  /** A craft was pressed; several where they lie on each other, at this point of the map. null: nothing was. */
  onPick(ids: readonly string[], at: {x: number; y: number}): void;
  /** What stands over the map: no name goes under it (px of the map). */
  covered(): MapRect[];
  /** How far down the tools at its upper edge reach (px). */
  above(): number;
}
export interface StationMap {
  /** Other craft, or other names and colours. */
  show(craft: readonly MapCraft[], time: number): void;
  /** Marks a craft; `centre`: and puts it in the middle, with all of its orbit in sight. */
  select(id: string | null, centre?: boolean): void;
  /** Puts a body in the middle with the orbits round it; 'system': home and all its moons. */
  look(at: string): void;
  /** Tab: the next body or craft, or the one before; its key ('vessel:' and the id, or a body's id). */
  round(step: 1 | -1): string;
  /** Larger or smaller by one step. */
  zoom(step: 1 | -1): void;
  key(code: string, down: boolean): void;
  releaseKeys(): void;
  draw(): void;
  /** What is in the middle: a body's id, 'system' or 'vessel:' and the id. */
  readonly focus: string;
}
/** How long a glide to another view takes (ms). */
const GLIDE = 380,
  /** Marks nearer to each other than this (px) are one, with one name. */
  TOGETHER = 13,
  /** A body smaller than this (px) is a dot: what is there is told by number. */
  DOT = 7,
  /** Of more pieces of debris than this only the places are shown. */
  MANY = 12;
const SELECTED = '#ffe27a',
  DEBRIS = '#71808a';
interface View {
  yaw: number;
  pitch: number;
  extent: number;
  origin: T.Vector3;
}
export function mountStationMap(canvas: HTMLCanvasElement, hooks: StationMapHooks): StationMap {
  const context = canvas.getContext('2d');
  if (!context) throw Error('2D描画を初期化できません');
  const ctx = context,
    paths = new Map<string, (T.Vector3 | null)[]>(),
    memory = new Map<string, number>(),
    pinch = new Pinch(),
    doubleTap = new DoubleTap(),
    held = new Set<string>();
  let craft: readonly MapCraft[] = [],
    time = 0,
    at = new Map<string, T.Vector3>(),
    focus: string = PRIMARY.id,
    selected: string | null = null,
    hover: string | null = null,
    view: View = {yaw: YAW, pitch: PITCH, extent: PRIMARY.radius * 3, origin: new T.Vector3()},
    /** How the player has turned the map: it is left only to show a craft behind its body, and come back to. */
    turned = {yaw: YAW, pitch: PITCH},
    glide: {from: View; to: View; start: number} | null = null,
    drag: {x: number; y: number; x0: number; y0: number; moved: boolean; type: string} | null = null,
    markers: {id: string; x: number; y: number}[] = [],
    focusHits: readonly MapFocusHit[] = [],
    asked = false,
    stepped = 0,
    lastPointer = '';
  const place = (id: string) => at.get(id) ?? new T.Vector3(),
    find = (id: string | null) => craft.find(c => c.id === id),
    pathOf = (c: MapCraft) => {
      let points = paths.get(c.id);
      if (!points) paths.set(c.id, (points = c.still ? [] : mapConic(c.orbit, FARTHEST)));
      return points;
    };
  /** One picture for all that asks for it before the next frame. */
  const draw = () => {
    if (asked) return;
    asked = true;
    requestAnimationFrame(now => {
      asked = false;
      paint(now);
    });
  };
  /** Goes to another view, gliding there unless the player wants no motion. */
  const go = (to: View) => {
    const still = matchMedia('(prefers-reduced-motion:reduce)').matches || !canvas.clientWidth;
    // (The short way round.)
    const turns = Math.round((to.yaw - view.yaw) / (2 * Math.PI)) * 2 * Math.PI;
    to.yaw -= turns;
    glide = still ? null : {from: {...view, origin: view.origin.clone()}, to, start: performance.now()};
    if (still) view = to;
    draw();
  };
  const between = (now: number) => {
    if (!glide) return;
    const {from, to, start} = glide,
      part = Math.min(1, Math.max(0, (now - start) / GLIDE)),
      eased = part * part * (3 - 2 * part);
    view = {
      yaw: from.yaw + (to.yaw - from.yaw) * eased,
      pitch: from.pitch + (to.pitch - from.pitch) * eased,
      extent: from.extent * (to.extent / from.extent) ** eased,
      origin: from.origin.clone().lerp(to.origin, eased)
    };
    if (part === 1) glide = null;
    else draw();
  };
  /** Half of what has to be seen round `middle` for all of these points (m). */
  const reach = (middle: T.Vector3, points: readonly (T.Vector3 | null)[]) =>
    points.reduce((far, p) => (p ? Math.max(far, p.distanceTo(middle)) : far), 0) * 1.12;
  /** The view of a body with the orbits round it, of the whole or of a craft. */
  const viewOf = (key: string): View => {
    const now = turned,
      c = craft.find(v => craftStop(v.id) === key);
    if (c) {
      const body = c.orbit.body,
        origin = c.position.clone(),
        up = origin.clone().sub(place(body.id));
      if (c.still) return {...anglesFrom(up.normalize()), extent: body.radius * 1.35, origin};
      const extent = clampExtent(Math.max(body.radius * 0.6, reach(origin, pathOf(c)))),
        // The map is turned to a craft only when that is behind its body.
        behind = ({yaw, pitch}: {yaw: number; pitch: number}) => {
          const [right, high, near] = projectTrackingPoint(up.toArray(), yaw, pitch);
          return near < 0 && Math.hypot(right, high) < body.radius;
        };
      // Tilted where its orbit would be a line.
      const tilted = openOrbitView(c.orbit.normal, now, now.yaw, now.pitch);
      if (!behind(tilted)) return {...tilted, extent, origin};
      // Round to its side, as steeply as the map is seen now if it shows there.
      const side = anglesFrom(up.clone().normalize()),
        round = {yaw: side.yaw, pitch: now.pitch},
        open = openOrbitView(c.orbit.normal, round, side.yaw, side.pitch);
      return {...(behind(open) ? side : open), extent, origin};
    }
    if (key === 'system')
      return {
        ...now,
        extent: Math.max(...SATELLITES.map(s => s.orbitRadius)) * 1.2,
        origin: place(PRIMARY.id).clone()
      };
    const body = bodyById(isBodyId(key) ? key : PRIMARY.id),
      origin = place(body.id).clone();
    if (body === SUN) return {...now, extent: orbitShape(PLANETS[PLANETS.length - 1]).farthest * 1.1, origin};
    // All orbits there that stay near; one that goes far out is seen by itself.
    const near = craft
      .filter(v => !v.small && !v.still && v.orbit.bodyId === body.id)
      .map(v => reach(origin, pathOf(v)))
      .filter(r => r < body.radius * 14);
    return {...now, extent: clampExtent(Math.max(body.radius * 1.5, ...near)), origin};
  };
  const frame = (v: View) => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      // On a small map the row of tools takes its share of the height.
      top = h < 460 ? hooks.above() : 0;
    return {
      w,
      h,
      cx: w / 2,
      cy: (h + top) / 2,
      scale: (Math.min(w, h - top) * 0.46) / v.extent,
      size: v.extent,
      yaw: v.yaw,
      pitch: v.pitch,
      time,
      origin: v.origin
    };
  };
  function paint(now: number) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    between(now);
    turnByKeys(now);
    // As sharp as the screen, up to twice.
    const sharp = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * sharp) || canvas.height !== Math.round(h * sharp)) {
      canvas.width = Math.round(w * sharp);
      canvas.height = Math.round(h * sharp);
    }
    ctx.setTransform(sharp, 0, 0, sharp, 0, 0);
    const chosen = find(selected),
      middle = chosen ? place(chosen.orbit.bodyId) : view.origin,
      seen = frame(view),
      sky = new MapSky(ctx, seen, at, middle),
      {project, path, want} = sky;
    sky.drawBodies(bodyImages, [], b => bodyImages()?.ready(b.id, draw) ?? true);
    ({focusHits} = sky);
    sky.drawRounds(
      isBodyId(focus) ? focus : (craft.find(c => craftStop(c.id) === focus)?.orbit.bodyId ?? null)
    );
    const shown = craft.filter(c => !c.aside || c.small || c.id === selected);
    // (The orbits of dozens of pieces would hide all others.)
    const few = craft.filter(c => c.small && !c.aside).length <= MANY;
    for (const c of shown)
      if (!c.still && c.id !== selected && (!c.small || (few && !c.aside) || c.id === hover))
        path(pathOf(c), c.small ? DEBRIS : c.color, false, {
          alpha: c.id === hover ? 1 : c.small ? 0.35 : 0.6
        });
    if (chosen && !chosen.still) path(pathOf(chosen), SELECTED, false, {air: chosen.orbit});
    markers = [];
    const spots = shown.map(c => {
      const [x, y] = project(c.position);
      return {c, x, y, back: sky.hidden(c.position)};
    });
    // The chosen one is drawn last, over the others, and named first.
    const weight = (c: MapCraft) => (c.id === selected ? 0 : c.id === hover ? 1 : c.small ? 3 : 2),
      named: {x: number; y: number; names: MapCraft[]; back: boolean}[] = [];
    for (const {c, x, y, back} of [...spots].sort((a, b) => weight(a.c) - weight(b.c))) {
      if (x < -8 || y < -8 || x > w + 8 || y > h + 8) continue;
      markers.push({id: c.id, x, y});
      if (c.small && c.id !== selected && c.id !== hover) continue;
      const near = named.find(n => Math.hypot(n.x - x, n.y - y) < TOGETHER);
      if (near) near.names.push(c);
      else named.push({x, y, names: [c], back});
    }
    for (const {c, x, y, back} of spots.sort((a, b) => weight(b.c) - weight(a.c))) {
      const mine = c.id === selected,
        color = mine ? SELECTED : c.small ? DEBRIS : c.color,
        radius = c.small && !mine ? 2.5 : 5;
      ctx.globalAlpha = c.small && c.aside && !mine ? 0.7 : 1;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      // (Behind its body: a ring.)
      ctx.fillStyle = back ? '#03070e99' : color;
      ctx.strokeStyle = back ? color : '#03070e';
      ctx.lineWidth = back ? 2 : 1.5;
      ctx.fill();
      ctx.stroke();
      if (mine || c.id === hover) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    for (const {x, y, names, back} of named) {
      const [first] = names,
        mine = first.id === selected,
        body = place(first.orbit.bodyId),
        [bx, by] = project(body),
        dot = first.orbit.body.radius * seen.scale < DOT && Math.hypot(bx - x, by - y) < TOGETHER;
      want(
        craftStop(first.id),
        x,
        y,
        dot && names.length > 1 && !mine
          ? names.length + '機'
          : first.name + (names.length > 1 ? ' ほか' + (names.length - 1) + '機' : ''),
        mine ? SELECTED : first.small ? '#a8b4bb' : first.color,
        dot ? 0 : x - bx || 0.01,
        dot ? -1 : y - by || -1,
        mine ? -1 : first.id === hover ? 0 : back ? 4.5 : 3
      );
    }
    // (An orbit that is a few pixels has no room for them.)
    if (chosen && !chosen.still && reach(place(chosen.orbit.bodyId), pathOf(chosen)) * seen.scale > 50)
      apsides(chosen.orbit, sky);
    const edges = {left: 4, top: 4, right: w - 4, bottom: h - 4};
    sky.drawTexts(hooks.covered(), edges, memory);
  }
  /** The chosen craft's highest and lowest point, with the time to them. */
  function apsides(orbit: OrbitState, sky: MapSky) {
    if (!(orbit.eccentricity > 1e-3) || orbit.normal.lengthSq() < 0.5) return;
    const axis = orbit.evec.clone().normalize(),
      plan = apsisPlan(orbit),
      [bx, by] = sky.project(orbit.center);
    for (const [key, name, height, sign] of [
      ['apoapsis', 'Ap', orbit.apoapsis, -1],
      ['periapsis', 'Pe', orbit.periapsis, 1]
    ] as const) {
      const r = orbit.body.radius + height;
      if (!(height > 0) || !Number.isFinite(r) || r >= (orbit.body.sphereOfInfluence ?? Infinity)) continue;
      const [x, y] = sky.project(
          axis
            .clone()
            .multiplyScalar(r * sign)
            .add(orbit.center)
        ),
        when = plan[key]?.time;
      ctx.fillStyle = '#b9dcff';
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
      sky.want(
        key,
        x,
        y,
        name + ' ' + altitudeText(height) + (typeof when === 'number' ? '\nあと ' + untilText(when) : ''),
        '#b9dcff',
        x - bx || 0.01,
        y - by,
        2
      );
    }
  }
  /** The held arrows and zoom keys, a step a picture. */
  function turnByKeys(now: number) {
    if (!held.size) {
      stepped = 0;
      return;
    }
    const before = view,
      next = mapViewByKeys(view, held, stepped ? Math.min(0.1, (now - stepped) / 1000) : 0.016, clampExtent);
    stepped = now;
    if (next) {
      glide = null;
      view = {...view, yaw: next.yaw, pitch: next.pitch, extent: next.extent ?? view.extent};
      if (next.yaw !== before.yaw || next.pitch !== before.pitch) turned = {yaw: next.yaw, pitch: next.pitch};
    }
    draw();
  }
  const look = (key: string) => {
    focus = key;
    go(viewOf(key));
  };
  const point = (e: PointerEvent | MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return {x: e.clientX - r.left, y: e.clientY - r.top};
  };
  /** A double press: that craft or body comes into the middle. */
  const recentre = ({x, y}: {x: number; y: number}, type: string) => {
    const [id] = pickVessels(markers, x, y, hitRadius(14, type)),
      c = find(id ?? null),
      hit = focusHits
        .filter(p => Math.hypot(p.x - x, p.y - y) <= Math.max(p.radius, hitRadius(12, type)))
        .sort((a, b) => a.radius - b.radius)
        .at(0);
    // (In a body that is a dot the body is meant, not one of the craft there.)
    if (c && !(hit && hit.radius <= 12 && hit.focus === c.orbit.bodyId && c.id !== selected)) {
      hooks.onPick([c.id], {x, y});
      look(craftStop(c.id));
    } else if (hit) look(hit.focus);
  };
  canvas.addEventListener('pointerdown', e => {
    lastPointer = e.pointerType;
    const {x, y} = point(e);
    if (e.pointerType === 'touch') {
      if (pinch.down(e.pointerId, x, y, view.extent)) {
        drag = null;
        doubleTap.reset();
      }
      if (pinch.count > 1) return;
    }
    if (e.button !== 0 && e.button !== 2) return;
    drag = {x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: false, type: e.pointerType};
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    const {x, y} = point(e);
    if (e.pointerType === 'touch') {
      const extent = pinch.move(e.pointerId, x, y);
      if (extent !== null) {
        glide = null;
        view = {...view, extent};
        draw();
        return;
      }
    }
    if (!drag) {
      if (e.pointerType !== 'mouse') return;
      const over = pickVessels(markers, x, y, hitRadius(14, 'mouse')).at(0) ?? null;
      canvas.style.cursor = over ? 'pointer' : 'grab';
      if (over !== hover) {
        hover = over;
        draw();
      }
      return;
    }
    drag.moved ||= isDrag(e.clientX - drag.x0, e.clientY - drag.y0, drag.type);
    if (!drag.moved) return;
    glide = null;
    canvas.style.cursor = 'grabbing';
    view = {
      ...view,
      yaw: view.yaw + (e.clientX - drag.x) * 0.006,
      pitch: T.MathUtils.clamp(
        view.pitch + (e.clientY - drag.y) * 0.006,
        -MAP_KEYS.pitchLimit,
        MAP_KEYS.pitchLimit
      )
    };
    turned = {yaw: view.yaw, pitch: view.pitch};
    drag.x = e.clientX;
    drag.y = e.clientY;
    draw();
  });
  canvas.addEventListener('pointerup', e => {
    if (e.pointerType === 'touch') pinch.up(e.pointerId);
    const press = drag,
      where = point(e);
    drag = null;
    canvas.style.cursor = '';
    if (!press || press.moved) {
      doubleTap.reset();
      return;
    }
    if (e.pointerType === 'touch' && doubleTap.tap(e.timeStamp, where.x, where.y)) {
      recentre(where, 'touch');
      return;
    }
    if (e.button !== 0) return;
    const ids = pickVessels(markers, where.x, where.y, hitRadius(14, e.pointerType), TOGETHER);
    hooks.onPick(ids, where);
  });
  canvas.addEventListener('pointercancel', e => {
    if (e.pointerType === 'touch') pinch.up(e.pointerId);
    drag = null;
  });
  canvas.addEventListener('pointerleave', () => {
    if (hover === null) return;
    hover = null;
    draw();
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('dblclick', e => {
    // (A double tap is told by pointerup.)
    if (lastPointer !== 'touch') recentre(point(e), 'mouse');
  });
  canvas.addEventListener(
    'wheel',
    e => {
      e.preventDefault();
      glide = null;
      view = {...view, extent: clampExtent(view.extent * Math.exp(e.deltaY * 0.001))};
      draw();
    },
    {passive: false}
  );
  new ResizeObserver(() => draw()).observe(canvas);
  /** Where Tab goes: every body, each with its craft; debris is left out. */
  const stops = () =>
    bodiesFrom(PRIMARY.id).flatMap(id => [
      id,
      ...craft.filter(c => !c.small && !c.aside && c.orbit.bodyId === id).map(c => craftStop(c.id))
    ]);
  return {
    get focus() {
      return focus;
    },
    show(next, now) {
      const moved = now !== time || !at.size;
      craft = next;
      time = now;
      paths.clear();
      if (moved) at = new Map(BODIES.map(b => [b.id, bodyState(b, now).position]));
      if (hover && !find(hover)) hover = null;
      if (selected && !find(selected)) selected = null;
      if (focus.startsWith(craftStop('')) && !craft.some(c => craftStop(c.id) === focus)) focus = PRIMARY.id;
      draw();
    },
    select(id, centre = false) {
      selected = id;
      if (centre && id !== null) look(craftStop(id));
      else draw();
    },
    look,
    round(step) {
      const here = selected !== null && focus === craftStop(selected) ? focus : focus === OWN ? null : focus,
        next = cycleSelection(stops(), here, step) ?? PRIMARY.id;
      look(next);
      return next;
    },
    zoom(step) {
      const to = glide?.to ?? view;
      go({...to, origin: to.origin.clone(), extent: clampExtent(to.extent * (step > 0 ? 0.6 : 1 / 0.6))});
    },
    key(code, down) {
      if (!isCameraKey(code)) return;
      if (down) held.add(code);
      else held.delete(code);
      draw();
    },
    releaseKeys() {
      held.clear();
    },
    draw
  };
}
