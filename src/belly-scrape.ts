import type {Shaped} from './shape.js';
// Abrasion of a hull sliding on the ground: a belly landing, a craft dragged on its side. The solver already
// gives the sliding hull its friction (part-colliders.ts, measured as about 0.3 g of deceleration for a gear-up
// light jet); what it cannot do is wear the skin away. Each part that touches the ground at a sliding speed
// above SCRAPE.speed dissipates friction work, the share of the slide over that speed wearing its skin, and
// fails once that work passes SCRAPE.budget per kilogram of the part. A gear-up landing at an approach speed
// then grinds to a stop with its belly intact or barely so; sliding on at take-off speed, or under thrust,
// tears the touching parts away one after another. Wheels and landing legs are made to touch the ground and
// are not worn. No DOM, no import-time side effects.
import {type PartType, spec} from './catalog.js';

export const SCRAPE = {
  /** Sliding speed (m/s) under which a hull slides without wearing through: taxiing or tipping over. */
  speed: 20,
  /** Friction coefficient of a metal hull on concrete, for the work the slide does. */
  friction: 0.4,
  /** Friction work over the speed threshold (J) a part withstands per kilogram of its mass. */
  budget: 6000
};

/** Whether a part wears when it slides on the ground: everything but wheels and landing legs. */
export function scrapes(part: Shaped): boolean {
  const d = spec(part);
  return !d.wheel && !d.landingLeg;
}

export interface ScrapeContact {
  id: string;
  /** Normal force (N) of the ground on the part over the step. */
  load: number;
  /** Speed (m/s) of the part's centre along the ground. */
  slide: number;
  /** Mass (kg) of the part. */
  mass: number;
}

/**
 * Adds one step of abrasion to `wear` (J per kg of the part, by part id) and returns the parts it wore
 * through, each at most once. Parts that do not slide fast enough keep their wear; nothing heals.
 */
export function scrapeStep(
  wear: Map<string, number>,
  contacts: readonly ScrapeContact[],
  dt: number
): string[] {
  const failed: string[] = [];
  for (const {id, load, slide, mass} of contacts) {
    if (!(load > 0) || !(slide > SCRAPE.speed) || !(mass > 0) || !(dt > 0)) continue;
    const before = wear.get(id) ?? 0,
      after = before + (SCRAPE.friction * load * (slide - SCRAPE.speed) * dt) / mass;
    wear.set(id, after);
    if (before < SCRAPE.budget && after >= SCRAPE.budget) failed.push(id);
  }
  return failed;
}
