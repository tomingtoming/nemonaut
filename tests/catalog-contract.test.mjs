import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PARTS} from '../dist/catalog.js';
import {catalogContractErrors} from '../tools/catalog-contract.mjs';

test('assembled catalog satisfies authoring contracts', () => {
  assert.deepEqual(catalogContractErrors(PARTS), []);
});

const mutations = [
  ['planingArea', p => (p.planingArea = -1)],
  ['planingArea', p => (p.planingArea = Infinity)],
  ['waterResistance', p => (p.waterResistance = [1, -1, 1])],
  ['waterResistance', p => (p.waterResistance = [1, NaN, 1])],
  ['waterResistance', p => (p.waterResistance = [1, 1])],
  ['mass', p => (p.mass = 0)],
  ['size', p => (p.size = [1, -1, 1])],
  ['size', p => (p.size = [1, 1])],
  ['finite', p => (p.fuel = NaN)],
  [
    'gimbalPivot',
    p => {
      p.gimbal = 6;
      delete p.gimbalPivot;
    }
  ],
  [
    'gimbalPivot',
    p => {
      p.gimbal = 6;
      p.gimbalPivot = [0, Infinity, 0];
    }
  ],
  [
    'requires thrust',
    p => {
      p.gimbal = 6;
      p.gimbalPivot = [0, 0, 0];
      delete p.thrust;
    }
  ],
  ['controlAxis', p => (p.controlAxis = 'unknown')],
  [
    'requires maxDeflection',
    p => {
      Object.assign(p, PARTS.elevator);
      delete p.maxDeflection;
    }
  ],
  [
    'requires ac',
    p => {
      Object.assign(p, PARTS.elevator);
      delete p.ac;
    }
  ],
  [
    'retractable requires wheel',
    p => {
      p.retractable = true;
      delete p.wheel;
    }
  ],
  [
    'steer requires wheel',
    p => {
      p.steer = 0.4;
      delete p.wheel;
    }
  ],
  [
    'requires rcsIsp',
    p => {
      p.rcsThrust = 120;
      delete p.rcsIsp;
    }
  ],
  ['attachmentNodes normal', p => (p.attachmentNodes = [[0, 0, 0, 0, 0, 0]])]
];
for (const [index, [expected, mutate]] of mutations.entries()) {
  test(`reject catalog mutation: ${expected} (${index})`, () => {
    const part = structuredClone(PARTS.engine);
    mutate(part);
    assert.ok(catalogContractErrors({mutated: part}).some(error => error.includes(expected)));
  });
}
test('duplicate full model codes are rejected', () => {
  assert.ok(
    catalogContractErrors({a: PARTS.engine, b: PARTS.engine}).some(e => e.includes('duplicate code'))
  );
});
test('zero pivot coordinates and implicit surface hinge remain valid', () => {
  assert.deepEqual(catalogContractErrors({screw: PARTS.propellerLarge, elevator: PARTS.elevator}), []);
});

test('finite individual dimensions must not overflow or underflow derived volume and density', () => {
  for (const size of [
    [1e200, 1e200, 1e200],
    [1e-200, 1e-200, 1e-200]
  ]) {
    const errors = catalogContractErrors({extreme: {...PARTS.engine, size}});
    assert.ok(errors.some(e => e.includes('envelope volume')));
    assert.ok(errors.some(e => e.includes('envelope density')));
  }
});

test('motor capability requires a wheel', () => {
  assert.ok(
    catalogContractErrors({bad: {...PARTS.engine, poweredWheel: true}}).some(e =>
      e.includes('poweredWheel requires wheel')
    )
  );
});

test('command frames require a valid mode and a command part', () => {
  assert.ok(
    catalogContractErrors({bad: {...PARTS.probe, commandFrame: 'unknown'}}).some(e =>
      e.endsWith('commandFrame')
    )
  );
  assert.ok(
    catalogContractErrors({bad: {...PARTS.engine, commandFrame: 'axial'}}).some(e =>
      e.includes('requires control')
    )
  );
});

test('all thrust definitions require an explicit medium without retired flags', () => {
  for (const patch of [{thrustMedium: undefined}, {thrustMedium: 'vacuum'}, {air: true}, {water: true}]) {
    assert.ok(
      catalogContractErrors({bad: {...PARTS.engine, ...patch}}).some(e => e.includes('thrustMedium'))
    );
  }
  assert.ok(
    catalogContractErrors({bad: {...PARTS.tank, thrustMedium: 'independent'}}).some(e =>
      e.includes('requires thrust')
    )
  );
});

test('unknown body drag shapes fail before flight', () => {
  assert.ok(
    catalogContractErrors({bad: {...PARTS.tank, bodyDragShape: 'sphere'}}).some(e =>
      e.includes('bodyDragShape')
    )
  );
});

test('each supported propulsion model declares a compatible oxidizer source', () => {
  for (const [part, source] of [
    [PARTS.jet, undefined],
    [PARTS.engine, 'atmosphere'],
    [PARTS.propeller, 'onboard'],
    [PARTS.tank, 'none']
  ]) {
    assert.ok(
      catalogContractErrors({bad: {...part, oxidizerSource: source}}).some(e => e.includes('oxidizerSource'))
    );
  }
});

test('the opt-in behaviour fields are validated: solid motors, lapse, rotor, radiator, placement hints', () => {
  const errors = (base, change) => {
    const part = structuredClone(base);
    change(part);
    return catalogContractErrors({mutated: part});
  };
  const rejects = (base, change, expected) =>
    assert.ok(
      errors(base, change).some(e => e.includes(expected)),
      expected + ': ' + errors(base, change).join()
    );
  // The shipped entries are clean.
  for (const type of ['srbLarge', 'srbMedium', 'airscrewSmall', 'radiator', 'testSolid', 'testAirscrew'])
    assert.deepEqual(catalogContractErrors({[type]: PARTS[type]}), [], type);
  rejects(PARTS.srbMedium, p => delete p.fuel, 'solidMotor requires thrust and fuel');
  rejects(PARTS.srbMedium, p => (p.solidMotor = 'yes'), 'solidMotor');
  rejects(
    PARTS.jet,
    p => Object.assign(p, {solidMotor: true, fuel: 100}),
    'solidMotor requires independent thrust'
  );
  rejects(PARTS.engine, p => (p.thrustCurve = [[0, 1]]), 'thrustCurve requires solidMotor');
  for (const curve of [
    [],
    [[0, 1, 2]],
    [
      [0.5, 1],
      [0.2, 1]
    ],
    [[0, -1]],
    [
      [0, 0],
      [1, 0]
    ],
    [
      [0, 1],
      [1.2, 0.5]
    ],
    'flat'
  ])
    rejects(PARTS.srbMedium, p => (p.thrustCurve = curve), 'thrustCurve');
  assert.deepEqual(
    errors(
      PARTS.srbMedium,
      p =>
        (p.thrustCurve = [
          [0, 1],
          [0.8, 0.9],
          [1, 0.3]
        ])
    ),
    []
  );
  rejects(PARTS.airscrewSmall, p => (p.thrustLapseSpeed = 0), 'thrustLapseSpeed');
  rejects(PARTS.engine, p => (p.thrustLapseSpeed = 120), 'thrustLapseSpeed requires an air-breathing engine');
  rejects(PARTS.airscrewSmall, p => (p.screwTipSpeed = -1), 'screwTipSpeed');
  rejects(PARTS.jet, p => (p.screwTipSpeed = 40), 'screwTipSpeed requires screwBlades');
  rejects(PARTS.radiator, p => (p.radiatorArea = 0), 'radiatorArea');
  rejects(PARTS.radiator, p => delete p.emissivity, 'radiatorArea requires emissivity');
  rejects(PARTS.radiator, p => (p.emissivity = 1.4), 'emissivity');
  rejects(PARTS.tank, p => (p.hidden = 1), 'hidden');
  const levelled = Object.keys(PARTS).find(k => PARTS[k].surfaceLevel),
    centred = Object.keys(PARTS).find(k => PARTS[k].surfaceCentred),
    bodied = Object.keys(PARTS).find(k => PARTS[k].bodyMount),
    parting = Object.keys(PARTS).find(k => PARTS[k].separation);
  rejects(PARTS[levelled], p => (p.surfaceLevel = 'sideways'), 'surfaceLevel');
  rejects(PARTS[levelled], p => delete p.surfaceMount, 'surfaceLevel requires surfaceMount');
  rejects(PARTS[centred], p => (p.surfaceCentred = 'yes'), 'surfaceCentred');
  rejects(PARTS[bodied], p => (p.bodyMount = [0, 0, 0, 2, 0, 0]), 'bodyMount');
  rejects(PARTS[bodied], p => (p.bodyMount = [0, 0, 0]), 'bodyMount');
  rejects(PARTS.tank, p => (p.bodyMount = [0, 0, 0, 1, 0, 0]), 'bodyMount requires a control surface');
  rejects(PARTS[parting], p => (p.separation = {direction: [1, 1, 0]}), 'separation');
  rejects(PARTS[parting], p => (p.separation.spin = [0, 0]), 'separation');
  rejects(PARTS.tank, p => (p.separation = {direction: [1, 0, 0]}), 'separation requires decoupler');
});
