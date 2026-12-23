// What day and night are like at an observation site, for the comparison the two observations are made for:
// how high the sun stands, what the observer's panels give and how warm its inside gets.
// Nothing is estimated here: the day is run through with the functions that fly it (the sun's direction and
// the shadow and the panels of power.ts, the heat loop of vessel-heat.ts). The air of this planet is equally
// warm by day and by night, and at the equator both are equally long: neither is in the table. Pure: no DOM.
import {Quaternion, Vector3} from 'three';
import {deliverySitePosition, type DeliverySite} from './delivery-sites.js';
import {bodyUp} from './celestial.js';
import {inEclipse, solarGeneration, SUN_DIRECTION, type PowerPart} from './power.js';
import {atmosphere} from './planet.js';
import {OBSERVATION_POWER} from './observation.js';
import {PRIMARY_ROTATION_PERIOD, surfaceOrientation} from './surface-frame.js';
import {VESSEL_HEAT, vesselHeatStep} from './vessel-heat.js';
export interface Period {
  /** The sun's highest stand by day, its lowest by night (degrees over the horizon). */
  sun: number;
  /** The most the panels give (EC/s); null without the observer. */
  power: number | null;
  /** The warmest inside by day, the coldest by night (K); null without the observer. */
  inside: number | null;
}
export interface DayNight {
  day: Period;
  night: Period;
}
/** The observer as it stands: live, or as the world has it saved. */
export interface Observer {
  parts: readonly PowerPart[];
  q: Quaternion | readonly [number, number, number, number];
  universalTime: number;
}
/** Steps of one day: a minute each. */
const STEPS = 360;
export function dayAndNight(site: DeliverySite, observer: Observer | null, now: number): DayNight {
  const step = PRIMARY_ROTATION_PERIOD / STEPS,
    air = atmosphere(0),
    day: Period = {sun: -90, power: observer && 0, inside: observer && -Infinity},
    night: Period = {sun: 90, power: observer && 0, inside: observer && Infinity},
    q = observer && (observer.q instanceof Quaternion ? observer.q : new Quaternion(...observer.q)),
    from = observer?.universalTime ?? now;
  let inside: number = VESSEL_HEAT.initial;
  // The first day brings the heat loop to its daily round, the second is read.
  for (let i = 0; i < 2 * STEPS; i++) {
    const time = from + (i + 0.5) * step,
      at = deliverySitePosition(time, site),
      dark = inEclipse(at, time),
      period = dark ? night : day;
    if (observer)
      inside = vesselHeatStep(observer.parts, inside, step, {
        thrust: new Map(),
        consumption: OBSERVATION_POWER,
        eclipse: dark,
        density: air.density,
        airTemperature: air.temperature
      }).temperature;
    if (i < STEPS) continue;
    const sun = 90 - (bodyUp(at, time).angleTo(new Vector3().copy(SUN_DIRECTION)) * 180) / Math.PI,
      more = dark ? Math.min : Math.max;
    period.sun = more(period.sun, sun);
    if (!observer || !q) continue;
    const stands = surfaceOrientation(time - from).multiply(q);
    period.power = Math.max(period.power ?? 0, solarGeneration(observer.parts, at, stands, time));
    period.inside = more(period.inside ?? inside, inside);
  }
  return {day, night};
}
