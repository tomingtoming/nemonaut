// The burn into orbit that was planned on the way to a planet, when the craft gets there with a stage that does not hold
// it: the plan keeps its world and goes on through the next stage (Vesper at Oboro, 2026-12-25).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {OBORO} from '../dist/bodies.js';
import {burnStages} from '../dist/burn-estimate.js';
import {preset, spec} from '../dist/catalog.js';
import {advanceChain, followFlight, orbitNow} from '../dist/chain-flight.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {keplerDrift} from '../dist/coast-orbit.js';
import {Flight} from '../dist/core.js';
import {
  addLater,
  chainOf,
  placedNode,
  captureEstimate,
  restoreChain,
  savedChain
} from '../dist/maneuver-chain.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {acrossText, moonStep, moonStepNode} from '../dist/moon-mission.js';
import {place} from './fixtures/landing.mjs';
/** Vesper on its way in, `lit` m/s left in the stage that burns. */
function arriving(lit = 570) {
  const f = new Flight(preset('oboro-expedition'), 'orbit', 1000);
  // The launcher's upper stage, which also sets out; the ship and the probe's own small stage follow.
  while (burnStages(f).length > 3 || !f.parts.some(p => f.active.has(p.id) && spec(p).thrust)) f.stageNext();
  f.detached = [];
  const rp = OBORO.radius + 140e3,
    v = Math.sqrt(850 ** 2 + (2 * OBORO.mu) / rp),
    at = keplerDrift(new T.Vector3(0, rp, 0), new T.Vector3(0, 0, v), OBORO.mu, -4 * 3600);
  place(f, OBORO, at.position, at.velocity);
  for (let i = 0; i < 60 && burnStages(f)[0].dv > lit; i++)
    for (const p of f.parts)
      if (
        f.networks.network.size &&
        [...f.active].some(id => f.networks.network.get(id)?.tanks.some(t => t.id === p.id))
      )
        f.fuel.set(p.id, f.fuel.get(p.id) * 0.95);
  f.step(1 / 120, {});
  return f;
}
test('Planned before, the burn into orbit is still one about Oboro once the craft is there', () => {
  const f = arriving(),
    o = orbitNow(f),
    placed = captureEstimate(o),
    [lit, next] = burnStages(f);
  assert.equal(o.bodyId, 'oboro');
  assert.ok(
    lit.dv < placed.deltaV && lit.dv + next.dv > placed.deltaV,
    lit.dv + ' ' + next.dv + ' ' + placed.deltaV
  );
  const chain = chainOf(f);
  chain.open = true;
  addLater(f, 1, placedNode(placed, null, f.time), {at: 'moon', body: 'oboro'});
  followFlight(f);
  assert.equal(chain.later[0].refusal, '');
  assert.equal(chain.later[0].orbit.bodyId, 'oboro');
  assert.match(acrossText(f, placed.deltaV), /次の段/);
  assert.equal(acrossText(f, 100), '');
  // Through a save.
  const g = {maneuver: null};
  restoreChain(g, JSON.parse(JSON.stringify(savedChain(f))));
  assert.equal(chainOf(g).later[0].place.body, 'oboro');
  assert.throws(() =>
    restoreChain(
      {maneuver: null},
      {...savedChain(f), plans: [{...savedChain(f).plans[0], place: {at: 'moon', body: 'x'}}]}
    )
  );
  assert.equal(advanceChain(f).kind, 'next');
  assert.equal(f.maneuver.capture.staged, true);
});
test('It burns through both stages by itself and ends in a round orbit', () => {
  const f = arriving();
  assert.equal(moonStep(f, orbitNow(f), OBORO).refusal, '');
  f.maneuver = moonStepNode(f, orbitNow(f), 'capture', OBORO);
  const s = new ManeuverSession(),
    stage = f.stage;
  s.start(f, {});
  const wait = f.maneuver.universalTime - f.universalTime - 300;
  for (let t = 0; t < 240; t += 1 / 60) {
    s.step(f, 1 / 60);
    f.step(1 / 60, {});
  }
  for (let left = wait - 240; left > 0; left -= 600)
    advanceCoastFleet(f, Math.min(600, left), {maxSteps: 9999});
  for (let t = 0; s.owner && t < 1500; t += 1 / 60) {
    s.step(f, 1 / 60);
    f.step(1 / 60, {});
  }
  const {periapsis, apoapsis} = orbitNow(f);
  assert.equal(s.state, 'complete', s.message);
  assert.ok(f.stage > stage, 'went on to the next stage');
  assert.ok(periapsis > 110e3 && apoapsis < 190e3, periapsis + ' x ' + apoapsis);
});
test('Where the next stage must be left to the player it says so before the plan is made', () => {
  const f = arriving(),
    chute = f.parts.find(p => spec(p).parachute);
  chute.stage = f.stage + 1;
  assert.match(moonStep(f, orbitNow(f), OBORO).refusal, /次の段でパラシュートが開きます/);
});
