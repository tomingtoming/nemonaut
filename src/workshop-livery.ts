// The livery of the craft on the workshop's stand, and of every vessel in flight, as something to dress parts in.
// The workshop's craft keeps one look that is repainted in place: a slider or a colour picker writes uniforms and
// the picture follows at once, without a new material or a rebuilt part. No import-time side effects.
import {craftDress, dressing, laidOut, layingOut, provisional} from './craft-livery.js';
import {idleWork} from './idle-work.js';
import {lettersOf, readLivery, type Livery} from './livery-plan.js';
import {liveryIn, takesMarks} from './marks.js';
import {builtLivery} from './skin-stuff.js';
import {lettered} from './livery-schemes.js';
import {$} from './ui-common.js';
import {state} from './app-state.js';
import {LiveryLook, prepareLettering} from './livery-look.js';
import {craftDresser, fittedIn, fittings, flyingDresser, refit, restyle, type Dresser} from './dress.js';
import {mainRenderQuality, objects} from './scene.js';
import {spec, type Part} from './catalog.js';

let own: LiveryLook | null = null,
  shown: Dresser | null = null,
  standing: readonly Part[] = [],
  /** The livery to be shown at the next frame: a slider sends more of them than there are pictures. */
  waiting: Livery | null = null;
const craftName = () => $('#craftName', 'input').value;
/** The dresser of state.parts: measured as it stands in the workshop (`design`), or as it took off. */
export function workshopDresser(parts: readonly Part[], design: boolean): Dresser | null {
  if (!parts.length) return (shown = null);
  if (!design) return flightDresser(parts);
  // (A dresser that was prepared for another list of parts is of no use to this one.)
  const prepared =
      ready && ready.name === craftName() && (ready.parts === parts || ready.code === JSON.stringify(parts))
        ? ready
        : null,
    {dress, later} = prepared ?? dressNow(parts),
    made = prepared?.dresser;
  if (prepared) ownPainted = ownPaints(parts);
  ready = null;
  standing = parts;
  waiting = null;
  if (own) own.set(dress.livery, dress.frame);
  else own = new LiveryLook(dress.livery, dress.frame);
  restyle(own);
  shown = made ?? craftDresser(parts, dress, mainRenderQuality().tier, own, later);
  laying = later;
  if (later) settle(parts, shown);
  return shown;
}
/** The liveries that parts of the craft on the stand have of their own. */
let ownPainted = '';
const ownPaints = (parts: readonly Part[]): string =>
  parts.map(p => (readLivery(p.paint)?.own ? p.id + liveryIn(p.paint) : '')).join('');
/**
 * A craft that was changed is shown with its lettering and its fittings where they were; where they belong now
 * is worked out between the next frames (`later`). Another craft altogether is laid out at once.
 */
function dressNow(parts: readonly Part[]) {
  const known = new Set(standing.map(p => p.id)),
    // (A part with a livery of its own has a look of its own, which is not painted over in place: its lettering is right
    // from the start whenever such a livery changed.)
    own = ownPaints(parts),
    same = own === ownPainted,
    before =
      same && parts.filter(p => known.has(p.id)).length > parts.length / 2 ? shown?.dress.frame : undefined;
  ownPainted = own;
  let later = false;
  const dress = craftDress(parts, true, craftName(), (all, livery) => {
    const now = before && provisional(all, livery, before);
    later = !!now;
    return now || laidOut(all, livery);
  });
  return {dress, later};
}
/** Lane D: a dresser worked out ahead of the rebuild that asks for it, in two pieces, for one list of parts. */
let ready:
  | (ReturnType<typeof dressNow> & {
      parts: readonly Part[];
      name: string;
      dresser?: Dresser;
      /** The parts in full, where the list will be another one with the same in it. */
      code?: string;
    })
  | null = null;
export function prepareDress(parts: readonly Part[]) {
  return (ready = {parts, name: craftName(), ...dressNow(parts)});
}
export function prepareDresser(parts: readonly Part[]): void {
  if (ready?.parts === parts && own)
    ready.dresser = craftDresser(parts, ready.dress, mainRenderQuality().tier, own, ready.later);
}
/** Lane D: the same for a craft that is opened, a step at a time, while another one stands (craft-ahead.ts). */
export function* dressAhead(parts: readonly Part[], name: string): Generator<void, Dresser | null> {
  const dress = yield* dressing(parts, name);
  prepareLettering(dress.livery, dress.frame);
  yield;
  if (!own) return null;
  const dresser = craftDresser(parts, dress, mainRenderQuality().tier, own);
  ready = {parts, name, dress, later: false, dresser, code: JSON.stringify(parts)};
  return dresser;
}
/** Marks of parts were changed by hand: only they are drawn anew, and the design makes room between the next frames. */
export function marksChanged(parts: readonly Part[], ids: readonly string[]) {
  if (!own || !shown) return;
  const {dress, later} = dressNow(parts);
  standing = parts;
  ready = null;
  own.set(dress.livery, dress.frame);
  shown = craftDresser(parts, dress, mainRenderQuality().tier, own, later);
  for (const id of ids) {
    const part = parts.find(p => p.id === id),
      o = objects.get(id);
    if (part && o) refit(o, part, shown);
  }
  laying = later;
  if (later) settle(parts, shown);
  else laidOutNow();
}
/** Lays the craft out in the background and puts everything in its place, unless it has been changed again. */
function settle(parts: readonly Part[], as: Dresser) {
  const work = settling(parts, as);
  idleWork(left => {
    if (shown !== as || !own) return true;
    do if (work.next().done) return true;
    while (left() > 0);
    return false;
  }, true);
}
function* settling(parts: readonly Part[], as: Dresser): Generator<void, void> {
  yield* layingOut(parts, as.dress.livery, as.style);
  if (!own) return;
  const dress = craftDress(parts, true, craftName()),
    now = craftDresser(parts, dress, mainRenderQuality().tier, own);
  yield;
  // Only what has other fittings than before, a part a step.
  for (const p of parts) {
    const o = objects.get(p.id),
      visual = o && takesMarks(spec(p).shape) && fittedIn(o, p);
    if (!o || !visual || visual.userData.fittedWith === fittings(p, now)) continue;
    refit(o, p, now);
    yield;
  }
  own.set(dress.livery, dress.frame);
  shown = now;
  laying = false;
  laidOutNow();
}
/** Lane D: called when everything on the craft has a new place without its parts having been made anew. */
let laidOutNow = (): void => {};
export const whenLaidOut = (then: () => void): void => void (laidOutNow = then);
/** Lane D: whether the lettering and the fittings are still where they were before the last change. */
let laying = false;
export const layingOutCraft = (): boolean => laying;
/** The dresser of the craft on the stand, for parts that are off it for the moment; null without a craft. */
export const standingDresser = (): Dresser | null => shown;
/** The dresser of a part that no craft stands for yet: the livery the craft that begins with it will have. */
export const lonelyDresser = (p: Part): Dresser =>
  craftDresser([p], craftDress([p], true, craftName()), mainRenderQuality().tier);
/** Lane D: the dresser of a saved design, for its picture in the list. */
export const designDresser = (parts: readonly Part[], name: string): Dresser =>
  craftDresser(parts, craftDress(parts, true, name), mainRenderQuality().tier);
/** The dresser of a vessel in flight. */
export function flightDresser(parts: readonly Part[]): Dresser | null {
  return parts.length ? flyingDresser(parts, mainRenderQuality().tier, all => craftDress(all, false)) : null;
}
/** Shows a livery on the workshop's craft without changing the design (a slider on the move). */
export function previewLivery(livery: Livery) {
  if (!waiting) requestAnimationFrame(showWaiting);
  waiting = livery;
}
function showWaiting() {
  if (!waiting || !own || !shown) return;
  const named = builtLivery(lettered(waiting, lettersOf(craftName())), standing);
  waiting = null;
  own.set(named, laidOut(standing, named));
  restyle(own);
}
/** The name and the number on the hull are those of the craft's name: painted anew once another is typed. */
export function followName(paint: () => void): void {
  const field = $('#craftName', 'input');
  let timer = 0;
  const look = () => {
    clearTimeout(timer);
    if (!state.flight && !state.atCenter && state.parts.length) paint();
  };
  field.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(look, 500);
  });
  field.addEventListener('change', look);
}
