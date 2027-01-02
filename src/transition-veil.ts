// The veil between screens (space centre, workshop, flight, a restored or restarted flight). Entering a
// screen builds terrain, compiles shaders and creates the physics world in one go on the main thread; the
// picture cannot move meanwhile. transit() therefore answers the press first and works second:
//   1. the pressed control is marked busy and the veil is put on the page, still transparent;
//   2. frames are painted with both until the veil's animations have been started (opacity and transform
//      only: they run on the compositor and keep moving while the main thread is blocked);
//   3. the models of the craft it needs are waited for, where some are still on their way (asset-loader.ts);
//      then the work runs, synchronously as before, in a task of its own after that paint: the screen it
//      leaves behind is first painted together with the 3D view's first frame of it, not before;
//   4. the destination draws its first frame under the veil (that is where its shaders are compiled),
//      and when that frame has been handed over the veil fades out.
// The veil becomes visible 0.18 s after the press (style.css: #transitVeil.on), so a quick transition never
// shows it. While one transition is pending, further ones and all key presses are ignored. A failure in
// the work takes the veil away at once and is reported as an uncaught error, as it was without the veil.
// The look is the loading screen's (index.html: .bootSky, .bootLimb, .bootBar). No import-time side effects.
import {modelsHere, wantModels, type Needs} from './asset-loader.js';
import {BOOT_STAGES} from './boot-progress.js';
import {everyPart} from './late-models.js';
import {awaitShaders, pictureDrawn} from './shader-gate.js';

let pending = false,
  veil: HTMLDivElement | null = null,
  text: HTMLParagraphElement | null = null,
  tidy: ReturnType<typeof setTimeout> | undefined,
  /** When the veil's animations were started (performance.now()). */
  startedAt = 0;
/** The fade-in of style.css (#transitVeil.on): its delay and its length, linear. */
const WAIT_MS = 180,
  RISE_MS = 180;
/** The fade-out of style.css (#transitVeil.out), plus a margin. */
const FADE_MS = 240;

function mount(): HTMLDivElement {
  if (veil) return veil;
  const v = document.createElement('div'),
    core = document.createElement('div'),
    bar = document.createElement('div');
  v.id = 'transitVeil';
  v.setAttribute('role', 'status');
  v.hidden = true;
  // In the top layer where the browser has one for us: above an open dialog (a departure from the list).
  if (typeof v.showPopover === 'function') v.setAttribute('popover', 'manual');
  for (const name of ['bootSky', 'bootLimb']) {
    const layer = document.createElement('div');
    layer.className = name;
    v.append(layer);
  }
  core.className = 'bootCore';
  text = document.createElement('p');
  text.id = 'transitText';
  bar.className = 'bootBar';
  bar.append(document.createElement('i'));
  core.append(text, bar);
  v.append(core);
  document.body.append(v);
  // Keys pressed while the screen changes (and those queued up behind the blocked main thread) do nothing.
  addEventListener(
    'keydown',
    e => {
      if (!pending) return;
      e.stopImmediatePropagation();
      if (!e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
    },
    true
  );
  veil = v;
  return v;
}
/** `count` animation frames from now; a page that gets none (a hidden tab) goes on after a moment. */
function frames(count: number): Promise<void> {
  return new Promise(resolve => {
    let done = false;
    const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      },
      timer = setTimeout(finish, 400),
      step = (left: number) => {
        requestAnimationFrame(() => (left > 1 ? step(left - 1) : finish()));
      };
    step(count);
  });
}
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
/**
 * Resolves when the veil is on screen and its animations run without the main thread. A painted frame is
 * not enough: the compositor still has to raster the veil's layers and start the animations, and a veil
 * whose animations start only after the work has never been seen. An animation leaves its pending state
 * (`ready`) when it has been started, at the beginning of the second frame after the one that painted it
 * (measured in Chromium); that is waited for however slow the frames are, since slow frames are where
 * the veil is needed. The second is for a browser that never reports it.
 */
async function onScreen(v: HTMLDivElement) {
  startedAt = performance.now();
  if (document.hidden) return; // no frames in a hidden tab, and nobody to show the veil to
  const running = typeof v.getAnimations === 'function' ? v.getAnimations({subtree: true}) : [];
  if (!running.length) await frames(3);
  else
    await Promise.race([
      Promise.all(running.map(a => a.ready)).then(
        () => {},
        () => {}
      ),
      pause(1000)
    ]);
  startedAt = performance.now();
  // A task of its own: the frame in progress is handed over before the work blocks.
  await pause(0);
}
function show(v: HTMLDivElement, label: string) {
  clearTimeout(tidy);
  if (text) text.textContent = label;
  v.classList.remove('out');
  v.style.opacity = '';
  v.hidden = false;
  try {
    if (v.hasAttribute('popover') && !v.matches(':popover-open')) v.showPopover();
  } catch {
    // Not in the top layer then: the veil still covers the page, under an open dialog.
  }
  v.classList.add('on');
}
function put(v: HTMLDivElement) {
  v.classList.remove('on', 'out');
  v.style.opacity = '';
  try {
    if (v.hasAttribute('popover') && v.matches(':popover-open')) v.hidePopover();
  } catch {}
  v.hidden = true;
}
/**
 * Takes the veil away: at once when it has not become visible yet, with a fade from where it stands
 * otherwise. Where it stands is worked out from the clock: after a long task the page's own idea of its
 * animations (getComputedStyle) is a frame behind the compositor, which is what the player sees.
 */
function hide(v: HTMLDivElement, fade: boolean) {
  const shown = Math.min(1, (performance.now() - startedAt - WAIT_MS) / RISE_MS);
  if (!fade || !(shown > 0.01)) {
    put(v);
    return;
  }
  v.style.opacity = shown.toFixed(3);
  v.classList.remove('on');
  void v.offsetWidth; // the fade starts from the opacity reached, not from the animation's end
  v.classList.add('out');
  v.style.opacity = '0';
  tidy = setTimeout(() => put(v), FADE_MS);
}
/** Models that take longer than this (ms) are named on the veil; after the second time the work goes without them. */
const TOLD_MS = 400,
  ENOUGH_MS = 30000;
/** Waits for the models of these parts. One that does not come is put in when it does (late-models.ts). */
async function models(needs: Needs | null) {
  if (modelsHere(needs)) return;
  let count = '',
    told = false;
  const tell = () => {
      if (told && text) text.textContent = `${BOOT_STAGES.find(s => s.id === 'parts')?.label} ${count}`;
    },
    timer = setTimeout(() => {
      told = true;
      tell();
    }, TOLD_MS);
  await Promise.race([
    wantModels(needs, (done, total) => {
      count = `${done} / ${total}`;
      tell();
    }).catch((error: unknown) => console.warn('models', error)),
    pause(ENOUGH_MS)
  ]);
  clearTimeout(timer);
  told = false;
}
/** True from the press until the destination's first frame is drawn. */
export function transitPending(): boolean {
  return pending;
}
/**
 * Runs `work` (a screen change) behind the veil, which says `label`; `control` is the button that was
 * pressed, marked busy meanwhile. Ignored while another transition is pending. Returns at once: the work
 * runs after the next painted frame. The promise (it never rejects) is for what follows the arrival: true when the
 * work ran and did not throw, false when this call was ignored or the work failed. `needs`: the parts whose models have to
 * be here first, `null` for all there are; those of the craft of the world and of the hall if nothing is said.
 */
export function transit(
  label: string,
  work: () => void,
  control: Element | null = null,
  needs: Needs | null = everyPart()
): Promise<boolean> {
  if (pending) return Promise.resolve(false);
  pending = true;
  const v = mount();
  control?.setAttribute('aria-busy', 'true');
  document.body.dataset.transit = '1';
  show(v, label);
  return (async () => {
    let failure: unknown,
      failed = false;
    await onScreen(v);
    await models(needs);
    try {
      work();
    } catch (e) {
      failed = true;
      failure = e;
    }
    // The destination's first frame compiles its shaders; the veil goes when it has been handed over.
    // (All of them at once and beside the page: shader-gate.ts.)
    if (!failed) {
      awaitShaders();
      await Promise.race([pictureDrawn(), pause(document.hidden ? 0 : 8000)]);
      await frames(1);
      await pause(0);
    }
    control?.removeAttribute('aria-busy');
    delete document.body.dataset.transit;
    hide(v, !failed);
    pending = false;
    if (failed) {
      // Where the uncaught exception of a click handler went: the console and window's error event.
      if (typeof reportError === 'function') reportError(failure);
      else
        setTimeout(() => {
          throw failure;
        });
    }
    return !failed;
  })();
}
