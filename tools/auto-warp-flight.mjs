// Flies an autopilot headless the way the frame loop does (src/frame-loop.ts): 60 frames a second of real
// time, the warp selection with its refusals, the on-rails coast above 50× and the fixed physics step
// below, with automatic time warp (src/auto-warp.ts) on or off. Used by tests/auto-warp-flight.test.mjs
// and to compare a flight with and without it:
//   node tools/auto-warp-flight.mjs            (after npm run build)
import {fileURLToPath} from 'node:url';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {WorldRuntime} from '../dist/world-runtime.js';
import {PhysicsClock, physicalWarpStop} from '../dist/physics-clock.js';
import {warpRefusal, burnWarpRefusal, ascentWarpRefusal} from '../dist/warp-refusal.js';
import {BurnCourtesy} from '../dist/burn-courtesy.js';
import {nodeTiming} from '../dist/node-timing.js';
import {maneuverWarpBudget, WARP_LEAD} from '../dist/maneuver-warp.js';
import {coastEligibility, advanceCoastFleet} from '../dist/coast-flight.js';
import {
  autoWarpIdle,
  decideAutoWarp,
  burnPhase,
  burnReady,
  ascentPhase,
  descentPhase,
  RailsRetry
} from '../dist/auto-warp.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {AscentSession} from '../dist/ascent-session.js';
import {ReturnPilot} from '../dist/return-pilot.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {lunarDeparturePlan, lunarDepartureNode} from '../dist/lunar-departure.js';

const FRAME = 1 / 60;
/**
 * Runs frames until `done()` or `limit` simulated seconds. `pilots` holds what the frame loop holds:
 * `maneuver` (ManeuverSession), `ascent` (AscentSession), `demo` (ReturnPilot). `manual(frame, warp)` may
 * return a warp the player selects by hand at that frame.
 */
export function flyFrames(f, pilots, {autoWarp, done, limit, manual}) {
  const world = new WorldRuntime(f),
    clock = new PhysicsClock(),
    courtesy = new BurnCourtesy(),
    start = f.universalTime,
    log = [];
  const rails = new RailsRetry();
  let warp = 1,
    memory = autoWarpIdle(),
    frames = 0,
    burnStart = null,
    circular = null,
    maxWarp = 1,
    status = '';
  while (!done() && f.universalTime - start < limit) {
    const byHand = manual?.(frames, warp);
    if (byHand !== undefined && byHand !== warp) warp = byHand;
    const session = pilots.maneuver,
      budget = maneuverWarpBudget(session, f),
      plan = session?.owner === f ? session.plan : null,
      wait = !plan
        ? null
        : session.lit
          ? 'burning'
          : plan.onAlignment
            ? 'aligning'
            : plan.startTime - f.universalTime,
      ignitionIn = () => nodeTiming(f)?.ignitionIn ?? Infinity,
      handBudget = plan ? Infinity : courtesy.budget(f, ignitionIn),
      passed = p => p === f.maneuver || p === f.transferGuide || courtesy.passed(p),
      ready = !!session && burnReady(session),
      ascentWait = () =>
        !pilots.ascent?.owner ? null : ascentPhase(pilots.ascent.pilot) ? 'coast' : 'powered',
      refusal = warpRefusal({
        docking: false,
        burn: burnWarpRefusal(wait, 10, ready),
        ascent: ascentWarpRefusal(ascentWait(), 10),
        autopilot: false,
        altitude: f.orbit?.altitude || 0,
        floor: Math.max(1000, f.orbit?.body.atmosphereTop ?? 70000),
        throttle: f.throttle,
        keys: false,
        crashed: f.crashed,
        touch: false
      }),
      physicalStop = physicalWarpStop(f, false, false) || burnWarpRefusal(wait, 2, ready),
      phase =
        burnPhase(session, f, WARP_LEAD) ??
        (pilots.ascent?.owner ? ascentPhase(pilots.ascent.pilot) : null) ??
        descentPhase(pilots.demo, pilots.demo instanceof ReturnPilot),
      decision = decideAutoWarp(memory, {
        enabled: autoWarp,
        phase,
        selected: warp,
        manual: byHand !== undefined,
        physicalStop,
        refusal,
        railsBlocker:
          phase && !refusal && autoWarp
            ? (coastEligibility(f, {input: !!pilots.demo, passed}) ??
              (rails.waits(f.vesselId, f.universalTime) ? 'near' : ''))
            : ''
      });
    memory = decision.memory;
    if (decision.warp !== null) {
      warp = decision.warp;
      clock.reset();
    }
    if (decision.status !== null) status = decision.status;
    if ([2, 4].includes(warp) ? !!physicalStop : !!refusal) warp = 1;
    else if (handBudget <= 0) {
      warp = 1;
      courtesy.announce(f, ignitionIn);
    }
    const selected = warp;
    maxWarp = Math.max(maxWarp, selected);
    if (log.at(-1)?.warp !== selected)
      log.push({time: f.universalTime - start, real: frames * FRAME, warp: selected, status});
    if (selected > 50) {
      clock.reset();
      world.replace(f);
      const result = world.coast(Math.max(0.000001, Math.min(FRAME * selected, budget, handBudget)), {
        input: !!pilots.demo,
        maxSteps: 64,
        passed
      });
      if (result.reason) {
        warp = 1;
        rails.refused(f.vesselId, f.universalTime, result.advanced);
      }
    } else
      clock.advance(FRAME, selected, step => {
        if (pilots.demo && !pilots.demo.done) pilots.demo.update(f);
        session?.step(f, step);
        pilots.ascent?.step(f, step);
        if (burnStart === null && f.throttle > 0 && session?.state === 'burning') burnStart = f.universalTime;
        // The ascent's circularisation: planned when the coast ends, burning from its first thrust after it.
        if (pilots.ascent?.pilot?.insertion === 'circularise') {
          circular ??= {planned: pilots.ascent.pilot.ignition, start: null};
          if (f.universalTime >= circular.planned && f.throttle > 0) circular.start ??= f.universalTime;
        }
        world.replace(f);
        world.step(step);
        if (
          selected > 1 &&
          (physicalWarpStop(f, false, false) ||
            (session?.owner === f &&
              burnWarpRefusal(
                session.lit
                  ? 'burning'
                  : session.plan.onAlignment
                    ? 'aligning'
                    : session.plan.startTime - f.universalTime,
                2,
                burnReady(session)
              )) ||
            (selected > 4 && ascentWarpRefusal(ascentWait(), selected)))
        ) {
          warp = 1;
          return false;
        }
      });
    frames++;
  }
  return {
    real: frames * FRAME,
    simulated: f.universalTime - start,
    burnStart,
    circular,
    maxWarp,
    log,
    warp,
    memory,
    status,
    orbit: f.orbit && {
      periapsis: f.orbit.periapsis,
      apoapsis: f.orbit.apoapsis,
      eccentricity: f.orbit.eccentricity,
      energy: f.orbit.energy,
      bodyId: f.orbit.bodyId
    },
    fuel: f.fuelRatio
  };
}
/** A 30 m/s prograde burn `ahead` seconds from now, flown by the automatic burn from a 100 km orbit. */
export function burnFlight({
  autoWarp,
  craft = 'rocket',
  stages = 1,
  throttle = 0.1,
  ahead = 1500,
  dv = 30,
  manual
}) {
  const f = new Flight(preset(craft), 'orbit');
  try {
    for (let i = 0; i < stages; i++) f.stageNext();
    f.maneuver = createManeuverNode(
      maneuverPreview(
        f.pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)),
        f.vel,
        {universalTime: f.universalTime + ahead},
        dv,
        f.universalTime
      ),
      f.time
    );
    const maneuver = new ManeuverSession();
    maneuver.start(f, {throttle});
    const planned = maneuver.plan.startTime,
      result = flyFrames(f, {maneuver}, {autoWarp, manual, done: () => !maneuver.owner, limit: ahead + 600});
    return {
      ...result,
      state: maneuver.state,
      message: maneuver.message,
      planned,
      late: result.burnStart === null ? null : result.burnStart - planned,
      remaining: Math.hypot(...f.maneuver.remaining)
    };
  } finally {
    f.dispose();
  }
}
/**
 * The Luna Expedition preset from a parking orbit: the planned Moon transfer burn flown by the automatic
 * burn, planned `delay` seconds after the start (a player takes a moment; the stack then swings).
 */
export function moonTransferFlight({autoWarp, delay = 0}) {
  const f = new Flight(preset('lunar-expedition'), 'orbit');
  try {
    f.stageNext();
    for (let t = 0; t < delay; t += FRAME) f.step(FRAME);
    const departure = lunarDeparturePlan(f);
    if (!departure.ready) throw Error(departure.warnings.join(','));
    f.maneuver = lunarDepartureNode(departure, f);
    const maneuver = new ManeuverSession();
    maneuver.start(f);
    const planned = maneuver.plan.startTime,
      wait = planned - f.universalTime,
      result = flyFrames(f, {maneuver}, {autoWarp, done: () => !maneuver.owner, limit: wait + 1500});
    return {
      ...result,
      state: maneuver.state,
      message: maneuver.message,
      wait,
      planned,
      late: result.burnStart === null ? null : result.burnStart - planned,
      predicted: departure.finite?.closest?.altitude ?? null,
      moonPeriapsis: moonArrival(f)
    };
  } finally {
    f.dispose();
  }
}
/** Coasts to the Moon's sphere of influence and returns the periapsis there (m), null if it is not reached. */
function moonArrival(f) {
  if (advanceCoastFleet(f, 50000, {maxSteps: 10000}).reason !== '月重力圏の境界') return null;
  for (let i = 0; i < 120 && f.orbit.bodyId !== 'moon'; i++) f.step(1);
  return f.orbit.bodyId === 'moon' ? f.orbit.periapsis : null;
}
/** The launcher from the pad to a circular orbit by the orbital ascent. */
export function ascentFlight({autoWarp, craft = 'launcher', altitude = 120000, inclination = 0}) {
  const f = new Flight(preset(craft), 'land');
  try {
    const ascent = new AscentSession();
    ascent.start(f, {altitude, inclination});
    const result = flyFrames(f, {ascent}, {autoWarp, done: () => !ascent.owner, limit: 1300});
    return {...result, state: ascent.state, message: ascent.message, universalTime: f.universalTime};
  } finally {
    f.dispose();
  }
}
/** The returner from orbit to the ground by the return demonstration. */
export function returnFlight({autoWarp}) {
  const f = new Flight(preset('returner'), 'orbit');
  try {
    const demo = new ReturnPilot();
    const result = flyFrames(f, {demo}, {autoWarp, done: () => demo.done || f.crashed, limit: 4000});
    return {
      ...result,
      done: demo.done,
      landed: f.landed,
      crashed: f.crashed,
      parts: f.parts.length,
      universalTime: f.universalTime,
      position: f.pos.toArray()
    };
  } finally {
    f.dispose();
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const which = process.argv.slice(2);
  for (const [name, fly] of [
    ['burn', burnFlight],
    ['moon', moonTransferFlight],
    ['ascent', ascentFlight],
    ['return', returnFlight]
  ]) {
    if (which.length && !which.includes(name)) continue;
    for (const autoWarp of [false, true]) {
      const began = Date.now(),
        {log, memory, ...r} = fly({autoWarp});
      console.log(JSON.stringify({name, autoWarp, ...r, cpuSeconds: (Date.now() - began) / 1000}));
      if (autoWarp) for (const entry of log) console.log('   ', JSON.stringify(entry));
    }
  }
}
