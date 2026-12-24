// Turbofan visuals: the fan of a high-bypass nacelle (its `Fan` node: spinner and blades) turning with a
// spool that lags the throttle, and the aft pylon fairing (its `PylonFairing` node) shown and turned towards
// a streamlined pylon the nacelle hangs from. Purely visual: the physics has no spool. No import-time side
// effects.
import * as T from 'three';

/** The pylons whose foot the fairing carries down into the cowl. */
const PYLONS: ReadonlySet<string> = new Set(['pylonFaired', 'pylonSwept', 'pylonSweptSmall']);
/** Spool (N1, 0 to 1) at idle with the engine running, and its time constants (s) spooling up and down. */
const IDLE = 0.22,
  SPOOL_UP = 2.2,
  SPOOL_DOWN = 3.5,
  // A windmilling fan: N1 per m/s of airspeed with the engine off in flight, and its ceiling.
  WINDMILL_PER_SPEED = 1 / 1500,
  WINDMILL_MAX = 0.12;
/**
 * The fan as drawn. A real fan turns 80-90 rev/s: its blades pass several times per frame and seem to stand
 * or turn backwards. Here the fan turns at most 0.7 rev/s at full spool (17 blade passes a second with 20 to 22
 * blades, under a third of 60 fps), and never more than a third of a blade pitch in one frame whatever the
 * frame rate or time warp: the blades always read as turning forwards.
 */
const DRAWN_SPEED = 0.7 * 2 * Math.PI,
  BLADES = 24,
  MAX_STEP = (2 * Math.PI) / BLADES / 3;

interface Fan {
  rotor: T.Object3D;
  spool: number;
  time: number | null;
}
const fans = new WeakMap<T.Object3D, Fan>(),
  fairings = new WeakMap<T.Object3D, T.Object3D>();

/** Registers the fan and the pylon fairing of a nacelle's cloned model, if it has them; the fairing starts hidden. */
export function fitTurbofan(o: T.Object3D, visual: T.Object3D) {
  const rotor = visual.getObjectByName('Fan'),
    fairing = visual.getObjectByName('PylonFairing');
  if (rotor) fans.set(o, {rotor, spool: 0, time: null});
  if (fairing) {
    fairing.visible = false;
    fairings.set(o, fairing);
  }
}

interface PlacedPart {
  id: string;
  type: string;
  parent?: string | null;
  p: readonly number[];
  r: readonly number[];
}
/**
 * Shows each nacelle's aft pylon fairing where the nacelle hangs from a streamlined pylon (or carries one),
 * turned about its axis towards it; hides it elsewhere. `objectOf` gives a part's object.
 */
export function fitPylonFairings(
  parts: readonly PlacedPart[],
  objectOf: (id: string) => T.Object3D | undefined
) {
  const byId = new Map(parts.map(p => [p.id, p]));
  for (const p of parts) {
    const o = objectOf(p.id),
      fairing = o && fairings.get(o);
    if (!fairing) continue;
    const parent = p.parent ? byId.get(p.parent) : undefined,
      pylon =
        parent && PYLONS.has(parent.type) ? parent : parts.find(c => c.parent === p.id && PYLONS.has(c.type)),
      toPylon = pylon
        ? new T.Vector3(pylon.p[0] - p.p[0], pylon.p[1] - p.p[1], pylon.p[2] - p.p[2]).applyQuaternion(
            new T.Quaternion().setFromEuler(new T.Euler(p.r[0], p.r[1], p.r[2])).invert()
          )
        : null;
    // Only a pylon beside the nacelle, not one ahead of or behind it.
    const across = toPylon ? Math.hypot(toPylon.x, toPylon.z) : 0;
    fairing.visible = !!toPylon && across > Math.abs(toPylon.y);
    if (toPylon && fairing.visible) fairing.rotation.y = Math.atan2(toPylon.x, toPylon.z);
  }
}

interface EngineState {
  universalTime: number;
  crashed: boolean;
  started: boolean;
  throttle: number;
  active: ReadonlySet<string>;
  engineThrust: ReadonlyMap<string, number>;
  telemetry: {surfaceSpeed?: number; contacts: number};
}
/**
 * Turns a nacelle's fan on the flight's own clock (a paused flight stands still). Running, its spool follows
 * idle plus the throttle with the lag of a real engine (about five seconds from idle to take-off); off, the
 * fan windmills with the airspeed and stops when the craft does. Allocates nothing.
 */
export function updateFan(o: T.Object3D | undefined, f: EngineState, id: string) {
  const fan = o && fans.get(o);
  if (!fan) return;
  const dt = fan.time === null ? 0 : Math.min(0.5, Math.max(0, f.universalTime - fan.time));
  fan.time = f.universalTime;
  const thrust = f.engineThrust.get(id) ?? 0,
    // A started engine at idle gives no thrust here, but turns; one starved at open throttle has flamed out.
    running = !f.crashed && f.started && f.active.has(id) && (thrust > 0 || f.throttle < 0.01),
    windmill = f.crashed ? 0 : Math.min(WINDMILL_MAX, (f.telemetry.surfaceSpeed ?? 0) * WINDMILL_PER_SPEED),
    target = running ? IDLE + (1 - IDLE) * Math.min(1, Math.max(0, f.throttle)) : windmill,
    lag = target > fan.spool ? SPOOL_UP : SPOOL_DOWN;
  fan.spool = target + (fan.spool - target) * Math.exp(-dt / lag);
  const step = Math.min(fan.spool * DRAWN_SPEED * dt, MAX_STEP);
  // Negative about +Y: the blades' leading edges (their forward edges) advance.
  fan.rotor.rotation.y = (fan.rotor.rotation.y - step) % (2 * Math.PI);
}
/** The spool (0 to 1) a nacelle's fan stands at, for checks; null for a part without a fan. */
export function fanSpool(o: T.Object3D): number | null {
  return fans.get(o)?.spool ?? null;
}
