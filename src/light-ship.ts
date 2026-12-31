// The sample that only those see who have earned its parts (kompeito.ts): a ship put together in space, pushed by light, that
// parts in two on its cables and turns, so that its crew has weight on the way. Two halves, each small enough for a rocket of its
// own, joined at their ports: ahead the crew, its ring and what keeps them alive; behind three tanks, each on a drive.
import {CraftBuilder, body, round} from './craft-builder.js';
import {addPresets, type Part} from './catalog.js';

const WIDE = round(3.75),
  SLIM = round(2.5);
/** The half with the crew, down to its port. The pod in its nose is what comes home. */
function crewHalf(c: CraftBuilder, at: number): Part {
  const pod = c.root('capsuleWide', [0, at, 0]);
  c.join(pod, 'capsuleNose', {stage: 2}, 0);
  const shield = c.join(pod, 'heatShieldSmall'),
    away = c.join(shield, 'capsuleRing', {stage: 1}),
    neck = c.join(away, body(1.3, round(1.25), WIDE)),
    cabin = c.join(neck, body(4.2, WIDE, WIDE, {use: 'cabin'})),
    ring = c.join(cabin, 'winchRing'),
    // The other end of the cables: stores, then a slim back that carries the wings well clear of them.
    stores = c.join(ring, body(1.5, WIDE, WIDE)),
    waist = c.join(stores, body(0.9, WIDE, SLIM)),
    back = c.join(waist, body(3.6, SLIM, SLIM)),
    low = back.p[1];
  c.mount(back, 'solarLarge', [1.25, low - 0.5, 0], [1, 0, 0], {copies: 'mirror'});
  c.mount(back, 'radiatorLarge', [0, low - 0.2, 1.25], [0, 0, 1], {copies: '2'});
  c.mount(back, 'battery', [0.884, low + 1.2, 0.884], [1, 0, 1], {copies: '2'});
  c.mount(back, 'dishLarge', [0.884, low + 1.1, -0.884], [1, 0, -1]);
  for (const y of [1.3, -1.4]) c.mount(back, 'rcs', [1.03, low + y, 0.71], [1.03, 0, 0.71], {copies: '4'});
  return c.hang(c.join(back, body(0.7, SLIM, round(1.25))), 1, 'dockingPort', 1);
}
/** The half that pushes, from its port down. A core of its own flies it to the other. */
function drivingHalf(c: CraftBuilder, port: Part, first: number): void {
  const core = c.join(port, 'probe'),
    head = c.join(core, body(0.9, round(1.25), SLIM)),
    trunk = c.join(head, body(1.2, SLIM, SLIM)),
    frame = c.join(trunk, 'thrustFrameThree');
  c.mount(trunk, 'rcs', [0.884, trunk.p[1], 0.884], [1, 0, 1], {copies: '4'});
  c.mount(trunk, 'battery', [0, trunk.p[1], 1.25], [0, 0, 1], {copies: '2'});
  for (const node of [1, 2, 3]) {
    const tank = c.hang(frame, node, 'kompeitoTank', 0);
    c.join(tank, 'lightDrive', {stage: first, thrustLimit: 0.4});
  }
}
/** The whole ship as it goes on its way. */
export function lightShip(): Part[] {
  const c = new CraftBuilder('vab'),
    port = crewHalf(c, 26),
    other = c.hang(port, 0, 'dockingPort', 0);
  drivingHalf(c, other, 0);
  port.dockPartner = other.id;
  other.dockPartner = port.id;
  return c.done();
}
/** Each half alone, for the rocket that brings it up: its parts under `c`, and what the rocket holds it by. */
export const halves = {crew: crewHalf, driving: drivingHalf};
addPresets({'light-ship': lightShip});
