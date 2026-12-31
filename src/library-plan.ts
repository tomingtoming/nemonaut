// The parts library once parts of any shape take the place of the stock bodies and wings: which stock part leaves the
// list and what stands in for it, the order of what stays, and the words it is all found by. One switch. A part that
// has left the list still exists: craft that use it load, fly and can be edited.
import {CATEGORIES, PARTS, type PartType} from './catalog.js';
import {wordsOf} from './part-search.js';

/** THE SWITCH. On: the stock bodies, wings and control surfaces are no longer offered (`RETIRED`). */
const SHAPES_ONLY = true;
/** Whether the library offers shapes only; `?library=shapes` and `?library=all` show either for a visit. */
export function shapesOnly(search: string = location.search): boolean {
  const asked = new URLSearchParams(search).get('library');
  return asked === 'shapes' || (asked !== 'all' && SHAPES_ONLY);
}
/** Every stock part that leaves the list, under the shape card (shape-cards.ts) that is there for it. */
const REPLACED: Readonly<Record<string, readonly PartType[]>> = {
  tank: ['tankSmall', 'tank', 'tankLarge', 'transportFuselage', 'fuselageLarge'],
  adapter: ['adapterSmall', 'adapterLarge', 'adapterXL', 'adapterXXL', 'adapterNacelle', 'lightNose'],
  nose: ['nose', 'noseSmall', 'noseLarge'],
  lightTail: ['lightTail'],
  tail: ['tailCone', 'transportTail', 'tailConeLarge'],
  bay: ['cargoBay'],
  fairing: ['fairingHalfSmall', 'fairingHalfMedium', 'fairingHalfLarge'],
  trunk: ['intake'],
  wing: [
    'wing',
    'wingStraight',
    'wingMid',
    'transportWingRoot',
    'transportWing',
    'wingLarge',
    'flap',
    'aileron',
    'aileronLarge',
    'flapLarge',
    'flaperonLarge'
  ],
  lightWing: ['lightWing'],
  delta: ['wingDelta'],
  movingFin: ['fin'],
  tailplane: [
    'stabilizer',
    'stabilizerThin',
    'lightTailplane',
    'transportStabilizer',
    'transportTailplane',
    'stabilizerLarge',
    'tailplaneLarge',
    'elevator',
    'lightElevator',
    'transportElevator',
    'transportTailElevator',
    'tailElevatorLarge',
    'elevatorLarge'
  ],
  fin: ['lightFin', 'rudder', 'lightRudder', 'rudderLarge']
};
/** Stock part → the card that stands in for it. */
export const RETIRED: ReadonlyMap<string, string> = new Map(
  Object.entries(REPLACED).flatMap(([card, types]) => types.map(type => [type, card] as const))
);
/** The names of what a card stands in for: whoever looks for an old part by name finds the new one. */
export const formerNames = (card: string): string =>
  (REPLACED[card] ?? []).map(type => `${PARTS[type].name} ${PARTS[type].code}`).join(' ');

interface Shelf {
  /** Its heading in the list. */
  name: string;
  cat: string;
  types: readonly PartType[];
}
const JETS = 'ジェットとプロペラ';
/** What stays, as one looks for it: by what it is for, small before large. */
const SHELVES: readonly Shelf[] = [
  {
    name: '海面用ロケットエンジン',
    cat: '推進',
    types: ['engineSeaSmall', 'engine', 'engineSeaMedium', 'engineSeaLarge', 'engineSeaXL', 'engineCluster']
  },
  {
    name: '真空用ロケットエンジン',
    cat: '推進',
    types: ['engineVacSmall', 'engineVacMedium', 'engineVacLarge', 'engineVacXL']
  },
  {name: '外付けタンク', cat: '燃料', types: ['tankSphere']},
  {name: '光るつぶ', cat: '燃料', types: ['kompeitoTank']},
  {name: '光るつぶで発電', cat: '装備', types: ['kompeitoGenerator']},
  {name: '固体ブースター', cat: '推進', types: ['srbSmall', 'srbMedium', 'srbLarge', 'escapeTower']},
  {
    name: JETS,
    cat: '推進',
    types: [
      'jet',
      'jetAfterburner',
      'transportJet',
      'jetLarge',
      'airscrewSmall',
      'airscrewPod',
      'airscrewLarge'
    ]
  },
  {name: '光で進む', cat: '推進', types: ['lightDrive']},
  {name: '分かれて回る船', cat: '構造', types: ['winchRing']},
  {name: '推力フレーム', cat: '構造', types: ['thrustFrameThree', 'thrustFrameFour']},
  {
    name: '姿勢制御',
    cat: '推進',
    types: ['reactionWheelSmall', 'reactionWheel', 'reactionWheelLarge', 'rcs']
  },
  {
    name: '分離',
    cat: '構造',
    types: [
      'decouplerSmall',
      'decoupler',
      'decouplerLarge',
      'decouplerXL',
      'decouplerXXL',
      'radialDecoupler',
      'radialDecouplerPush',
      'boosterBrace'
    ]
  },
  {
    name: '再突入とドッキング',
    cat: '構造',
    types: ['heatShieldSmall', 'heatShield', 'heatShieldLarge', 'dockingPortSmall', 'dockingPort']
  },
  {name: '着陸脚', cat: '構造', types: ['landerLegSmall', 'landerLeg', 'landingLeg']},
  {
    name: 'エンジンパイロン',
    cat: '構造',
    types: ['pylonSweptSmall', 'pylonSwept', 'pylonFaired', 'enginePylon']
  },
  {
    name: '支柱と骨組み',
    cat: '構造',
    types: ['boom1', 'boom2', 'boom4', 'girder', 'truss', 'deckPanel', 'marineFrame']
  },
  {
    name: '飛行機の引き込み脚',
    cat: '走行',
    types: [
      'gearMainLight',
      'gearNoseLight',
      'gearMainTwin',
      'gearMainTwinBody',
      'gearNoseTwin',
      'gearBogie',
      'gearBogieBody',
      'gearNoseHeavy'
    ]
  },
  {name: '出したままの車輪', cat: '走行', types: ['lightMaingear', 'lightNosegear', 'maingear', 'nosegear']},
  {name: '探査車の車輪', cat: '走行', types: ['wheel', 'roverWheel']},
  {name: '帰還', cat: '装備', types: ['parachute', 'capsuleNose']},
  {
    name: '電源と放熱',
    cat: '装備',
    types: [
      'battery',
      'powerUnit',
      'solarDeck',
      'solar',
      'solarLarge',
      'solarArray',
      'radiator',
      'radiatorLarge'
    ]
  },
  {
    name: 'アンテナ',
    cat: '装備',
    types: ['whipAntenna', 'bladeAntenna', 'dishPost', 'dishSmall', 'dishLarge', 'satDome']
  },
  {
    name: '灯火',
    cat: '装備',
    types: ['navLightRed', 'navLightGreen', 'navLightWhite', 'strobe', 'floodlight', 'searchlight']
  },
  {
    name: '探査と作業',
    cat: '装備',
    types: ['cameraMast', 'armFolded', 'ladder', 'porch', 'rungs', 'rungsShort']
  },
  {
    name: '船体と浮き',
    cat: '船舶',
    types: [
      'floatSmall',
      'pontoon',
      'hullBow',
      'hullMid',
      'hullStern',
      'hullLarge',
      'keel',
      'ballast',
      'ballastLarge'
    ]
  },
  {
    name: 'スクリューと舵',
    cat: '船舶',
    types: ['propeller', 'screwLarge', 'screwShrouded', 'propellerLarge', 'rudderSpade', 'sternPlane']
  },
  {
    name: '潜水艦',
    cat: '船舶',
    types: ['pressureHull', 'bowResearch', 'bowSonar', 'sternSub', 'sail', 'sailLarge']
  },
  {
    name: '甲板の上',
    cat: '船舶',
    types: [
      'wheelhouse',
      'deckhouse',
      'shipMast',
      'funnel',
      'railing',
      'bollard',
      'windlass',
      'anchorPocket',
      'deckCrane',
      'rescueBoat'
    ]
  }
];
const SHELF_OF: ReadonlyMap<string, string> = new Map(
  SHELVES.flatMap(({name, types}) => types.map(type => [type, name] as const))
);
/** What a stock part is found by: its name and shelf, in Japanese and as shown, its code and everyday words. */
export function searchText(type: PartType, asShown: (text: string) => string = text => text): string {
  const {name, code} = PARTS[type],
    own = `${name} ${SHELF_OF.get(type) ?? ''}`;
  return `${own} ${asShown(own)} ${code} ${type} ${wordsOf(type)}`;
}
/** The heading over the cards of any shape. */
export const SHAPES_SHELF = '形を変えられる部品';
/** Heading of parts that no shelf names yet: new ones show without being entered here. */
const REST = 'そのほか';
export interface Row<Entry> {
  /** Null: the parts need no heading (their group is short). */
  heading: string | null;
  entries: Entry[];
}
/** The stock parts that are offered, on their shelves in order; `entries` are those that match group and search. */
export function onShelves<Entry extends readonly [type: string, part: {cat: string}]>(
  entries: readonly Entry[],
  /** In the hall of the aircraft what they fly with comes first. */
  aircraft = false
): Row<Entry>[] {
  const left = new Map(entries.filter(([type]) => !RETIRED.has(type)).map(e => [e[0], e])),
    rows: Row<Entry>[] = [];
  const cats = [...new Set([...CATEGORIES, ...entries.map(([, part]) => part.cat)])];
  for (const cat of cats) {
    const shelves = SHELVES.filter(s => s.cat === cat);
    if (aircraft) shelves.sort((a, b) => Number(b.name === JETS) - Number(a.name === JETS));
    for (const {name, types} of shelves) {
      const found = types.flatMap(type => {
        const entry = left.get(type);
        left.delete(type);
        return entry ? [entry] : [];
      });
      if (found.length) rows.push({heading: name, entries: found});
    }
    const rest = [...left.values()].filter(([, part]) => part.cat === cat);
    for (const [type] of rest) left.delete(type);
    if (rest.length) rows.push({heading: shelves.length ? cat + '：' + REST : cat, entries: rest});
  }
  return rows;
}
