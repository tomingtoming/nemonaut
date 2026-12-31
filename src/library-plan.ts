// The parts library once parts of any shape take the place of the stock bodies and wings: which stock part leaves the
// list and what stands in for it, the order of what stays, and the words it is all found by. One switch. A part that
// has left the list still exists: craft that use it load, fly and can be edited.
import {PARTS, type PartType} from './catalog.js';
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

/** One heading of the list. A shelf nobody may see a part of is not there: neither its heading nor its filter. */
interface Shelf {
  /** Its heading in the list. */
  name: string;
  /** Its filter under the button, where the button already says the rest. */
  short?: string;
  /** Cards of any shape (shape-cards.ts), before the stock parts. */
  cards?: readonly string[];
  types: readonly PartType[];
}
export interface ShelfButton {
  id: string;
  name: string;
  /** What fits under its sign. */
  short: string;
  shelves: readonly Shelf[];
}
/** The button for everything. */
export const ALL = 'すべて';
/** The whole shelf by what one wants to do. Every part and card stands here exactly once (tests/library-plan.test.mjs). */
export const BUTTONS: readonly ShelfButton[] = [
  {
    id: 'crew',
    name: '操縦',
    short: '操縦',
    shelves: [
      {name: 'カプセル', types: ['capsule', 'capsuleEarly', 'capsuleWide']},
      {
        name: '操縦席',
        cards: ['deck'],
        types: ['cockpitFighter', 'cockpit', 'lightCabin', 'transportCockpit', 'cockpitLarge', 'marineCabin']
      },
      {name: '無人', types: ['probe', 'probeDeep']}
    ]
  },
  {
    id: 'body',
    name: '胴体・タンク',
    short: '胴体',
    shelves: [
      {name: 'タンク', cards: ['tank'], types: ['tankSphere', 'kompeitoTank']},
      {name: '胴体', cards: ['fuselage', 'lightTail', 'bay'], types: []},
      {name: '先端とつなぎ', cards: ['nose', 'tail', 'adapter'], types: []},
      {name: '段と荷物の覆い', short: '覆い', cards: ['interstage', 'skirt', 'fairing'], types: []},
      {name: 'カバーと飾り', cards: ['spine', 'strake', 'duct', 'blister'], types: []}
    ]
  },
  {
    id: 'rocket',
    name: 'ロケット',
    short: 'ロケット',
    shelves: [
      {
        name: '海面用ロケットエンジン',
        short: '海面用',
        types: [
          'engineSeaSmall',
          'engine',
          'engineSeaMedium',
          'engineSeaLarge',
          'engineSeaXL',
          'engineCluster'
        ]
      },
      {
        name: '真空用ロケットエンジン',
        short: '真空用',
        types: ['engineVacSmall', 'engineVacMedium', 'engineVacLarge', 'engineVacXL']
      },
      {name: '固体ブースター', short: '固体', types: ['srbSmall', 'srbMedium', 'srbLarge', 'escapeTower']},
      {name: '推力フレーム', types: ['thrustFrameThree', 'thrustFrameFour']},
      {name: '光で進む', types: ['lightDrive']}
    ]
  },
  {
    id: 'jet',
    name: 'ジェット・プロペラ',
    short: 'ジェット',
    shelves: [
      {
        name: 'ジェット',
        cards: ['trunk'],
        types: ['jet', 'jetAfterburner', 'transportJet', 'jetLarge']
      },
      {name: 'プロペラ', types: ['airscrewSmall', 'airscrewPod', 'airscrewLarge']},
      {name: '電動プロペラ', types: ['airscrewElectric', 'airscrewElectricLarge']},
      {
        name: 'エンジンパイロン',
        short: 'パイロン',
        types: ['pylonSweptSmall', 'pylonSwept', 'pylonFaired', 'enginePylon']
      }
    ]
  },
  {
    id: 'turn',
    name: '姿勢制御',
    short: '姿勢',
    shelves: [{name: '姿勢制御', types: ['reactionWheelSmall', 'reactionWheel', 'reactionWheelLarge', 'rcs']}]
  },
  {
    id: 'split',
    name: '分離・結合',
    short: '分離',
    shelves: [
      {
        name: '分離',
        types: [
          'decouplerSmall',
          'decoupler',
          'decouplerLarge',
          'decouplerXL',
          'decouplerXXL',
          'capsuleRing',
          'radialDecoupler',
          'radialDecouplerPush',
          'boosterBrace'
        ]
      },
      {name: 'ドッキング', types: ['dockingPortSmall', 'dockingPort']},
      {name: '分かれて回る船', types: ['winchRing']}
    ]
  },
  {
    id: 'land',
    name: '着陸・帰還',
    short: '着陸',
    shelves: [
      {name: '着陸脚', types: ['landerLegSmall', 'landerLeg', 'landingLeg']},
      {name: 'パラシュート', types: ['parachute', 'capsuleNose']},
      {name: '熱シールド', types: ['heatShieldSmall', 'heatShield', 'heatShieldLarge']}
    ]
  },
  {
    id: 'wing',
    name: '翼',
    short: '翼',
    shelves: [
      {name: '主翼', cards: ['wing', 'delta', 'lightWing', 'solarWing'], types: []},
      {name: '尾翼', cards: ['tailplane', 'fin', 'canard'], types: []},
      {name: 'フィン', cards: ['rocketFin', 'movingFin'], types: []}
    ]
  },
  {
    id: 'wheel',
    name: '車輪',
    short: '車輪',
    shelves: [
      {
        name: '飛行機の引き込み脚',
        short: '引き込み脚',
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
      {
        name: '出したままの車輪',
        short: '出したまま',
        types: ['lightMaingear', 'lightNosegear', 'maingear', 'nosegear', 'maingearLarge', 'nosegearLarge']
      },
      {name: '探査車の車輪', short: '探査車', types: ['wheel', 'roverWheel']}
    ]
  },
  {
    id: 'power',
    name: '電気・熱',
    short: '電気',
    shelves: [
      {name: '電源', types: ['battery', 'powerUnit', 'kompeitoGenerator']},
      {name: 'ソーラーパネル', short: 'ソーラー', types: ['solarDeck', 'solar', 'solarLarge', 'solarArray']},
      {name: '放熱', types: ['radiator', 'radiatorLarge']}
    ]
  },
  {
    id: 'radio',
    name: '通信・灯火',
    short: '通信',
    shelves: [
      {
        name: 'アンテナ',
        types: ['whipAntenna', 'bladeAntenna', 'dishPost', 'dishSmall', 'dishLarge', 'satDome']
      },
      {
        name: '灯火',
        types: ['navLightRed', 'navLightGreen', 'navLightWhite', 'strobe', 'floodlight', 'searchlight']
      },
      {name: 'カメラとアーム', types: ['cameraMast', 'armFolded']},
      {name: 'はしごと足場', types: ['ladder', 'porch', 'rungs', 'rungsShort']}
    ]
  },
  {
    id: 'frame',
    name: '骨組み',
    short: '骨組み',
    shelves: [
      {
        name: '支柱と骨組み',
        types: ['boom1', 'boom2', 'boom4', 'girder', 'truss', 'deckPanel', 'marineFrame']
      }
    ]
  },
  {
    id: 'ship',
    name: '船・潜水艦',
    short: '船',
    shelves: [
      {
        name: '船体と浮き',
        cards: ['hull'],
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
        types: ['propeller', 'screwLarge', 'screwShrouded', 'propellerLarge', 'rudderSpade', 'sternPlane']
      },
      {
        name: '潜水艦',
        cards: ['dive'],
        types: ['pressureHull', 'bowResearch', 'bowSonar', 'sternSub', 'sail', 'sailLarge']
      },
      {
        name: '甲板の上',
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
    ]
  }
];
/** The order of the buttons, and of the whole list, in either hall. */
const ORDER: Readonly<Record<'vab' | 'sph', string>> = {
  vab: 'crew body rocket split turn land power radio wing frame wheel jet ship',
  sph: 'crew body wing jet wheel power radio turn land frame split rocket ship'
};
export function buttonsFor(aircraft: boolean): ShelfButton[] {
  const order = ORDER[aircraft ? 'sph' : 'vab'].split(' ');
  return BUTTONS.toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}
interface Place {
  button: string;
  shelf: string;
}
const TYPE_PLACES = new Map<string, Place>(),
  CARD_PLACES = new Map<string, Place>();
for (const {name: button, shelves} of BUTTONS)
  for (const {name: shelf, types, cards} of shelves) {
    for (const type of types) TYPE_PLACES.set(type, {button, shelf});
    for (const card of cards ?? []) CARD_PLACES.set(card, {button, shelf});
  }
export const placeOfCard = (card: string): Place | null => CARD_PLACES.get(card) ?? null;
/** Where a stock part stands; one that has left the list, where its card does. */
export const placeOf = (type: string): Place | null =>
  TYPE_PLACES.get(type) ?? placeOfCard(RETIRED.get(type) ?? '');
/** Whether something that stands there is under this button, and under this heading where one is chosen. */
export const under = (place: Place | null, button: string, shelf: string | null): boolean =>
  button === ALL || (place?.button === button && (shelf === null || place.shelf === shelf));
/** What a stock part is found by: its name and shelf, in Japanese and as shown, its code and everyday words. */
export function searchText(type: PartType, asShown: (text: string) => string = text => text): string {
  const {name, code} = PARTS[type],
    place = TYPE_PLACES.get(type),
    own = `${name} ${place?.shelf ?? ''} ${place?.button ?? ''}`;
  return `${own} ${asShown(own)} ${code} ${type} ${wordsOf(type)}`;
}
export interface Row<Entry> {
  button: string;
  heading: string;
  /** What its filter says. */
  short: string;
  cards: string[];
  entries: Entry[];
}
/** What is offered, under its headings in order; a heading with nothing under it is left out. */
export function onShelves<Entry extends readonly [type: string, part: object]>(
  entries: readonly Entry[],
  cards: readonly string[] = [],
  /** In the hall of the aircraft what they fly with comes first. */
  aircraft = false
): Row<Entry>[] {
  const stock = new Map(entries.map(e => [e[0], e]));
  return buttonsFor(aircraft).flatMap(({name: button, shelves}) =>
    shelves.flatMap(({name: heading, short = heading, types, cards: shapes = []}) => {
      const row = {
        ...{button, heading, short},
        cards: shapes.filter(card => cards.includes(card)),
        entries: types.flatMap(type => {
          const entry = stock.get(type);
          return entry ? [entry] : [];
        })
      };
      return row.cards.length || row.entries.length ? [row] : [];
    })
  );
}
