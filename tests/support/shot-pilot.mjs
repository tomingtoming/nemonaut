// A pilot who does what the hint over the console asks and nothing else, and looks up only every few seconds. The keys and
// the moments are those of the game (shot-steer.ts, steer-key.ts); the flight is its physics.
import {fly} from './hall-craft.mjs';
import {spec} from '../../dist/catalog.js';
import {bodyUp} from '../../dist/celestial.js';
import {shotClimb} from '../../dist/climb-coach.js';
import {beginTrack, comeSoFar, fallAhead, fallsBurning, followTrack} from '../../dist/fall-ahead.js';
import {countLeanFrom, leanOf} from '../../dist/flight-lean.js';
import {followOverturn, noteMoment, recordOf} from '../../dist/flight-record.js';
import {LOOKED, shotCourse, shutDue, steerOf} from '../../dist/shot-steer.js';
import {climbSteering, shotKey} from '../../dist/steer-key.js';

const KEYS = {D: {yaw: 1}, A: {yaw: -1}, W: {pitch: 1}, S: {pitch: -1}},
  STEP = 1 / 60;
/** Numbers from 0 to 1, the same for the same seed. */
export const dice = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/**
 * `press`: how long he holds the key, given what is asked; `blind`: how long he then does not look (s). What came of it: how
 * far (m) it comes down, whether it ever turned over, and what he pressed.
 */
export const shotBy = (
  parts,
  aim,
  {press, blind},
  {throttle = 1, late = false, sees = 1.5, down = false} = {}
) =>
  fly(parts, 'land', f => {
    f.throttle = throttle;
    f.stageNext();
    f.step(STEP);
    beginTrack(f);
    countLeanFrom(f, bodyUp(f.pos, f.universalTime));
    const named = {lean: null, node: null},
      keys = [];
    let over = null,
      tumbled = false,
      second = 0,
      due = 0,
      most = 0;
    const last = Math.max(...parts.filter(p => spec(p).thrust).map(p => p.stage));
    const go = (seconds, input = {}) => {
      for (let t = 0; t < seconds - 1e-9 && !f.crashed && f.lastThrust > 0; t += STEP) {
        f.step(STEP, input);
        // (The hint asks for the next stage once this one is dry; he finds the key within a second.)
        if (!(f.lastThrust > 0) && !due && f.stage < last) {
          for (let i = 0; i < 60; i++) f.step(STEP);
          f.stageNext();
          for (let i = 0; i < 30; i++) f.step(STEP);
        }
        noteMoment(f, {pull: input.pitch ?? 0, side: input.yaw ?? 0, auto: false});
        over = followOverturn(recordOf(f), over);
        tumbled ||= over.over;
        if (due && f.time >= due) f.throttle = 0;
        if (f.time < second) continue;
        second = f.time + 1;
        followTrack(f);
        const now = fallAhead(f)?.distance ?? 0;
        most = Math.max(most, now);
        if (f.orbit.altitude < 25000 || most < 100000 || f.omega.length() > 0.1) continue;
        // (So many seconds after the hint he has seen it and found the key; one that goes out again he does not follow.)
        const hint = shutDue(fallsBurning(f, LOOKED));
        if (!hint) due = 0;
        else if (!due) due = f.time + sees;
      }
    };
    while (f.lastThrust > 0 && !f.crashed && f.time < 500) {
      const steer = steerOf(f, aim, late),
        climb = climbSteering(
          f,
          {
            ...{altitude: f.orbit.altitude, vertical: f.orbit.vertical, thrusting: true, reachesOrbit: true},
            ...{
              apoapsis: f.orbit.apoapsis,
              periapsis: f.orbit.periapsis,
              programme: shotClimb(aim, shotCourse(f))
            }
          },
          false,
          named
        );
      const leanKey = (steer.press && shotKey(f, steer.press === 'more', false, named)) || climb.leanKey;
      if (steer.press) {
        const held = press(steer);
        keys.push(`${f.time.toFixed(0)}s ${leanKey} ${held.toFixed(1)} at ${leanOf(f).toFixed(0)}`);
        go(held, KEYS[leanKey]);
        go(blind);
      } else go(0.5);
    }
    const came = fallAhead(f)?.distance ?? 0;
    // (All the way to the ground, with nobody at the keys.)
    for (let i = 0; down && !f.crashed && !f.landed && !f.telemetry.groundContact && i < 60 * 9000; i++) {
      f.step(STEP);
      if (i % 60 === 0) followTrack(f);
    }
    return {
      came,
      landed: down ? comeSoFar(f)?.distance : undefined,
      tumbled,
      keys,
      lean: leanOf(f),
      course: shotCourse(f)
    };
  });
