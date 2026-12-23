// The chain of burns flown without the screen: plans added as the planner adds them, and a run of all of them as
// the automatic burn's window flies it (maneuver-panel.ts goOn), with the warp the game would allow between.
import assert from 'node:assert/strict';
import * as T from 'three';
import {attitudeReading} from '../dist/attitude-state.js';
import {advanceChain, burnSeconds, followFlight, orbitNow} from '../dist/chain-flight.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {captureBurnEstimate} from '../dist/lunar-capture.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {
  addLater,
  chainOf,
  orbitPoint,
  placeOf,
  planCount,
  planNumber,
  startChain
} from '../dist/maneuver-chain.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {goalPlan, plannerGoal, plannerPlan} from '../dist/maneuver-operations.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {vesselForecast} from '../dist/vessel-forecast.js';
export {attitudeReading};
/** The orbit the last plan leads to. */
export function lastOrbit(f) {
  const last = chainOf(f).later.at(-1);
  if (last) return last.orbit;
  return f.maneuver && !f.maneuver.complete ? vesselForecast(f, f.maneuver, orbitNow(f)).orbit : orbitNow(f);
}
const auto = (f, dv) => ((burnSeconds(f, dv) ?? 0) < 3 ? 0.1 : 1);
/** Adds a plan after the last: an operation of the planner, or `{at, burn}` by hand (`at` seconds on). */
export function append(f, request) {
  const first = !planCount(f),
    base = lastOrbit(f),
    {position, velocity} = orbitPoint(base),
    now = base.universalTime,
    lead = request.lead ?? 200;
  let location, components, goal;
  if (request.burn) {
    location = {universalTime: now + request.at};
    components = {prograde: 0, normal: 0, radial: 0, ...request.burn};
  } else {
    let plan = plannerPlan(base, {lead, ...request});
    goal = plannerGoal({...request});
    if (plan.time < lead) plan = goalPlan(base, goal, plan.time + base.period);
    location = {universalTime: now + plan.time};
    ({components} = plan);
  }
  const preview = maneuverPreview(position, velocity, location, components, now, 3),
    node = createManeuverNode(preview, f.time + now - f.universalTime),
    dv = preview.impulse.length();
  if (goal) node.goal = goal;
  node.executionThrottle = auto(f, dv);
  if (request.tolerance) node.tolerance = request.tolerance;
  if (first) startChain(f, node);
  else
    addLater(
      f,
      chainOf(f).later.length + 1,
      node,
      placeOf(base, node, now, {soon: request.schedule === 'soon', auto: true})
    );
  followFlight(f);
  return preview.orbit;
}
/** Every plan of the vessel in the order of the burns: its number, its Δv and the orbit it is to lead to. */
export const planned = f => [
  ...(f.maneuver && !f.maneuver.complete
    ? [
        {
          ...planNumber(f),
          deltaV: Math.hypot(...f.maneuver.impulse),
          orbit: vesselForecast(f, f.maneuver, orbitNow(f)).orbit
        }
      ]
    : []),
  ...chainOf(f).later.map((p, i) => ({
    ...planNumber(f, i + 1),
    deltaV: Math.hypot(...p.node.impulse),
    orbit: p.orbit,
    refusal: p.refusal
  }))
];
/**
 * Flies all plans. `control`: the player's keys at a step, `null` for none; `hook(f, session)` before every step,
 * returning 'stop' to press the stop and start again at once.
 */
export function runAll(f, {control = () => null, hook = () => {}, limit = 40 * 3600} = {}) {
  const burnt = [],
    session = new ManeuverSession(),
    engage = () => {
      const {maneuver: node} = f,
        fixed = node.capture || node.departure || node.returnPlan;
      f.throttle = 0;
      session.start(f, {
        throttle: fixed ? 1 : (node.executionThrottle ?? 1),
        timing: fixed ? 'start' : 'center'
      });
      chainOf(f).all = true;
    };
  let steps = 0,
    done = null;
  engage();
  const until = f.universalTime + limit;
  for (;;) {
    if (!session.owner) {
      assert.equal(session.state, 'complete', session.message);
      if (done !== f.maneuver) {
        done = f.maneuver;
        burnt.push({...planNumber(f), orbit: orbitNow(f), deltaV: Math.hypot(...f.maneuver.impulse)});
      }
      if (!chainOf(f).later.length) return burnt;
      const way = advanceChain(f);
      if (way.kind === 'wait') {
        // On to the Moon's sphere of influence.
        const left = way.arrival - f.universalTime;
        if (!(left > 5 && advanceCoastFleet(f, left, {maxSteps: 10000}).advanced > 0)) f.step(1 / 60);
        continue;
      }
      assert.equal(way.kind, 'next', way.reason);
      engage();
    }
    if (hook(f, session) === 'stop') {
      session.stop();
      engage();
    }
    const keys = control(f, session);
    session.step(f, 1 / 120, !!keys);
    f.step(1 / 120, keys ?? {});
    assert.ok(f.universalTime < until, 'the chain never ended: ' + session.message);
    const spare = session.owner ? session.plan.startTime - f.universalTime - 90 : 0;
    if (session.state === 'waiting' && ++steps % 120 === 0 && spare > 1 && f.omega.length() < 0.002)
      advanceCoastFleet(f, spare, {maxSteps: 10000});
  }
}
export const km = m => (Number.isFinite(m) ? (m / 1000).toFixed(2) : '—');
export {captureBurnEstimate, T};
