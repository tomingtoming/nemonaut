// A pilot who does what the hint over the console asks and nothing else, and looks up only every few seconds. The keys and
// the moments are those of the game (shot-steer.ts, steer-key.ts); the flight is its physics.
import {fly} from './hall-craft.mjs';
import {bodyUp} from '../../dist/celestial.js';
import {shotClimb} from '../../dist/climb-coach.js';
import {beginTrack, fallAhead, followTrack} from '../../dist/fall-ahead.js';
import {countLeanFrom, leanOf} from '../../dist/flight-lean.js';
import {followOverturn, noteMoment, recordOf} from '../../dist/flight-record.js';
import {pastItsBest, shotCourse, steerOf} from '../../dist/shot-steer.js';
import {climbSteering} from '../../dist/steer-key.js';

const KEYS = {D: {yaw: 1}, A: {yaw: -1}, W: {pitch: 1}, S: {pitch: -1}},
  STEP = 1 / 60;
/** Numbers from 0 to 1, the same for the same seed. */
export const dice = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/**
 * `press`: how long he holds the key, given what is asked; `blind`: how long he then does not look (s). What came of it: how
 * far (m) it comes down, whether it ever turned over, and what he pressed.
 */
export const shotBy = (parts, aim, {press, blind}, {throttle = 1} = {}) =>
  fly(parts, 'land', f => {
    f.throttle = throttle;
    f.stageNext();
    f.step(STEP);
    beginTrack(f);
    countLeanFrom(f, bodyUp(f.pos, f.universalTime));
    const named = {lean: null, node: null},
      falls = [],
      keys = [];
    let over = null,
      tumbled = false,
      second = 0,
      due = 0;
    const go = (seconds, input = {}) => {
      for (let t = 0; t < seconds - 1e-9 && !f.crashed && f.lastThrust > 0; t += STEP) {
        f.step(STEP, input);
        noteMoment(f, {pull: input.pitch ?? 0, side: input.yaw ?? 0, auto: false});
        over = followOverturn(recordOf(f), over);
        tumbled ||= over.over;
        if (f.time < second) continue;
        second = f.time + 1;
        followTrack(f);
        if (f.orbit.altitude < 25000) continue;
        falls.push(fallAhead(f)?.distance ?? 0);
        // (A second and a half after the hint he has found the key.)
        if (!due && f.omega.length() < 0.1 && pastItsBest(falls)) due = f.time + 1.5;
        if (due && f.time >= due) f.throttle = 0;
      }
    };
    while (f.lastThrust > 0 && !f.crashed && f.time < 500) {
      const steer = steerOf(f, aim),
        {leanKey} = climbSteering(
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
      if (steer.press) {
        const held = press(steer);
        keys.push(`${f.time.toFixed(0)}s ${leanKey} ${held.toFixed(1)} at ${leanOf(f).toFixed(0)}`);
        go(held, KEYS[leanKey]);
        go(blind);
      } else go(0.5);
    }
    return {came: fallAhead(f)?.distance ?? 0, tumbled, keys, lean: leanOf(f), course: shotCourse(f)};
  });
