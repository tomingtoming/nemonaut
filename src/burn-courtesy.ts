// Time warp before a burn no autopilot flies: the game returns to 1× once, a minute before the ignition,
// and says so; after that the player may warp on, past the burn too, as in KSP. A plan whose time has passed
// never holds the warp. Pure: the frame loop asks and applies it.
/** Seconds before the ignition of a planned burn, and of the transfer practice, at which fast time stops once. */
export const COURTESY_LEAD = 60,
  TRANSFER_LEAD = 15;
export interface PlannedFlight {
  universalTime: number;
  maneuver?: {complete?: boolean} | null;
  transferGuide?: {firstBurnTime: number | null; startTime: number} | null;
}
export class BurnCourtesy {
  private readonly announced = new WeakSet<object>();
  /** Whether the stop for this plan has been made (or was not needed). */
  passed(plan: object | null | undefined): boolean {
    return !!plan && this.announced.has(plan);
  }
  /**
   * Seconds that fast time may still pass before the stop: 0 when it is due, Infinity when none is ahead.
   * `ignitionIn`: seconds until the plan's ignition, asked for only when it matters.
   */
  budget(f: PlannedFlight, ignitionIn: () => number): number {
    const node = f.maneuver,
      guide = f.transferGuide,
      waits: number[] = [];
    if (node && !node.complete && !this.passed(node)) waits.push(until(ignitionIn(), COURTESY_LEAD));
    if (guide && guide.firstBurnTime === null && !this.passed(guide))
      waits.push(until(guide.startTime - f.universalTime, TRANSFER_LEAD));
    return Math.min(Infinity, ...waits);
  }
  /** The stop was made, or the vessel came this close at 1×. Only plans within their lead count. */
  announce(f: PlannedFlight, ignitionIn: () => number): void {
    const {maneuver: node, transferGuide: guide} = f;
    if (node && !node.complete && ignitionIn() <= COURTESY_LEAD + 1) this.announced.add(node);
    if (guide && guide.startTime - f.universalTime <= TRANSFER_LEAD + 1) this.announced.add(guide);
  }
  /** The stop another vessel's plan caused was made. */
  pass(f: PlannedFlight): void {
    if (f.maneuver) this.announced.add(f.maneuver);
    if (f.transferGuide) this.announced.add(f.transferGuide);
  }
}
const until = (ignitionIn: number, lead: number): number =>
  ignitionIn > 0 ? Math.max(0, ignitionIn - lead) : Infinity;
