import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {PARTS, part, preset} from '../dist/catalog.js';
import {
  climbStability,
  straightUp,
  flightGrip,
  DESIGN_LIMIT,
  SAFE,
  UNSTABLE
} from '../dist/aero-stability.js';
import {airCheck} from '../dist/aero-panel.js';
import {beginnerRocket} from '../dist/beginner-craft.js';
import {climbAim, climbCoach} from '../dist/climb-coach.js';
import {attitudeHelp, readAttitude, sasStateText} from '../dist/attitude-state.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {bodyUp} from '../dist/celestial.js';
/** The rocket a play-tester built: pod, one upper tank, `tanks` lower ones, with or without tail fins. */
function stack({fins = 0, tanks = 3} = {}) {
  const types = ['capsule', 'decoupler', 'tank', 'engineVacMedium', 'decoupler'],
    stages = [0, 2, 0, 1, 1],
    out = [];
  for (let i = 0; i < tanks; i++) types.push('tank');
  types.push('engineSeaMedium');
  let y = 0;
  for (const [i, type] of types.entries()) {
    const h = PARTS[type].size[1];
    if (i) y -= h / 2;
    out.push(part(type, [0, y, 0], [0, 0, 0], out.at(-1)?.id ?? null, stages[i] ?? 0));
    y -= h / 2;
  }
  if (fins) {
    const body = out.filter(p => p.type === 'tank').at(-1),
      rocket = preset('rocket');
    for (const f of rocket.filter(p => p.type === 'fin').slice(0, fins)) {
      const base = rocket.find(p => p.id === f.parent);
      out.push(
        part(
          'fin',
          [f.p[0] - base.p[0], body.p[1] + f.p[1] - base.p[1], f.p[2] - base.p[2]],
          [...f.r],
          body.id
        )
      );
    }
  }
  return out;
}
const withoutFins = parts => parts.filter(p => !PARTS[p.type].wing);
const share = parts => climbStability(parts).worst.share;
test('Examples that climb to orbit are stable, finless stacks are not', () => {
  for (const kind of [
    'atlas',
    'tug-launcher',
    'asparagus',
    'rocket',
    'launcher',
    'returner',
    'lunar-expedition',
    'lunar-surface-expedition'
  ]) {
    const parts = preset(kind),
      climb = climbStability(parts);
    assert.ok(climb.worst.share < 1, `${kind}: ${climb.worst.share}`);
    assert.deepEqual(airCheck(parts, climb), [true, '大気の中で姿勢をたもてる'], kind);
  }
  assert.ok(share(beginnerRocket()) < 1, String(share(beginnerRocket())));
  assert.ok(share(stack({fins: 4})) < 0.6);
  for (const parts of [stack(), stack({tanks: 1}), stack({tanks: 4}), withoutFins(preset('rocket'))])
    assert.ok(share(parts) > DESIGN_LIMIT + 0.1, String(share(parts)));
  // An aircraft, a boat and a craft that cannot lift itself have no climb.
  for (const kind of ['plane', 'boat']) assert.equal(climbStability(preset(kind)), null, kind);
});
test('The check names the speed, and leaves the remedy to the one place that has reckoned it; a hopper with legs is told its speed only', () => {
  const [ok, text] = airCheck(stack(), climbStability(stack()));
  assert.equal(ok, false);
  assert.match(
    text,
    /^空力的に不安定：全開で上昇すると 約[12]\d0 m\/s（高度 約[\d,]+ m）から空気に負けて転倒します$/
  );
  const hopper = preset('hopper');
  assert.equal(airCheck(hopper, climbStability(hopper))[0], true);
  assert.match(airCheck(hopper, climbStability(hopper))[1], /^低速の飛行向き：約\d+ m\/s/);
});
test('Fins move the centre of pressure under the centre of mass', () => {
  const at = parts => {
    const f = new Flight(parts, 'land');
    try {
      return climbStability(parts).center - f.stats.com.y;
    } finally {
      f.dispose();
    }
  };
  assert.ok(at(stack()) > 2);
  assert.ok(at(stack({fins: 4})) < -1.5);
});
test('The coach keeps an unstable craft upright', () => {
  const state = {
    altitude: 3000,
    vertical: 300,
    apoapsis: 9000,
    periapsis: -590000,
    thrusting: true,
    uprightTo: 15200
  };
  assert.deepEqual([climbAim(state).phase, climbAim(state).tilt], ['up', 0]);
  const hint = climbCoach({...state, tilt: 1, heading: 90, leanKey: 'W', touch: false, engineReady: true});
  assert.match(hint.text, /^空力的に不安定：高度 約16 kmまで/);
  assert.equal(hint.key, '');
  assert.equal(climbAim({...state, uprightTo: undefined}).phase, 'turn');
});
/** Straight up at full thrust, the key for a lean held `press` s at 2 km; `help` from 2 s after the warning. */
function fly(parts, {press, help = null, until = 30}) {
  const f = new Flight(parts, 'land'),
    nose = () => new T.Vector3(0, 1, 0).applyQuaternion(f.q),
    out = {lost: null, texts: [], hint: '', held: false, widest: 0, tilt: 0};
  try {
    f.throttle = 1;
    f.stageNext();
    let started = null;
    for (let i = 0; i < 120 * 90; i++) {
      const t = i / 120;
      if (started === null && (f.orbit?.altitude ?? 0) >= 2000) started = t;
      const pressed = started !== null && t - started < press;
      if (help && out.lost !== null && t - out.lost > 2) help(f);
      f.step(1 / 120, pressed ? {pitch: -1} : {});
      if (i % 30 === 0) {
        if (i === 600) out.held = straightUp(f) !== null;
        const r = readAttitude(f, {manual: pressed, rails: false}),
          angle = T.MathUtils.radToDeg(
            nose().angleTo(surfaceRelativeVelocity(f.pos, f.vel, f.universalTime))
          );
        if (started !== null) out.widest = Math.max(out.widest, angle);
        if (r.losing) {
          out.lost ??= t;
          out.texts.push(sasStateText(r));
          out.hint ||= attitudeHelp(f, false)?.text ?? '';
        }
      }
      if (started !== null && t - started > until) break;
    }
    out.tilt = T.MathUtils.radToDeg(nose().angleTo(bodyUp(f.pos, f.universalTime)));
    return out;
  } finally {
    f.dispose();
  }
}
test('A finless stack leaned at 2 km turns over, is told so, and upright at half thrust it is righted', () => {
  const lost = fly(stack(), {press: 0.6, until: 6});
  assert.equal(lost.held, true);
  assert.ok(lost.widest > 90, String(lost.widest));
  assert.ok(lost.lost !== null);
  assert.ok(lost.texts.every(t => t === '舵が負けて回転中'));
  assert.match(lost.hint, /SAS「天頂」.*推力は半分/);
  const saved = fly(stack(), {
    press: 0.6,
    help: f => {
      f.sasMode = 'radial';
      f.throttle = 0.5;
    }
  });
  assert.ok(saved.tilt < 15, String(saved.tilt));
});
test('With tail fins the same press is held, and no example raises the alarm', () => {
  for (const [name, parts] of [
    ['fins', stack({fins: 4})],
    ...['atlas', 'asparagus', 'launcher', 'returner', 'lunar-expedition'].map(k => [k, preset(k)])
  ]) {
    const flight = fly(parts, {press: 0.6, until: 12});
    assert.equal(flight.held, false, name);
    assert.equal(flight.lost, null, name);
    assert.ok(flight.widest < 20, `${name}: ${flight.widest}`);
  }
  assert.ok(SAFE < UNSTABLE && UNSTABLE < DESIGN_LIMIT);
});
