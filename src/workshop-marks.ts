// The third page of the paint panel: marks the player puts on by hand. One is chosen from the panel and lies on the
// craft under the pointer as it will be painted, red where it would not be whole; a click puts it down. One that is
// there is taken by pressing on it. On a phone a tap puts it down and a finger on the chosen mark moves it; every
// other touch is the camera's. The craft is not rebuilt meanwhile: only the marks of the parts concerned are drawn.
// No import-time side effects: workshop-paint.ts builds the page.
import * as T from 'three';
import {spec} from './catalog.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, notify} from './ui-common.js';
import {objects, sceneCore} from './scene.js';
import {checkpoint} from './workshop-undo.js';
import {pointer, hitPart} from './workshop-pick.js';
import {fittedIn, hideMark, refit, showMark, wordsAspect, wordsOf} from './dress.js';
import {marksChanged, standingDresser} from './workshop-livery.js';
import {craftLivery, unpainted} from './livery-frame.js';
import {linearColor} from './livery-plan.js';
import {contrast} from './livery-layout.js';
import {paintCraft} from './paint.js';
import {
  boundMark,
  cleanMarkText,
  markAspect,
  markFits,
  marksOf,
  MARK_KINDS,
  MARK_LONG,
  MARK_SIZE,
  outwardOf,
  roundSkin,
  takesMarks,
  uprightTurn,
  type Mark,
  type MarkKind
} from './marks.js';
import {changeMark} from './mark-edit.js';
import {playerName} from './player-name.js';
import {designMarks} from './design-marks.js';
import {wingSkin} from './shape-skin.js';
import {coverOf, type LaidCover} from './skin-cover.js';

const KIND_NAMES: Record<MarkKind, string> = {
    number: '番号',
    name: '機名',
    text: '文字',
    flag: '旗',
    roundel: '丸標',
    stripe: '帯',
    warning: '警告'
  },
  INK_NAMES = ['主色', '第二色', '差し色', '白', '黒'],
  FIRST_SIZE: Record<MarkKind, number> = {
    number: 0.4,
    name: 0.3,
    text: 0.2,
    flag: 0.45,
    roundel: 0.5,
    stripe: 0.12,
    warning: 0.2
  },
  /** One press of Q or E, and with Shift (radians). */
  TURN = Math.PI / 12,
  FINE_TURN = Math.PI / 180,
  /** How near a finger has to be to the chosen mark to take it (px). */
  FINGER = 24;
interface InHand {
  mark: Mark;
  /** Turned by the player from upright. */
  turned: number;
  /** The part under it now, and whether it can stay there. */
  on: string | null;
  fits: boolean;
  /** Where it was taken from; null for a new one. */
  from: {id: string; index: number} | null;
}
/** A place on a part; `at` null: none can lie there. `upright`: the turn that reads level. */
interface Spot {
  id: string;
  at: [number, number] | null;
  side: Mark['side'];
  upright: number;
  /** A direction in the world as it runs here: across, along. */
  way(world: T.Vector3): readonly [number, number];
}
interface Grab {
  pointer: number;
  x: number;
  y: number;
  moved: boolean;
  /** From the point taken hold of to the middle of the mark, in the measures of its part. */
  off: [number, number];
  /** Two fingers: distance and angle between them when the second came, and the mark's size and turn then. */
  second: {
    pointer: number;
    x: number;
    y: number;
    far: number;
    angle: number;
    size: number;
    turned: number;
  } | null;
}
let open = false,
  hand: InHand | null = null,
  chosen: {id: string; index: number} | null = null,
  grab: Grab | null = null,
  twins = true,
  /** What the next new mark of each kind will be like: as the last one was left. */
  shown: {id: string} | null = null,
  frame = 0,
  lastAt: {clientX: number; clientY: number} | null = null,
  page: ReturnType<typeof buildPage> | null = null;
const last = new Map<MarkKind, Pick<Mark, 'size' | 'ink' | 'long' | 'text'>>(),
  partOf = (id: string) => state.parts.find(p => p.id === id),
  livery = () => craftLivery(state.parts)?.livery ?? unpainted(state.parts),
  liveryOf = (id: string) => {
    const part = partOf(id),
      craft = standingDresser();
    return part && craft ? craft.dress.of(part).livery : livery();
  },
  aspectOn = (id: string) => (m: Mark) => wordsAspect(m, liveryOf(id)),
  touch = () => document.body.classList.contains('touch');
/** Whether the page of marks is what the pointer works for now. */
export const marking = (): boolean => open && !state.flight && !state.atCenter;

// ---- the mark in the hand
/** The first ink that can be read on the craft's main colour: the second or accent colour, or black or white. */
function readableInk(kind: MarkKind): number {
  const l = livery(),
    base = linearColor(l.base),
    order = kind === 'stripe' || kind === 'roundel' ? [l.accent, l.second] : [l.second, l.accent],
    found = order.find(c => contrast(linearColor(c), base) > 3);
  if (found !== undefined) return found === l.accent ? 2 : 1;
  return contrast(linearColor(0x25262a), base) > 4 ? 4 : 3;
}
function newMark(kind: MarkKind): Mark {
  const was = last.get(kind);
  return {
    kind,
    text: was?.text ?? '',
    at: [0, 0],
    side: 1,
    turn: 0,
    size: was?.size ?? FIRST_SIZE[kind],
    long: was?.long ?? 8,
    ink: was?.ink ?? readableInk(kind)
  };
}
function take(kind: MarkKind) {
  drop();
  choose(null);
  hand = {mark: newMark(kind), turned: 0, on: null, fits: false, from: null};
  update();
}
/** Lets go of what is in the hand, without putting it down. */
function drop() {
  if (!hand) return;
  const {from} = hand;
  clear();
  hand = null;
  grab = null;
  if (from) lift(null);
  if (from) draw();
}
function clear() {
  if (!shown) return;
  const o = objects.get(shown.id);
  if (o) hideMark(o, shown);
  shown = null;
}
/** Takes a mark off its part for the eye, while it is in the hand; null: puts it back. */
function lift(which: {id: string; index: number} | null) {
  const craft = standingDresser();
  if (!craft) return;
  const ids = new Set([craft.lifted?.id, which?.id]);
  craft.lifted = which;
  for (const id of ids) {
    const part = id === undefined ? undefined : partOf(id),
      o = id === undefined ? undefined : objects.get(id);
    if (part && o) refit(o, part, craft);
  }
}
/** Shows the mark in the hand, or the chosen one with its corners marked. */
function draw() {
  const craft = standingDresser();
  if (!craft) return;
  const what = hand?.on
    ? {id: hand.on, mark: hand.mark, fits: hand.fits}
    : !hand && chosen
      ? {id: chosen.id, mark: chosenMark(), fits: true}
      : null;
  if (shown && shown.id !== what?.id) clear();
  if (!what?.mark) {
    clear();
    return;
  }
  const part = partOf(what.id),
    o = objects.get(what.id);
  if (!part || !o) return;
  showMark(o, part, craft, what.mark, what.fits);
  shown = {id: what.id};
}
const chosenMark = (): Mark | undefined => {
  const part = chosen && partOf(chosen.id);
  return part && chosen ? marksOf(part)[chosen.index] : undefined;
};
/** The point of a part's skin under the pointer, in the measures of a mark; null where none can lie. */
function spotUnder(e: {clientX: number; clientY: number}): Spot | null {
  pointer(e);
  const hit = hitPart(true);
  if (!hit) return null;
  const id = String(hit.id);
  return spotOn(id, hit.point) ?? {id, at: null, side: 1, upright: 0, way: () => [0, 1]};
}
/** The ways across and along a part's skin at a place. */
function spotOn(id: string, point: T.Vector3): (Spot & {at: [number, number]}) | null {
  const part = partOf(id),
    o = objects.get(id),
    visual = part && o && fittedIn(o, part),
    shape = part && spec(part).shape;
  if (!visual || !shape || !takesMarks(shape)) return null;
  const local = visual.worldToLocal(point.clone()),
    round = roundSkin(shape),
    into = visual.matrixWorld.clone().invert();
  if (round) {
    const theta = round.theta(local),
      across = roundAcross(round, local.y, theta),
      way = (v: T.Vector3) => {
        const l = v.clone().transformDirection(into);
        return [l.dot(across), l.y] as const;
      };
    return {id, at: [local.y, theta], side: 1, upright: uprightTurn(levelUp(way)), way};
  }
  const cover = shape.kind === 'cover' && coverOf(visual);
  if (cover) {
    // (Lane E: near its middle line a mark finds it.)
    const {y, s} = cover.locate(local),
      middle = $('#snap', 'input').checked && Math.abs(s) < 0.02 ? 0 : s,
      across = coverAcross(cover, y, middle),
      way = (v: T.Vector3) => {
        const l = v.clone().transformDirection(into);
        return [l.dot(across), l.y] as const;
      };
    return {id, at: [y, middle], side: 1, upright: uprightTurn(levelUp(way)), way};
  }
  if (shape.kind !== 'wing') return null;
  const {s, x} = wingSkin(shape).locate(local),
    side = local.z * shape.hand >= 0 ? 1 : -1,
    way = (v: T.Vector3) => {
      const l = v.clone().transformDirection(into);
      return [l.x, l.y] as const;
    };
  return {id, at: [s, x], side, upright: uprightTurn(levelUp(way), outwardOf(shape, side)), way};
}
const coverAcross = (cover: LaidCover, y: number, s: number) =>
  cover
    .point(y, s + 0.01)
    .sub(cover.point(y, s - 0.01))
    .normalize();
const roundAcross = (round: NonNullable<ReturnType<typeof roundSkin>>, y: number, theta: number) =>
  round
    .point(y, theta + 0.01)
    .sub(round.point(y, theta - 0.01))
    .normalize();
/** What is up for whoever reads it: the hall's up; where the skin looks up itself, the way to the nose. */
function levelUp(way: Spot['way']): readonly [number, number] {
  const flat = way(new T.Vector3(0, 1, 0));
  return Math.hypot(...flat) > 0.35 ? flat : way(new T.Vector3(0, 0, 1));
}
/** With the snap on, a mark on a body finds its sides, its top and bottom line and its middle. */
function snapped([y, theta]: [number, number], id: string): [number, number] {
  const part = partOf(id);
  if (!$('#snap', 'input').checked || !part || !roundSkin(spec(part).shape)) return [y, theta];
  const quarter = Math.round(theta / (Math.PI / 2)) * (Math.PI / 2);
  return [Math.abs(y) < 0.04 ? 0 : y, Math.abs(theta - quarter) < 0.05 ? quarter : theta];
}
function aim(e: {clientX: number; clientY: number}) {
  if (!hand) return;
  const spot = spotUnder(e);
  if (!spot?.at) {
    hand.on = null;
    hand.fits = false;
    say(spot ? '胴体・外殻・主翼・尾翼の表面に付けられます' : hintNow());
    draw();
    return;
  }
  const same = hand.from?.id === spot.id,
    off = same && grab ? grab.off : [0, 0],
    at = snapped([spot.at[0] + off[0], spot.at[1] + off[1]], spot.id);
  hand.on = spot.id;
  hand.mark = {...hand.mark, at, side: spot.side, turn: spot.upright + hand.turned};
  judge();
  draw();
}
/** Whether the mark in the hand can stay where it is, and why not. */
function judge() {
  if (!hand) return;
  const id = hand.on,
    part = id === null ? undefined : partOf(id);
  if (!part) {
    hand.fits = false;
    return;
  }
  const whole = markFits(hand.mark, spec(part).shape, wordsAspect(hand.mark, liveryOf(part.id))),
    room = !whole || !!result(hand);
  hand.fits = whole && room;
  say(
    !whole
      ? '赤いところでは切れてしまいます。小さくするか、ずらしてください'
      : room
        ? hintNow()
        : '1つの部品に付けられるマークは8つまでです'
  );
}
const result = ({on, mark, from}: InHand) => {
  const before =
    from && partOf(from.id) ? {id: from.id, mark: marksOf(partOf(from.id) ?? {})[from.index]} : null;
  return on === null ? null : changeMark(state.parts, before, {id: on, mark}, twins, aspectOn(on));
};
/** Puts the mark down where it is; it is then the chosen one. */
function put() {
  if (!hand?.on || !hand.fits) return;
  const done = result(hand);
  if (!done) return;
  const {mark, from} = hand,
    {kind} = mark;
  last.set(kind, {size: mark.size, ink: mark.ink, long: mark.long, text: kind === 'text' ? mark.text : ''});
  clear();
  hand = null;
  grab = null;
  const craft = standingDresser();
  if (craft) craft.lifted = null;
  chosen = done.at;
  // The design's own number, name or flag goes once there is one put on by hand.
  const l = livery(),
    own = kind === 'number' ? 'number' : kind === 'name' ? 'name' : kind === 'flag' ? 'emblem' : null;
  if (!from && own && l.shows[own]) {
    checkpoint();
    state.parts = paintCraft(done.parts, {...l, shows: {...l.shows, [own]: false}});
    hooks.rebuild();
    notify('デザインが描いていた方は消して、置いた方だけにしました');
  } else save(done);
  update();
}
function save(done: NonNullable<ReturnType<typeof changeMark>>) {
  if (!done.changed.size) {
    marksChanged(state.parts, hand ? [] : [...objects.keys()].filter(id => id === chosen?.id));
    draw();
    return;
  }
  checkpoint();
  state.parts = done.parts;
  marksChanged(state.parts, [...done.changed]);
  draw();
}
function choose(which: {id: string; index: number} | null) {
  chosen = which;
  draw();
}
/** Changes the chosen mark, or the one in the hand; `done`: a slider was let go. */
function edit(change: Partial<Mark>, done: boolean) {
  if (hand) {
    hand.mark = boundMark({...hand.mark, ...change});
    judge();
    draw();
    return;
  }
  const mark = chosenMark(),
    part = chosen && partOf(chosen.id),
    craft = standingDresser();
  if (!mark || !part || !chosen || !craft) return;
  const next = boundMark({...mark, ...change}),
    fits = markFits(next, spec(part).shape, wordsAspect(next, liveryOf(part.id)));
  if (!done) {
    if (craft.lifted?.id !== chosen.id) lift(chosen);
    const o = objects.get(part.id);
    if (o) showMark(o, part, craft, next, fits);
    shown = {id: part.id};
    say(fits ? hintNow() : '赤いところでは切れてしまいます。小さくするか、ずらしてください');
    return;
  }
  craft.lifted = null;
  const made = fits
    ? changeMark(state.parts, {id: part.id, mark}, {id: part.id, mark: next}, twins, aspectOn(part.id))
    : null;
  if (made) {
    last.set(next.kind, {
      size: next.size,
      ink: next.ink,
      long: next.long,
      text: next.kind === 'text' ? next.text : ''
    });
    chosen = made.at;
    save(made);
  } else {
    lift(null);
    draw();
    notify('そこでは切れてしまうので、もとの大きさに戻しました');
  }
  update();
}
function turnBy(angle: number, done = true) {
  if (hand) {
    hand.turned += angle;
    hand.mark = {...hand.mark, turn: hand.mark.turn + angle};
    judge();
    draw();
  } else {
    const mark = chosenMark();
    if (mark) edit({turn: mark.turn + angle}, done);
  }
}
function remove() {
  if (hand) {
    drop();
    update();
    return;
  }
  const mark = chosenMark();
  if (!mark || !chosen) return;
  const done = changeMark(state.parts, {id: chosen.id, mark}, null, twins, aspectOn(chosen.id));
  clear();
  chosen = null;
  if (done) save(done);
  update();
}
/** The mark on a part under the pointer; a finger may miss it by a little. */
function markUnder(e: {clientX: number; clientY: number}, near = 0): {id: string; index: number} | null {
  const spot = spotUnder(e);
  if (!spot?.at) return null;
  const part = partOf(spot.id),
    shape = part && spec(part).shape;
  if (!part || !shape) return null;
  const metres = near && metresPerPixel(e) * near,
    round = roundSkin(shape),
    marks = marksOf(part);
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i];
    if (m.side !== spot.side && !round) continue;
    // From the mark's middle to the point, on the unrolled skin: across and along.
    let across: number, along: number;
    if (round) {
      const {w, h} = round.at(spot.at[0]);
      along = spot.at[0] - m.at[0];
      across = Math.atan2(Math.sin(spot.at[1] - m.at[1]), Math.cos(spot.at[1] - m.at[1])) * ((w + h) / 4);
    } else if (shape.kind === 'cover') {
      [across, along] = [spot.at[1] - m.at[1], spot.at[0] - m.at[0]];
    } else if (shape.kind === 'wing') {
      const wing = wingSkin(shape),
        d = wing.point(spot.at[0], spot.at[1]).sub(wing.point(m.at[0], m.at[1]));
      [across, along] = [d.x, d.y];
    } else continue;
    const c = Math.cos(m.turn),
      s = Math.sin(m.turn),
      wide = (markAspect(m, wordsAspect(m, liveryOf(part.id))) * m.size) / 2;
    if (
      Math.abs(across * s + along * c) < wide + metres &&
      Math.abs(along * s - across * c) < m.size / 2 + metres
    )
      return {id: part.id, index: i};
  }
  return null;
}
function metresPerPixel(e: {clientX: number; clientY: number}): number {
  const {camera, canvas} = sceneCore();
  pointer(e);
  const far = hitPart(true)?.distance ?? 10;
  return (2 * far * Math.tan(T.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, canvas.clientHeight);
}

// ---- pointer and keys: before the workshop's own, and only for what is a mark's
/** A click, or a tap, that nobody else took (workshop-paint.ts paintClick). */
export function markClick() {
  if (!lastAt) return;
  if (hand && !hand.from) {
    aim(lastAt);
    if (hand.on && !hand.fits) {
      // On a phone it stays there to be made smaller; a mouse sees it is red.
      update();
      return;
    }
    put();
    return;
  }
  const under = markUnder(lastAt, touch() ? FINGER : 4);
  if (under || !takeDesignMark(lastAt)) choose(under);
  update();
}
/** One of the design's own marks under the pointer becomes one of the player's, where it is, and is chosen. */
function takeDesignMark(e: {clientX: number; clientY: number}): boolean {
  pointer(e);
  const hit = hitPart(true),
    craft = standingDresser();
  if (!hit || !craft) return false;
  const l = livery(),
    all = designMarks(state.parts, craft.dress.livery, craft.dress.frame, spotOn),
    own = all.find(m => m.covers(hit.point));
  if (!own) return false;
  if (!own.on) {
    notify('このマークは部品の継ぎ目をまたいでいるので、動かせません');
    return false;
  }
  const first = changeMark(state.parts, null, own.on, own.flanks, aspectOn(own.on.id));
  if (!first) return false;
  let {parts} = first;
  for (const m of all) {
    const {on} = m;
    if (m === own || m.what !== own.what || !on) continue;
    // (The other flank has come along as the twin.)
    const there = marksOf(parts.find(p => p.id === on.id) ?? {}).some(
      ({kind, at, side}) =>
        kind === on.mark.kind &&
        side === on.mark.side &&
        Math.abs(at[0] - on.mark.at[0]) < 0.1 &&
        Math.abs(Math.sin((at[1] - on.mark.at[1]) / 2)) < 0.1
    );
    if (!there) parts = changeMark(parts, null, on, false, aspectOn(on.id))?.parts ?? parts;
  }
  checkpoint();
  state.parts = paintCraft(parts, {...l, shows: {...l.shows, [own.what]: false}});
  chosen = first.at;
  hooks.rebuild();
  return true;
}
const onCanvas = (e: Event) => e.target === sceneCore().canvas,
  mine = (e: Event) => {
    e.stopImmediatePropagation();
    e.preventDefault();
  };
function pressed(e: PointerEvent) {
  if (!marking() || !onCanvas(e)) return;
  const finger = e.pointerType === 'touch';
  if (grab) {
    // A second finger while the first holds the mark: size and turn.
    if (finger && !grab.second && hand) {
      grab.second = {
        pointer: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        far: Math.max(20, Math.hypot(e.clientX - grab.x, e.clientY - grab.y)),
        angle: Math.atan2(e.clientY - grab.y, e.clientX - grab.x),
        size: hand.mark.size,
        turned: hand.turned
      };
      mine(e);
    }
    return;
  }
  lastAt = {clientX: e.clientX, clientY: e.clientY};
  if (e.button !== 0 || (hand && !hand.from)) return;
  const under = markUnder(e, finger ? FINGER : 3);
  // A finger takes only the mark that is chosen: any other touch turns the view.
  if (!under || (finger && (under.id !== chosen?.id || under.index !== chosen.index))) return;
  choose(under);
  update();
  const spot = spotUnder(e),
    mark = chosenMark();
  if (!mark) return;
  grab = {
    pointer: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    moved: false,
    off: spot?.at && spot.id === under.id ? [mark.at[0] - spot.at[0], mark.at[1] - spot.at[1]] : [0, 0],
    second: null
  };
  sceneCore().canvas.setPointerCapture(e.pointerId);
  mine(e);
}
function dragged(e: PointerEvent) {
  if (!marking()) return;
  if (!grab) {
    if (onCanvas(e)) lastAt = {clientX: e.clientX, clientY: e.clientY};
    if (hand && !hand.from && e.pointerType !== 'touch' && !e.buttons && onCanvas(e)) follow();
    return;
  }
  if (e.pointerId === grab.second?.pointer) {
    grab.second.x = e.clientX;
    grab.second.y = e.clientY;
  } else if (e.pointerId === grab.pointer) {
    if (
      !grab.moved &&
      Math.hypot(e.clientX - grab.x, e.clientY - grab.y) < (e.pointerType === 'touch' ? 8 : 4)
    ) {
      mine(e);
      return;
    }
    if (!grab.moved) startMoving();
    grab.x = e.clientX;
    grab.y = e.clientY;
    lastAt = {clientX: e.clientX, clientY: e.clientY};
  } else return;
  mine(e);
  follow();
}
function startMoving() {
  const mark = chosenMark();
  if (!grab || !mark || !chosen) return;
  grab.moved = true;
  const spot = lastAt && spotUnder(lastAt);
  hand = {
    mark,
    turned: spot?.at && spot.id === chosen.id ? mark.turn - spot.upright : 0,
    on: chosen.id,
    fits: true,
    from: {...chosen}
  };
  lift(chosen);
}
/** One aim a picture, however many moves the pointer sends. */
function follow() {
  frame ||= requestAnimationFrame(() => {
    frame = 0;
    if (!hand || !lastAt) return;
    const second = grab?.second;
    if (second && grab) {
      const far = Math.max(20, Math.hypot(second.x - grab.x, second.y - grab.y)),
        angle = Math.atan2(second.y - grab.y, second.x - grab.x);
      hand.mark = boundMark({...hand.mark, size: (second.size * far) / second.far});
      hand.turned = second.turned - (angle - second.angle);
    }
    aim(lastAt);
    sync();
  });
}
function released(e: PointerEvent) {
  if (!grab) return;
  if (e.pointerId === grab.second?.pointer) {
    grab.second = null;
    mine(e);
    return;
  }
  if (e.pointerId !== grab.pointer) return;
  mine(e);
  const {moved} = grab;
  if (moved && hand) {
    if (lastAt) aim(lastAt);
    if (hand.fits && e.type === 'pointerup') put();
    else {
      const back = hand.from;
      drop();
      chosen = back;
      draw();
      if (e.type === 'pointerup') notify('そこには置けないので、もとの場所に戻しました');
    }
  }
  grab = null;
  update();
}
function wheeled(e: WheelEvent) {
  if (!marking() || !hand || !onCanvas(e)) return;
  mine(e);
  edit({size: hand.mark.size * Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * 0.0012)}, false);
  sync();
}
function typed(e: KeyboardEvent) {
  if (!marking() || (!hand && !chosen) || e.ctrlKey || e.metaKey || e.altKey) return;
  const at = e.target;
  if (at instanceof HTMLInputElement && (at.type === 'text' || at.type === 'range')) return;
  const step = e.shiftKey ? FINE_TURN : TURN;
  if (e.code === 'KeyQ') turnBy(step);
  else if (e.code === 'KeyE') turnBy(-step);
  else if (e.code === 'Delete' || e.code === 'Backspace') remove();
  else if (e.code === 'Escape') {
    if (hand) drop();
    else choose(null);
    update();
  } else return;
  mine(e);
}

// ---- the page
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
};
function button(text: string, run: () => void, className = '', label = ''): HTMLButtonElement {
  const b = make('button', className, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  b.onclick = run;
  return b;
}
/** A slider with a button at either end, for a finger or a small step. */
function dial(
  title: string,
  less: string,
  more: string,
  step: (way: 1 | -1) => void,
  slide: (at: number, done: boolean) => void
) {
  const row = make('div', 'markDial'),
    input = make('input');
  input.type = 'range';
  input.min = '0';
  input.max = '1000';
  input.setAttribute('aria-label', title);
  input.oninput = () => slide(Number(input.value) / 1000, false);
  input.onchange = () => slide(Number(input.value) / 1000, true);
  row.append(
    make('span', '', title),
    button('−', () => step(-1), '', less),
    input,
    button('+', () => step(1), '', more)
  );
  return {row, input};
}
/** Sizes on the slider: every step the same share larger. */
const sizeAt = (t: number) => MARK_SIZE[0] * (MARK_SIZE[1] / MARK_SIZE[0]) ** t,
  placeOfSize = (size: number) => Math.log(size / MARK_SIZE[0]) / Math.log(MARK_SIZE[1] / MARK_SIZE[0]),
  current = (): Mark | undefined => hand?.mark ?? chosenMark();
function buildPage() {
  const root = make('div', 'paintBody markPage'),
    kinds = make('div', 'markKinds'),
    kindButtons = new Map<MarkKind, HTMLButtonElement>(),
    hint = make('p', 'markHint'),
    words = make('label', 'markWords'),
    text = make('input'),
    inks = make('div', 'markInks'),
    inkButtons = INK_NAMES.map((name, i) => button('', () => edit({ink: i}, true), '', name)),
    size = dial(
      '大きさ',
      '小さく',
      '大きく',
      way => scale(1.12 ** way),
      (t, done) => edit({size: sizeAt(t)}, done)
    ),
    turn = dial(
      '回転',
      '左に回す',
      '右に回す',
      way => turnBy(-way * TURN),
      (t, done) => {
        const m = current();
        if (m) turnTo((0.5 - t) * 2 * Math.PI, done);
      }
    ),
    long = dial(
      '長さ',
      '短く',
      '長く',
      way => {
        const m = current();
        if (m) edit({long: m.long * 1.2 ** way}, true);
      },
      (t, done) => edit({long: MARK_LONG[0] * (MARK_LONG[1] / MARK_LONG[0]) ** t}, done)
    ),
    both = make('label', 'markBoth'),
    bothBox = make('input'),
    acts = make('div', 'markActs'),
    again = button('もう1つ', () => {
      const m = chosenMark();
      if (!m) return;
      last.set(m.kind, {size: m.size, ink: m.ink, long: m.long, text: m.text});
      take(m.kind);
      if (hand) hand.mark = {...hand.mark, text: m.text};
    }),
    off = button('消す', remove, 'danger');
  hint.setAttribute('role', 'status');
  kinds.setAttribute('role', 'group');
  kinds.setAttribute('aria-label', '付けるマーク');
  for (const kind of MARK_KINDS) {
    const b = button(KIND_NAMES[kind], () => {
      if (hand && !hand.from && hand.mark.kind === kind) {
        drop();
        update();
      } else take(kind);
    });
    kindButtons.set(kind, b);
    kinds.append(b);
  }
  inks.setAttribute('role', 'group');
  inks.setAttribute('aria-label', 'マークの色');
  inks.append(...inkButtons);
  text.type = 'text';
  text.autocomplete = 'off';
  text.spellcheck = false;
  text.setAttribute('aria-label', 'マークの文字');
  text.oninput = () => {
    // (While a word is being composed, as in Japanese, it is left alone.)
    if (!composing) edit({text: cleanMarkText(text.value)}, false);
  };
  let composing = false;
  text.addEventListener('compositionstart', () => (composing = true));
  text.addEventListener('compositionend', () => {
    composing = false;
    text.oninput?.(new Event('input'));
  });
  text.onchange = () => {
    text.value = cleanMarkText(text.value).trimEnd();
    edit({text: text.value}, true);
  };
  text.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) text.blur();
  });
  words.append(make('span', '', '文字'), text);
  bothBox.type = 'checkbox';
  bothBox.checked = twins;
  bothBox.onchange = () => {
    twins = bothBox.checked;
    judge();
    draw();
  };
  both.append(bothBox, make('span', '', '反対側にも付ける'));
  acts.append(again, off);
  acts.prepend(both);
  root.append(kinds, hint, words, inks, size.row, long.row, turn.row, acts);
  return {root, kindButtons, hint, words, text, inks, inkButtons, size, turn, long, acts, again, off};
}
function scale(by: number) {
  const m = current();
  if (m) edit({size: m.size * by}, true);
}
/** Turns the mark to an angle from upright. */
function turnTo(angle: number, done: boolean) {
  const m = current();
  if (!m) return;
  if (hand) {
    const by = angle - hand.turned;
    turnBy(Math.atan2(Math.sin(by), Math.cos(by)), done);
  } else edit({turn: uprightOfChosen() + angle}, done);
}
/** How the chosen mark would stand upright. */
function uprightOfChosen(): number {
  const m = chosenMark(),
    part = chosen && partOf(chosen.id),
    o = chosen && objects.get(chosen.id),
    visual = part && o ? fittedIn(o, part) : null,
    shape = part ? spec(part).shape : undefined;
  if (!m || !visual || !shape) return 0;
  const into = visual.matrixWorld.clone().invert(),
    round = roundSkin(shape),
    cover = coverOf(visual),
    across = round
      ? roundAcross(round, m.at[0], m.at[1])
      : cover
        ? coverAcross(cover, m.at[0], m.at[1])
        : new T.Vector3(1, 0, 0),
    up = levelUp(v => {
      const l = v.clone().transformDirection(into);
      return [l.dot(across), l.y];
    });
  return uprightTurn(up, shape.kind === 'wing' ? outwardOf(shape, m.side) : 1);
}
function hintNow(): string {
  const finger = touch();
  if (hand && !hand.from)
    return finger
      ? '付けるところをタップしてください'
      : 'クリックで付けます · ホイールで大きさ · Q / E で向き · Esc でやめる';
  if (chosen)
    return finger
      ? '指でなぞって動かせます · 2本の指で大きさと向き'
      : 'つかんで動かせます · Q / E で向き · Delete で消す';
  return finger
    ? '付けるマークを選んでください。付いているものはタップで選べます'
    : '付けるマークを選んでください。付いているものはクリックで選べます';
}
function say(line: string) {
  if (page && page.hint.textContent !== line) page.hint.textContent = line;
}
/** Sliders and buttons after the mark they stand for. */
function sync() {
  if (!page) return;
  const m = current();
  for (const e of [page.inks, page.size.row, page.turn.row]) e.hidden = !m;
  page.acts.hidden = !m;
  page.again.hidden = !!hand;
  page.off.textContent = hand && !hand.from ? 'やめる' : '消す';
  page.long.row.hidden = m?.kind !== 'stripe';
  page.words.hidden = !(m && (m.kind === 'number' || m.kind === 'name' || m.kind === 'text'));
  for (const [kind, b] of page.kindButtons)
    b.setAttribute('aria-pressed', String(!!hand && !hand.from && hand.mark.kind === kind));
  if (!m) return;
  // A warning sign has colours of its own.
  page.inks.hidden = m.kind === 'warning';
  const l = liveryOf(hand?.on ?? chosen?.id ?? ''),
    colors = [l.base, l.second, l.accent].map(c => '#' + c.toString(16).padStart(6, '0'));
  page.inkButtons.forEach((b, i) => {
    b.style.background = colors[i] ?? (i === 3 ? '#e0ded8' : '#25262a');
    b.setAttribute('aria-pressed', String(m.ink === i));
  });
  if (document.activeElement !== page.text) page.text.value = m.text;
  page.text.placeholder =
    m.kind === 'text' ? '12文字まで' : playerName(wordsOf({...m, text: ''}, l)) || '機名なし';
  page.size.input.value = String(Math.round(placeOfSize(m.size) * 1000));
  page.long.input.value = String(
    Math.round((Math.log(m.long / MARK_LONG[0]) / Math.log(MARK_LONG[1] / MARK_LONG[0])) * 1000)
  );
  const turned = hand ? hand.turned : m.turn - uprightOfChosen(),
    angle = Math.atan2(Math.sin(turned), Math.cos(turned));
  page.turn.input.value = String(Math.round((0.5 - angle / (2 * Math.PI)) * 1000));
}
function update() {
  if (!page) return;
  sync();
  if (!hand || hand.fits || !hand.on) say(hintNow());
}
/** The page of the panel; made once. Its listeners do nothing while another page is shown. */
export function markPage(): HTMLElement {
  if (!page) {
    page = buildPage();
    const early = {capture: true} as const;
    window.addEventListener('pointerdown', pressed, early);
    window.addEventListener('pointermove', dragged, early);
    window.addEventListener('pointerup', released, early);
    window.addEventListener('pointercancel', released, early);
    window.addEventListener('wheel', wheeled, {capture: true, passive: false});
    window.addEventListener('keydown', typed, early);
  }
  return page.root;
}
/** The page is opened or left. */
export function openMarks(on: boolean) {
  if (open === on) return;
  open = on;
  if (on) hooks.select(null);
  if (!on) {
    drop();
    clear();
    chosen = null;
  }
  update();
}
/** After the craft was rebuilt (undo, another craft, a part moved): what is chosen may be gone. */
export function marksRebuilt() {
  if (!open) return;
  shown = null;
  if (hand?.from) {
    hand = null;
    grab = null;
  }
  if (chosen && !chosenMark()) chosen = null;
  draw();
  update();
}
