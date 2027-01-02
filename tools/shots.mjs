// Fixed-viewpoint screenshots and frame-time measurements of the built game, for judging rendering
// changes before and after. Builds dist, serves it on a free port, drives one headless Chromium on the
// real GPU (refuses a software renderer unless --allow-software) and writes PNGs and metrics.json.
// Usage: node tools/shots.mjs <label> [--scenes=a,b] [--query=quality=low] [--out=artifacts/shots] [--no-build]
//   NODE_PATH must reach a `playwright` package (it is not a dependency of this repository).
// The page's modules are imported from the page itself (dist is unbundled), so the game needs no test hook.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {root, serve, launchBrowser, checkRenderer, allModels} from './shots-common.mjs';

const args = process.argv.slice(2),
  label = args.find(a => !a.startsWith('--')) ?? 'run',
  option = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3),
  only = option('scenes')?.split(','),
  query = option('query') ?? '',
  outDir = path.resolve(root, option('out') ?? 'artifacts/shots', label),
  // --settle=<s>: extra seconds before measuring (post-boot work: thumbnails, the flight-world prebuild).
  // --probe=<file>: instead of measuring, evaluates the file's text (an async function expression) in the
  // page once the scene stands, and prints what it returns.
  settle = Number(option('settle') ?? 0),
  // --motion=<n>: after each still, n more frames (<scene>-m<i>.png): two with the camera at rest, the
  // rest while it swings round its target, for judging what crawls, boils or trails in motion.
  motion = Number(option('motion') ?? 0),
  probe = option('probe'),
  // --setup=<file>: like --probe, but evaluated before the scene is measured and shot (to flip a switch
  // of the running game for an A/B picture); what it returns is printed.
  setup = option('setup'),
  width = Number(option('width') ?? 1600),
  height = Number(option('height') ?? 900);

/**
 * Scenes. `environment` starts a flight there (null: stay where `at` says); `time` is the universal time of
 * the launch or, as {sunElevation, setting}, the first time the launch site sees the sun at that angle;
 * `camera` places the eye around the craft: distance in metres, elevation above the local horizon and
 * azimuth from the sun's side (0: sun behind the camera, 180: looking toward the sun), in degrees.
 */
const SCENES = [
  {name: 'center', at: 'center'},
  // `view`: eye and target of the space-centre camera; `focus`: a facility to highlight.
  {
    name: 'center-high',
    at: 'center',
    view: [
      [290, 260, 360],
      [-20, 8, 25]
    ]
  },
  {
    name: 'center-low',
    at: 'center',
    view: [
      [60, 46, 330],
      [-10, 22, 0]
    ]
  },
  {
    name: 'center-coast',
    at: 'center',
    view: [
      [420, 120, -260],
      [40, 5, 20]
    ]
  },
  // The facility highlight (pad), on purpose.
  {
    name: 'center-focus',
    at: 'center',
    view: [
      [330, 110, 60],
      [100, 10, -60]
    ],
    focus: 'pad'
  },
  {name: 'workshop', at: 'workshop'},
  // Workshop views: `example` opens an example craft ([group, key] of the 見本機 dialog); `camera.fixed`
  // measures the azimuth from world +X instead of the sun, `camera.look` aims at a world point.
  {
    name: 'workshop-engine',
    at: 'workshop',
    camera: {fixed: true, look: [0, 0.7, 0], distance: 3.4, elevation: 4, azimuth: 55}
  },
  {name: 'workshop-low', at: 'workshop', camera: {fixed: true, distance: 13, elevation: 3, azimuth: -30}},
  {
    name: 'workshop-roof',
    at: 'workshop',
    camera: {fixed: true, look: [0, 9, 0], distance: 22, elevation: -18, azimuth: 20}
  },
  {
    name: 'workshop-sph',
    at: 'workshop',
    example: ['vehicle', 'sport-jet'],
    camera: {fixed: true, distance: 17, elevation: 14, azimuth: -40}
  },
  {
    name: 'workshop-big',
    at: 'workshop',
    example: ['vehicle', 'heavy-lifter'],
    camera: {fixed: true, distance: 78, elevation: 14, azimuth: 35}
  },
  {
    name: 'workshop-tall',
    at: 'workshop',
    example: ['rocket', 'moon-expedition'],
    camera: {fixed: true, distance: 30, elevation: 6, azimuth: 125}
  },
  // Part line-ups: `parts` replaces the craft by loose parts, [type, position, rotation (radians)].
  // With `assembled: true` the parts keep their relative heights (a posed aircraft, not a line-up).
  {
    name: 'parts-pods',
    at: 'workshop',
    parts: [
      ['capsule', [-2.4, 0.65, 0]],
      ['cockpit', [-0.8, 1, 0]],
      ['nose', [0.8, 0.5, 0]],
      ['probe', [2.4, 0.2, 0]],
      ['decoupler', [2.4, 0.75, 0]],
      ['dockingPort', [2.4, 1.25, 0]]
    ],
    camera: {fixed: true, look: [0, 0.75, 0], distance: 4.6, elevation: 12, azimuth: -75}
  },
  {
    name: 'parts-pods-back',
    at: 'workshop',
    parts: [
      ['capsule', [-2.4, 0.65, 0]],
      ['cockpit', [-0.8, 1, 0]],
      ['nose', [0.8, 0.5, 0]],
      ['probe', [2.4, 0.2, 0]],
      ['decoupler', [2.4, 0.75, 0]],
      ['dockingPort', [2.4, 1.25, 0]]
    ],
    camera: {fixed: true, look: [0, 0.75, 0], distance: 4.6, elevation: 20, azimuth: 110}
  },
  {
    name: 'parts-tanks',
    at: 'workshop',
    parts: [
      ['tankSmall', [-2.1, 0.5, 0]],
      ['adapterSmall', [-0.9, 0.3, 0]],
      ['decouplerSmall', [-0.9, 0.9, 0]],
      ['tank', [0.7, 1, 0]],
      ['ballast', [2.4, 0.5, 0]]
    ],
    camera: {fixed: true, look: [0.2, 0.8, 0], distance: 4.4, elevation: 10, azimuth: -70}
  },
  {
    name: 'parts-engines',
    at: 'workshop',
    parts: [
      ['engineSeaSmall', [-2.6, 0.4, 0]],
      ['engineVacSmall', [-1.7, 0.5, 0]],
      ['engineSeaMedium', [-0.4, 0.7, 0]],
      ['engine', [1.1, 0.6, 0]],
      ['engineVacMedium', [2.7, 0.9, 0]]
    ],
    camera: {fixed: true, look: [0.1, 0.75, 0], distance: 4.6, elevation: 8, azimuth: -80}
  },
  {
    name: 'parts-engines-low',
    at: 'workshop',
    parts: [
      ['engineSeaSmall', [-2.6, 0.4, 0]],
      ['engineVacSmall', [-1.7, 0.5, 0]],
      ['engineSeaMedium', [-0.4, 0.7, 0], [0.5, 0, 0]],
      ['engine', [1.1, 0.6, 0], [-2.2, 0, 0]],
      ['engineVacMedium', [2.7, 0.9, 0], [0.9, 0, 0]]
    ],
    camera: {fixed: true, look: [0.1, 0.75, 0], distance: 4.4, elevation: 25, azimuth: -100}
  },
  {
    name: 'parts-large',
    at: 'workshop',
    parts: [
      ['decouplerLarge', [-4.6, 0.2, 0]],
      ['adapterLarge', [-4.6, 1.1, 0]],
      ['engineSeaLarge', [-1.5, 1.2, 0]],
      ['engineVacLarge', [1.6, 1.5, 0]],
      ['tankLarge', [4.8, 2, 0]]
    ],
    camera: {fixed: true, look: [0.2, 1.6, 0], distance: 9.5, elevation: 8, azimuth: -75}
  },
  {
    name: 'parts-aero',
    at: 'workshop',
    parts: [
      ['wing', [-1.6, 1, 0], [1.1, 0, 0]],
      ['stabilizer', [1.2, 1.75, 0], [1.1, 0, 0]],
      ['elevator', [1.2, 1.2, 0], [1.1, 0, 0]],
      ['aileron', [1, 0.75, 0], [1.1, 0, 0]],
      ['rudder', [0.7, 0.3, 0], [1.1, 0, 0]],
      ['jet', [3.2, 0.6, 0], [0.5, 0, 0]]
    ],
    camera: {fixed: true, look: [0.6, 0.9, 0], distance: 4.8, elevation: 18, azimuth: -70}
  },
  {
    name: 'parts-aero-edge',
    at: 'workshop',
    parts: [
      ['wing', [-1.6, 1, 0], [0, 0, 0]],
      ['stabilizer', [1.2, 1.75, 0]],
      ['elevator', [1.2, 1.2, 0]],
      ['aileron', [1, 0.75, 0]],
      ['rudder', [0.7, 0.3, 0]],
      ['jet', [3.2, 0.6, 0], [-2.4, 0, 0]]
    ],
    camera: {fixed: true, look: [0.6, 0.9, 0], distance: 4.8, elevation: 30, azimuth: -20}
  },
  {
    name: 'parts-util',
    at: 'workshop',
    parts: [
      ['rcs', [-2.3, 0.3, 0]],
      ['battery', [-2.3, 1.0, 0], [1.2, 0, 0]],
      ['landingLeg', [-1.3, 0.8, 0]],
      ['wheel', [-0.3, 0.35, 0], [0, 0.9, 0]],
      ['parachute', [1, 0.2, 0]],
      ['dockingPort', [1, 0.9, 0], [1, 0, 0]],
      ['heatShield', [2.9, 1, 0], [-2.2, 0, 0]]
    ],
    camera: {fixed: true, look: [0.3, 0.7, 0], distance: 4.6, elevation: 16, azimuth: -75}
  },
  {
    name: 'parts-marine',
    at: 'workshop',
    parts: [
      ['pontoon', [-2, 1.5, 0], [0, 0.6, 0]],
      ['pontoon', [-0.6, 1.5, 0], [0, 2.6, 0]],
      ['propeller', [0.7, 0.35, 0], [0.5, 0, 0]],
      ['propeller', [0.7, 1.4, 0], [-2.4, 0, 0]],
      ['truss', [2, 0.5, 0]],
      ['solar', [2.6, 1.7, 0], [0.5, 0, 0]]
    ],
    camera: {fixed: true, look: [0.2, 1.1, 0], distance: 5.4, elevation: 16, azimuth: -75}
  },
  {
    name: 'parts-joints',
    at: 'workshop',
    parts: [
      ['tank', [0, 1, 0]],
      ['capsule', [0, 2.65, 0]],
      ['parachute', [0, 3.5, 0]],
      ['rcs', [0, 1.4, 0.865], [1.5708, 0, 0]],
      ['landingLeg', [0.95, 0.4, 0], [0, 1.5708, 0]],
      ['wing', [-1.625, 1, 0], [0, 3.14159, 0]],
      ['aileron', [-1.6, 0.05, 0], [0, 3.14159, 0]]
    ],
    camera: {fixed: true, look: [0, 1.7, 0], distance: 6.2, elevation: 12, azimuth: -60}
  },
  {
    name: 'parts-new',
    at: 'workshop',
    parts: [
      ['noseSmall', [-4.6, 0.25, 0]],
      ['boom1', [-4, 0.5, 0]],
      ['tailCone', [-3, 0.75, 0]],
      ['heatShieldSmall', [-1.4, 0.3, 0], [-2.2, 0, 0]],
      ['noseLarge', [0.8, 1, 0]],
      ['girder', [3, 2, 0]],
      ['deckPanel', [5, 1, 0], [1.2, 0, 0]],
      ['adapterXL', [8.4, 0.63, 0]],
      ['decouplerXL', [8.4, 1.8, 0]]
    ],
    camera: {fixed: true, look: [2, 1.2, 0], distance: 11, elevation: 12, azimuth: -75}
  },
  {
    name: 'parts-kit',
    at: 'workshop',
    parts: [
      ['radialDecoupler', [-4.4, 0.5, 0], [0, 0.6, 0]],
      ['dockingPortSmall', [-3.6, 0.3, 0], [0.8, 0, 0]],
      ['dishSmall', [-2.8, 0.2, 0]],
      ['whipAntenna', [-2.2, 0.5, 0]],
      ['floodlight', [-1.7, 0.15, 0]],
      ['cameraMast', [-1.1, 0.5, 0]],
      ['ladder', [-0.4, 1, 0]],
      ['dishLarge', [0.9, 0.4, 0]],
      ['radiator', [2.2, 1.6, 0], [0.5, 0, 0]],
      ['wingStraight', [4.6, 0.6, 0], [1.2, 0, 0]],
      ['wingMid', [4.9, 2.4, 0], [1.2, 0, 0]],
      ['wingDelta', [8, 2, 0], [1.2, 0, 0]]
    ],
    camera: {fixed: true, look: [1.6, 1.1, 0], distance: 9.5, elevation: 14, azimuth: -75}
  },
  {
    name: 'parts-fairing',
    at: 'workshop',
    parts: [
      ['tank', [0, 1, 0]],
      ['fairingHalfSmall', [0.46875, 3.5, 0]],
      ['fairingHalfSmall', [-0.46875, 3.5, 0], [0, 3.14159, 0]],
      ['fairingHalfMedium', [4, 3, 0], [0, 1.2, 0]]
    ],
    camera: {fixed: true, look: [1.5, 2.6, 0], distance: 13, elevation: 10, azimuth: -70}
  },
  {
    name: 'parts-fighter',
    at: 'workshop',
    parts: [
      ['cockpitFighter', [0, 1.5, 3.45], [1.5708, 0, 0]],
      ['intake', [0, 1.5, 1.7], [1.5708, 0, 0]],
      ['tank', [0, 1.5, 0.2], [1.5708, 0, 0]],
      ['jetAfterburner', [0, 1.5, -2], [1.5708, 0, 0]],
      ['wingDelta', [1.85, 1.5, -0.6], [1.5708, 0, 0]],
      ['wingDelta', [-1.85, 1.5, -0.6], [1.5708, 3.14159, 0]],
      ['solarLarge', [5.5, 3, -1], [0, 0, 1.5708]]
    ],
    camera: {fixed: true, look: [0.8, 1.5, 0.6], distance: 9, elevation: 22, azimuth: -35}
  },
  {
    name: 'parts-ship',
    at: 'workshop',
    parts: [
      ['hullBow', [0, 1.7, 3], [1.5708, 3.14159, 0]],
      ['hullStern', [0, 1.7, -3], [1.5708, 3.14159, 0]],
      ['deckhouse', [0, 4.8, -1], [1.5708, 3.14159, 0]],
      ['keel', [0, -0.4, 0], [1.5708, 3.14159, 0]],
      ['pressureHull', [8, 1.6, 0], [1.5708, 0, 0]],
      ['sail', [8, 3.8, 0], [1.5708, 3.14159, 0]],
      ['floatSmall', [5, 0.4, 3], [1.5708, 3.14159, 0]]
    ],
    camera: {fixed: true, look: [3, 2, 0], distance: 17, elevation: 14, azimuth: -55}
  },
  {
    name: 'parts-motors',
    at: 'workshop',
    parts: [
      ['srbMedium', [0, 3, 0]],
      ['srbSmall', [-1.3, 1.5, 0]],
      ['srbLarge', [2.6, 6, 0]],
      ['airscrewSmall', [-3.2, 1.2, 0], [1.2, 0, 0]],
      ['radiatorLarge', [-5.6, 3, 0]],
      ['airscrewLarge', [-10, 3, 0], [1.2, 0, 0]]
    ],
    camera: {fixed: true, look: [-2.5, 3.4, 0], distance: 17, elevation: 8, azimuth: -70}
  },
  // The light-aircraft family assembled as a high-wing four-seater (parts hang from the cabin).
  {
    name: 'parts-light',
    assembled: true,
    at: 'workshop',
    parts: [
      ['lightCabin', [0, 1.3, 0], [1.5708, 3.1416, 0]],
      ['lightNose', [0, 1.3, 1.4], [1.5708, 3.1416, 0]],
      ['airscrewSmall', [0, 1.3, 2.3], [1.5708, 3.1416, 0]],
      ['lightTail', [0, 1.3, -3.2], [1.5708, 3.1416, 0]],
      ['lightWing', [3.325, 1.93, 0.2], [1.5708, 0, 0]],
      ['lightWing', [-3.325, 1.93, 0.2], [1.5708, 3.1416, 0]],
      ['aileron', [4.9, 1.93, -0.7], [1.5708, 0, 0]],
      ['aileron', [-4.9, 1.93, -0.7], [1.5708, 3.1416, 0]],
      ['lightTailplane', [0.9, 1.6, -4.6], [1.5708, 0, 0]],
      ['lightTailplane', [-0.9, 1.6, -4.6], [1.5708, 3.1416, 0]],
      ['lightElevator', [0.9, 1.6, -5.15], [1.5708, 0, 0]],
      ['lightElevator', [-0.9, 1.6, -5.15], [1.5708, 3.1416, 0]],
      ['lightFin', [0, 2.45, -4.5], [1.5708, 1.5708, 0]],
      ['lightRudder', [0, 2.5, -5.175], [1.5708, 1.5708, 0]],
      ['lightNosegear', [0, 0.225, 1], [0, 0, 0]],
      ['lightMaingear', [0.9, 0.225, -0.4], [0, 0, 0]],
      ['lightMaingear', [-0.9, 0.225, -0.4], [0, 0, 0]]
    ],
    camera: {fixed: true, look: [0, 1.4, -1], distance: 13, elevation: 16, azimuth: -55}
  },
  {
    name: 'parts-light-side',
    assembled: true,
    at: 'workshop',
    parts: [
      ['lightCabin', [0, 1.3, 0], [1.5708, 3.1416, 0]],
      ['lightNose', [0, 1.3, 1.4], [1.5708, 3.1416, 0]],
      ['airscrewSmall', [0, 1.3, 2.3], [1.5708, 3.1416, 0]],
      ['lightTail', [0, 1.3, -3.2], [1.5708, 3.1416, 0]],
      ['lightWing', [3.325, 1.93, 0.2], [1.5708, 0, 0]],
      ['lightWing', [-3.325, 1.93, 0.2], [1.5708, 3.1416, 0]],
      ['aileron', [4.9, 1.93, -0.7], [1.5708, 0, 0]],
      ['aileron', [-4.9, 1.93, -0.7], [1.5708, 3.1416, 0]],
      ['lightTailplane', [0.9, 1.6, -4.6], [1.5708, 0, 0]],
      ['lightTailplane', [-0.9, 1.6, -4.6], [1.5708, 3.1416, 0]],
      ['lightElevator', [0.9, 1.6, -5.15], [1.5708, 0, 0]],
      ['lightElevator', [-0.9, 1.6, -5.15], [1.5708, 3.1416, 0]],
      ['lightFin', [0, 2.45, -4.5], [1.5708, 1.5708, 0]],
      ['lightRudder', [0, 2.5, -5.175], [1.5708, 1.5708, 0]],
      ['lightNosegear', [0, 0.225, 1], [0, 0, 0]],
      ['lightMaingear', [0.9, 0.225, -0.4], [0, 0, 0]],
      ['lightMaingear', [-0.9, 0.225, -0.4], [0, 0, 0]]
    ],
    camera: {fixed: true, look: [0, 1.4, 0], distance: 14, elevation: 1, azimuth: 90}
  },
  {name: 'pad-day', environment: 'land', camera: {distance: 19, elevation: 24, azimuth: 35}},
  {name: 'pad-wide', environment: 'land', camera: {distance: 160, elevation: 12, azimuth: 150}},
  {
    name: 'pad-dusk',
    environment: 'land',
    time: {sunElevation: 3, setting: true},
    camera: {distance: 30, elevation: 4, azimuth: 160}
  },
  {
    name: 'pad-night',
    environment: 'land',
    time: {sunElevation: -30, setting: true},
    camera: {distance: 26, elevation: 10, azimuth: 60}
  },
  {
    name: 'ascent',
    environment: 'land',
    keys: ['Space', 'z'],
    wait: 16,
    camera: {distance: 26, elevation: -20, azimuth: 60}
  },
  {
    name: 'ascent-high',
    environment: 'land',
    keys: ['Space', 'z'],
    wait: 45,
    camera: {distance: 30, elevation: 25, azimuth: 120}
  },
  // Effects. `early` takes the clean shot right after the keys, before measuring. A key given as
  // {key, hold} is held for that many milliseconds: Shift held from a standing
  // start leaves the engine burning at part throttle, too weak to lift off.
  {
    name: 'liftoff',
    environment: 'land',
    keys: ['Space', 'z'],
    wait: 0.1,
    early: true,
    camera: {distance: 13, elevation: 12, azimuth: 35}
  },
  {
    name: 'liftoff-night',
    environment: 'land',
    time: {sunElevation: -30, setting: true},
    keys: ['Space', 'z'],
    wait: 0.1,
    early: true,
    camera: {distance: 14, elevation: 6, azimuth: 60}
  },
  {
    name: 'ascent-night',
    environment: 'land',
    time: {sunElevation: -30, setting: true},
    keys: ['Space', 'z'],
    wait: 1,
    camera: {distance: 34, elevation: -12, azimuth: 60}
  },
  // `down` keys stay held while the scene is measured and shot (RCS translation fires only while held).
  {
    name: 'rcs-burst',
    example: ['practice', 'rcs'],
    environment: 'orbit',
    keys: ['r'],
    down: ['h', 'j'],
    wait: 1,
    camera: {distance: 9, elevation: 20, azimuth: 50}
  },
  {
    name: 'jet-takeoff',
    example: ['vehicle', 'sport-jet'],
    environment: 'runway',
    keys: ['Space', 'z'],
    wait: 3,
    camera: {distance: 11, elevation: 14, azimuth: 150}
  },
  {
    name: 'chute-drop',
    example: ['practice', 'recovery'],
    environment: 'drop',
    keys: ['h'],
    wait: 9,
    camera: {distance: 30, elevation: 5, azimuth: 40}
  },
  // Solid boosters: `craft` loads tools/shots-craft/<name>.json (two srbMedium on radial decouplers
  // beside a 1.25 m core; the second Space drops them).
  {
    name: 'srb-liftoff',
    craft: 'srb-pair',
    environment: 'land',
    keys: ['Space', 'z'],
    wait: 0.1,
    early: true,
    camera: {distance: 24, elevation: 8, azimuth: 35}
  },
  {
    name: 'srb-liftoff-night',
    craft: 'srb-pair',
    environment: 'land',
    time: {sunElevation: -30, setting: true},
    keys: ['Space', 'z'],
    wait: 0.1,
    early: true,
    camera: {distance: 24, elevation: 6, azimuth: 60}
  },
  {
    name: 'srb-ascent',
    craft: 'srb-pair',
    environment: 'land',
    keys: ['Space', 'z'],
    wait: 9,
    early: true,
    camera: {distance: 70, elevation: -8, azimuth: 60}
  },
  {
    name: 'srb-burnout',
    craft: 'srb-pair',
    environment: 'land',
    keys: ['Space', {key: 'z', hold: 40500}],
    wait: 0.2,
    early: true,
    camera: {distance: 30, elevation: 10, azimuth: 60}
  },
  {
    name: 'srb-separation',
    craft: 'srb-pair',
    environment: 'land',
    keys: ['Space', {key: 'z', hold: 43500}, 'Space'],
    wait: 0.3,
    early: true,
    camera: {distance: 30, elevation: 10, azimuth: 60}
  },
  {
    name: 'atlas-liftoff',
    example: ['rocket', 'crew-launcher'],
    environment: 'land',
    keys: ['Space', 'z'],
    wait: 3.5,
    early: true,
    camera: {distance: 80, elevation: 1, azimuth: 35}
  },
  {
    name: 'vacuum-burn',
    environment: 'orbit',
    keys: ['Space', 'z'],
    wait: 3,
    camera: {distance: 20, elevation: 15, azimuth: 70}
  },
  {name: 'runway', environment: 'runway', camera: {distance: 40, elevation: 5, azimuth: 100}},
  {
    name: 'runway-dusk',
    environment: 'runway',
    time: {sunElevation: 3, setting: true},
    camera: {distance: 45, elevation: 6, azimuth: 150}
  },
  {
    name: 'runway-night',
    environment: 'runway',
    time: {sunElevation: -30, setting: true},
    camera: {distance: 70, elevation: 9, azimuth: 80}
  },
  {
    name: 'pad-night-wide',
    environment: 'land',
    time: {sunElevation: -30, setting: true},
    camera: {distance: 120, elevation: 14, azimuth: 150}
  },
  // `camera.ground: [south, east]` aims at the sea-level point that far from the pad (the test craft
  // sinks, so the sea is looked at from the pad's flight); the sea begins 2 km south.
  {name: 'sea', environment: 'land', camera: {ground: [4000, 0], distance: 70, elevation: 9, azimuth: 170}},
  {name: 'underwater', environment: 'water', camera: {distance: 14, elevation: -35, azimuth: 120}},
  {name: 'orbit-day', environment: 'orbit', camera: {distance: 18, elevation: 25, azimuth: 30}},
  {name: 'orbit-limb', environment: 'orbit', camera: {distance: 18, elevation: 27, azimuth: 178}},
  {name: 'orbit-far', environment: 'orbit', camera: {distance: 900000, elevation: 20, azimuth: 60}},
  // The orbit starts over the day side whatever the time: far cameras go round to the terminator and
  // the night side.
  {name: 'orbit-terminator', environment: 'orbit', camera: {distance: 1500000, elevation: -28, azimuth: 150}},
  {
    name: 'orbit-night',
    environment: 'orbit',
    time: {sunElevation: -50, setting: true},
    camera: {distance: 18, elevation: 20, azimuth: 60}
  },
  {name: 'entry', environment: 'entry', wait: 25, camera: {distance: 16, elevation: 10, azimuth: 70}},
  {name: 'moon-surface', environment: 'moon-surface', camera: {distance: 24, elevation: 6, azimuth: 130}},
  {name: 'moon-orbit', environment: 'moon-orbit', camera: {distance: 18, elevation: 20, azimuth: 40}},
  // Sky, surface and Moon showcases. `toward: 'planet'` measures the azimuth from the planet's side.
  {name: 'pad-sky', environment: 'land', camera: {distance: 120, elevation: 1.5, azimuth: 205}},
  {
    name: 'pad-twilight',
    environment: 'land',
    time: {sunElevation: -5, setting: true},
    camera: {distance: 60, elevation: 2, azimuth: 170}
  },
  {
    name: 'coast',
    environment: 'land',
    camera: {ground: [2000, 300], distance: 900, elevation: 16, azimuth: 60}
  },
  {
    name: 'coast-high',
    environment: 'land',
    camera: {ground: [3000, 0], distance: 9000, elevation: 40, azimuth: 20}
  },
  {
    name: 'sea-dusk',
    environment: 'land',
    time: {sunElevation: 7, setting: true},
    camera: {ground: [5000, 0], distance: 80, elevation: 7, azimuth: 177}
  },
  {
    name: 'shore',
    environment: 'land',
    camera: {ground: [2000, 0], distance: 60, elevation: 12, azimuth: 120}
  },
  {name: 'orbit-nightside', environment: 'orbit', camera: {distance: 1900000, elevation: -52, azimuth: 180}},
  {name: 'orbit-down', environment: 'orbit', camera: {distance: 30, elevation: 75, azimuth: 20}},
  {name: 'orbit-dusk-side', environment: 'orbit', camera: {distance: 1700000, elevation: -40, azimuth: 120}},
  {
    name: 'moon-planet',
    environment: 'moon-surface',
    camera: {distance: 30, elevation: 3, azimuth: 180, toward: 'planet'}
  },
  {name: 'moon-low', environment: 'moon-surface', camera: {distance: 12, elevation: 1.5, azimuth: 20}},
  // Exhaust on the pad at part throttle (too weak to lift off): the ground cloud in its steady state, which
  // the lift-off scenes only pass through, so its cost can be measured and its look judged at leisure.
  {
    name: 'pad-burn',
    environment: 'land',
    keys: ['Space', {key: 'Shift', hold: 600}],
    wait: 5,
    camera: {distance: 19, elevation: 24, azimuth: 35}
  },
  {
    name: 'pad-burn-night',
    environment: 'land',
    time: {sunElevation: -30, setting: true},
    keys: ['Space', {key: 'Shift', hold: 600}],
    wait: 5,
    camera: {distance: 19, elevation: 22, azimuth: 60}
  },
  // Two seconds into a lift-off from further back: the cloud left on the pad and the young trail together.
  // A lofted cowling close up: coarse smooth surfaces are where the part shader's detail shows its seams.
  {
    name: 'parts-cowl',
    at: 'workshop',
    parts: [
      ['airscrewLarge', [0, 3, 0], [1.2, 0, 0]],
      ['airscrewSmall', [4.5, 1.2, 0], [1.2, 0, 0]]
    ],
    camera: {fixed: true, look: [0.5, 2.2, 0], distance: 10, elevation: 8, azimuth: -70}
  },
  {
    name: 'liftoff-wide',
    environment: 'land',
    keys: ['Space', 'z'],
    wait: 2,
    early: true,
    camera: {distance: 34, elevation: 2, azimuth: 35}
  },
  // The camera the game itself chooses when a flight starts (no `camera`): the player's first frame.
  {name: 'pad-default', environment: 'land'},
  {name: 'meridian-default', example: ['rocket', 'crew-launcher'], environment: 'land'},
  {name: 'runway-default', example: ['vehicle', 'sport-jet'], environment: 'runway'},
  {
    name: 'pad-default-dusk',
    environment: 'land',
    time: {sunElevation: 3, setting: true}
  },
  // Sky by itself: straight up (what the dome alone costs), a wide band of sky by day and toward a low sun.
  // (`camera.ground` takes a third number, the height of the aim point: the eye stays above the ground.)
  {
    name: 'sky-up',
    environment: 'land',
    camera: {ground: [150, 0, 400], distance: 396, elevation: -88, azimuth: 90}
  },
  {
    name: 'sky-day',
    environment: 'land',
    camera: {ground: [0, 0, 40], distance: 90, elevation: -24, azimuth: 115}
  },
  {
    name: 'sky-dusk',
    environment: 'land',
    time: {sunElevation: 4, setting: true},
    camera: {ground: [0, 0, 28], distance: 90, elevation: -16, azimuth: 160}
  },
  // The exhaust trail from the side and from far enough to see it whole: where it starts behind the flame,
  // how it widens, how it is lit (a liquid engine's thin trail and a solid motor's thick one).
  {
    name: 'ascent-trail',
    environment: 'land',
    keys: ['Space', 'z'],
    wait: 9,
    camera: {distance: 90, elevation: 4, azimuth: 70}
  },
  {
    name: 'srb-trail',
    craft: 'srb-pair',
    environment: 'land',
    keys: ['Space', 'z'],
    wait: 5,
    camera: {distance: 110, elevation: 4, azimuth: 70}
  },
  // The second moon (bodies.ts): on its ground, over it, and from between it and home.
  {
    name: 'icemoon-surface',
    environment: 'icemoon-surface',
    camera: {distance: 24, elevation: 6, azimuth: 130}
  },
  {name: 'icemoon-low', environment: 'icemoon-surface', camera: {distance: 12, elevation: 1.5, azimuth: 20}},
  {name: 'icemoon-orbit', environment: 'icemoon-orbit', camera: {distance: 18, elevation: 20, azimuth: 40}},
  {name: 'icemoon-far', environment: 'icemoon-orbit', camera: {distance: 160000, elevation: 35, azimuth: 60}}
];

if (!args.includes('--no-build')) {
  const {buildSite} = await import('./build.mjs');
  await buildSite({quiet: true});
}
const server = await serve(path.join(root, 'dist'));
const url = `http://127.0.0.1:${server.address().port}/?metrics=off${query ? '&' + query : ''}`;
const browser = await launchBrowser({uncapped: true});
const errors = [];
let failed = false;
try {
  const context = await browser.newContext({viewport: {width, height}, deviceScaleFactor: 1});
  const page = await context.newPage();
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', e => errors.push(String(e)));
  // A change of screen runs behind the veil (transition-veil.ts): over when body has no data-transit.
  const arrived = () => page.waitForFunction(() => !document.body.dataset.transit, null, {timeout: 60000});
  const open = async () => {
    // A fresh world for every scene: a craft left on the pad by the scene before blocks the next launch.
    // Cleared from a static file of the same origin, so no half-loaded game page is thrown away (its
    // aborted model downloads would be reported as console errors).
    await page.goto(new URL('/THIRD-PARTY-NOTICES.txt', url).href);
    await page.evaluate(() => localStorage.clear());
    const started = Date.now();
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('loading')?.hidden, null, {timeout: 60000});
    boots.push(Date.now() - started);
    await allModels(page);
    await page.waitForTimeout(1500);
  };
  const boots = [];
  await open();
  const gl = await checkRenderer(page, args.includes('--allow-software'));
  await mkdir(outDir, {recursive: true});
  const metrics = {label, gl, width, height, query, scenes: {}};
  /** Hides or shows everything but the two 3D canvases and their ancestors. */
  const setUi = visible =>
    page.evaluate(visible => {
      for (const e of document.body.querySelectorAll('*'))
        if (!e.matches('#scene, #centerScene') && !e.querySelector('#scene, #centerScene'))
          e.style.visibility = visible ? '' : 'hidden';
    }, visible);
  // Chromium does not wait for the GPU: with vsync off the page records frames far ahead (a burst of a few
  // hundred callbacks 0.3 ms apart) and then stalls for about a second while the GPU works them off. The
  // mean is therefore taken over whole burst-and-stall cycles, and gpuMs is the GPU time of the game's own
  // render call (EXT_disjoint_timer_query_webgl2; null where the extension is missing).
  const measure = () =>
    page.evaluate(async () => {
      const {state} = await import('./app-state.js');
      const {sceneCore} = await import('./scene.js');
      const view = state.atCenter ? state.centerView : sceneCore(),
        target = view.pipeline ?? view.renderer,
        gl = view.renderer.getContext(),
        ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'),
        render = target.render,
        queries = [],
        gpu = [];
      if (ext)
        target.render = function (...args) {
          for (let i = queries.length - 1; i >= 0; i--)
            if (gl.getQueryParameter(queries[i], gl.QUERY_RESULT_AVAILABLE)) {
              if (!gl.getParameter(ext.GPU_DISJOINT_EXT))
                gpu.push(gl.getQueryParameter(queries[i], gl.QUERY_RESULT) / 1e6);
              gl.deleteQuery(queries[i]);
              queries.splice(i, 1);
            }
          const query = queries.length < 4 ? gl.createQuery() : null;
          if (query) gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
          render.apply(this, args);
          if (query) {
            gl.endQuery(ext.TIME_ELAPSED_EXT);
            queries.push(query);
          }
        };
      const times = await new Promise(resolve => {
        const times = [];
        let last = performance.now();
        const start = last;
        const tick = now => {
          times.push(now - last);
          last = now;
          if (now - start < 3000) requestAnimationFrame(tick);
          else resolve(times.slice(1));
        };
        requestAnimationFrame(tick);
      });
      target.render = render;
      const stalls = times.flatMap((t, i) => (t > 250 ? [i] : [])),
        whole = stalls.length > 1 ? times.slice(stalls[0] + 1, stalls[stalls.length - 1] + 1) : times.slice(),
        mean = whole.reduce((a, b) => a + b, 0) / whole.length;
      times.sort((a, b) => a - b);
      gpu.sort((a, b) => a - b);
      return {
        frames: times.length,
        meanMs: +mean.toFixed(2),
        medianMs: +times[times.length >> 1].toFixed(2),
        p95Ms: +times[Math.floor(times.length * 0.95)].toFixed(2),
        gpuMs: gpu.length ? +gpu[gpu.length >> 1].toFixed(2) : null,
        // Spikes: GPU time of the slowest render calls (one query in four frames at most is sampled).
        gpuP95Ms: gpu.length ? +gpu[Math.floor(gpu.length * 0.95)].toFixed(2) : null,
        gpuMaxMs: gpu.length ? +gpu[gpu.length - 1].toFixed(2) : null
      };
    });
  const renderInfo = () =>
    page.evaluate(async () => {
      const {sceneCore} = await import('./scene.js');
      const {render, memory, programs} = sceneCore().renderer.info;
      return {
        calls: render.calls,
        triangles: render.triangles,
        geometries: memory.geometries,
        textures: memory.textures,
        programs: programs?.length ?? 0
      };
    });
  for (const scene of SCENES) {
    if (only && !only.includes(scene.name)) continue;
    const started = Date.now();
    try {
      await open();
      if (scene.at !== 'center') {
        await page.evaluate(() => document.getElementById('enterVAB').click());
        await arrived();
        await page.waitForTimeout(1500);
      }
      if (scene.example) {
        await page.evaluate(([group, key]) => {
          document.getElementById('examples').click();
          document.querySelector(`[data-example-group="${group}"]`).click();
          document.querySelector(`[data-example="${key}"]`).click();
          const modal = document.getElementById('modal');
          if (modal.open) modal.close();
        }, scene.example);
        await page.waitForTimeout(1500);
      }
      if (scene.craft) {
        // A craft the examples do not have, as the workshop holds it (parts with their attachments).
        const parts = JSON.parse(
          await readFile(path.join(root, 'tools', 'shots-craft', scene.craft + '.json'), 'utf8')
        );
        await page.evaluate(async parts => {
          (await import('./app-state.js')).state.parts = parts;
          (await import('./part-visuals.js')).rebuildCraft();
          (await import('./workshop-bay.js')).updateWorkshop();
        }, parts);
        await page.waitForTimeout(1000);
      }
      if (scene.parts) {
        await page.evaluate(
          async ({list, assembled}) => {
            const {state} = await import('./app-state.js');
            const {part} = await import('./catalog.js');
            const {rebuildCraft} = await import('./part-visuals.js');
            const parts = [];
            for (const [type, p, r] of list) parts.push(part(type, p, r ?? [0, 0, 0], parts[0]?.id ?? null));
            state.parts = parts;
            rebuildCraft();
            // Stand every part on the same ground whatever height the scene gave it: loose parts have no
            // attachment to hold them up, and a guessed height reads as hovering.
            const T = await import('three');
            const {objects} = await import('./scene.js');
            // A line-up grounds each part by itself; an `assembled` scene keeps the parts' relative heights
            // and stands the whole assembly on the floor (grounding its wing and tail one by one would
            // drop them to wheel level).
            const lowest = [];
            for (const p of parts) {
              const o = objects.get(p.id);
              if (!o) continue;
              const box = new T.Box3();
              o.traverseVisible(m => m.isMesh && box.expandByObject(m));
              if (box.isEmpty()) continue;
              if (assembled) lowest.push(box.min.y);
              else p.p[1] -= box.min.y;
            }
            if (assembled && lowest.length) for (const p of parts) p.p[1] -= Math.min(...lowest);
            rebuildCraft();
            // The hall, its floor height and the shadow fit follow the craft only through this.
            (await import('./workshop-bay.js')).updateWorkshop();
          },
          {list: scene.parts, assembled: !!scene.assembled}
        );
        await page.waitForTimeout(1000);
      }
      if (scene.environment) {
        await page.evaluate(
          async ({environment, time}) => {
            const {state} = await import('./app-state.js');
            if (time !== undefined) {
              let t = time;
              if (typeof time === 'object') {
                const {surfaceOrientation} = await import('./surface-frame.js');
                const {sunward} = await import('./celestial.js');
                const elevation = s =>
                  (Math.asin(
                    sunward(undefined, s).applyQuaternion(surfaceOrientation(s).invert()).normalize().y
                  ) *
                    180) /
                  Math.PI;
                t = 0;
                for (let s = 0; s < 43200; s += 20) {
                  const a = elevation(s),
                    b = elevation(s + 20);
                  const crossed = time.setting
                    ? a >= time.sunElevation && b < time.sunElevation
                    : a <= time.sunElevation && b > time.sunElevation;
                  if (crossed) {
                    t = s;
                    break;
                  }
                }
              }
              state.universalTime = t;
            }
            const select = document.getElementById('environment');
            select.value = environment;
            select.dispatchEvent(new Event('change', {bubbles: true}));
            document.getElementById('launch').click();
          },
          {environment: scene.environment, time: scene.time}
        );
        await arrived();
        await page.waitForTimeout(3000);
        for (const key of scene.keys ?? [])
          if (typeof key === 'string') await page.keyboard.press(key);
          else await page.keyboard.press(key.key, {delay: key.hold});
        for (const key of scene.down ?? []) await page.keyboard.down(key);
        await page.waitForTimeout((scene.wait ?? 2) * 1000);
      }
      if (scene.view)
        await page.evaluate(
          async ({view, focus}) => {
            const {state} = await import('./app-state.js');
            const center = state.centerView;
            center.camera.position.set(...view[0]);
            center.controls.target.set(...view[1]);
            center.controls.update();
            if (focus) center.focusFacility(focus);
          },
          {view: scene.view, focus: scene.focus}
        );
      const place = () =>
        page.evaluate(async camera => {
          if (!camera) return;
          const {sceneCore} = await import('./scene.js');
          const {SUNLIGHT} = await import('./sunlight.js');
          const {center} = await import('./planet.js');
          const T = await import('three');
          const {camera: eye, controls} = sceneCore();
          const up = eye.up.clone().normalize();
          if (camera.look) controls.target.fromArray(camera.look);
          if (camera.ground) {
            const {fixedToInertial} = await import('./surface-frame.js');
            const {state} = await import('./app-state.js');
            const [south, east, height = 0] = camera.ground;
            controls.target.copy(
              fixedToInertial(
                new T.Vector3(-south, 600000, east).normalize().multiplyScalar(600000 + height),
                state.flight.universalTime
              )
            );
          }
          const toward =
            camera.toward === 'planet' ? center.clone().sub(controls.target).normalize() : SUNLIGHT;
          let ahead = toward.clone().addScaledVector(up, -toward.dot(up));
          if (camera.fixed || ahead.lengthSq() < 1e-6)
            ahead = new T.Vector3(1, 0, 0).addScaledVector(up, -up.x);
          ahead.normalize();
          const side = new T.Vector3().crossVectors(up, ahead),
            el = (camera.elevation * Math.PI) / 180,
            az = (camera.azimuth * Math.PI) / 180;
          const offset = up
            .clone()
            .multiplyScalar(Math.sin(el))
            .addScaledVector(ahead, Math.cos(el) * Math.cos(az))
            .addScaledVector(side, Math.cos(el) * Math.sin(az));
          eye.position.copy(controls.target).addScaledVector(offset, camera.distance);
          controls.update();
        }, scene.camera);
      await place();
      if (scene.early) {
        // A transient (the first second of a lift-off): shot before the three seconds of measuring.
        await setUi(false);
        await page.waitForTimeout(450);
        await page.screenshot({path: path.join(outDir, scene.name + '.png')});
        await setUi(true);
      }
      if (setup) {
        const result = await page.evaluate(`(${await readFile(setup, 'utf8')})()`);
        if (result !== undefined) console.log(`${scene.name} setup: ${JSON.stringify(result)}`);
      }
      await page.waitForTimeout(700 + settle * 1000);
      if (probe) {
        const result = await page.evaluate(`(${await readFile(probe, 'utf8')})()`);
        console.log(`${scene.name}: ${JSON.stringify(result, null, 1)}`);
        continue;
      }
      const timing = await measure();
      await place();
      await page.waitForTimeout(300);
      const info = scene.at === 'center' ? null : await renderInfo();
      const sun =
        scene.environment &&
        (await page.evaluate(async () => {
          const {sceneCore} = await import('./scene.js');
          const {SUNLIGHT} = await import('./sunlight.js');
          return +(
            (Math.asin(sceneCore().camera.up.clone().normalize().dot(SUNLIGHT)) * 180) /
            Math.PI
          ).toFixed(1);
        }));
      await page.screenshot({path: path.join(outDir, scene.name + '-ui.png')});
      await setUi(false);
      await page.waitForTimeout(150);
      if (!scene.early) await page.screenshot({path: path.join(outDir, scene.name + '.png')});
      if (motion && scene.camera) {
        const camera = {...scene.camera};
        for (let i = 0; i < motion; i++) {
          if (i > 1) {
            camera.azimuth += 2.5;
            camera.elevation += 0.4;
            await page.evaluate(async c => {
              // The same placement as place(), from the current target.
              const {sceneCore} = await import('./scene.js');
              const {camera: eye, controls} = sceneCore();
              const offset = eye.position.clone().sub(controls.target),
                up = eye.up.clone().normalize();
              offset.applyAxisAngle(up, (2.5 * Math.PI) / 180);
              eye.position.copy(controls.target).add(offset);
              controls.update();
              void c;
            }, camera);
          }
          await page.screenshot({path: path.join(outDir, `${scene.name}-m${i}.png`)});
        }
      }
      await setUi(true);
      for (const key of scene.down ?? []) await page.keyboard.up(key);
      metrics.scenes[scene.name] = {...timing, ...info, sunElevation: sun ?? null};
      console.log(
        `${scene.name}: ${timing.meanMs} ms mean, ${timing.gpuMs ?? '?'} ms GPU, ${timing.p95Ms} ms p95, GPU p95 ${timing.gpuP95Ms ?? '?'} max ${timing.gpuMaxMs ?? '?'}` +
          (info ? `, ${info.calls} calls, ${info.triangles} tris` : '') +
          ` (${((Date.now() - started) / 1000).toFixed(0)} s)`
      );
    } catch (error) {
      failed = true;
      metrics.scenes[scene.name] = {error: String(error)};
      console.log(`${scene.name}: FAILED ${error}`);
    }
  }
  // Page load to the end of the loading screen (models, thumbnails), cache warm: median over the scenes.
  metrics.bootMs = boots.sort((a, b) => a - b)[boots.length >> 1];
  console.log(`boot: ${metrics.bootMs} ms median of ${boots.length}`);
  metrics.errors = errors;
  await writeFile(path.join(outDir, 'metrics.json'), JSON.stringify(metrics, null, 1));
  console.log(
    `console errors: ${errors.length}` + (errors.length ? '\n' + errors.slice(0, 10).join('\n') : '')
  );
  if (errors.length) failed = true;
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
