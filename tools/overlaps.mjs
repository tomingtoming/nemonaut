// What covers what: drives the built game to the states of a screen at several sizes, in both languages, and
// reports every control and every word that something else lies on, controls too small for a finger, and texts
// that run out of their box. The pictures of a finding are kept; nothing found, exit 0.
// Usage: node tools/overlaps.mjs [--screens=flight,map,workshop,station] [--states=pad,orbit] [--sizes=740x360,1600x900]
//          [--langs=ja,en] [--out=artifacts/overlaps] [--dist=dist] [--target=40] [--shots] [--list]
//   NODE_PATH must reach a `playwright` package, as for tools/ui-shots.mjs. dist must be built.
//   A size with a side under 600 px is a phone (touch), any other a desktop with a mouse.
//   --target=44 asks for larger targets than the 40 px of tools/smoke-touch.mjs.
//   --shots keeps a picture of every state, not only of those with findings.
// How it looks: with every element made to answer the pointer, a control or a word is covered when
// something else is painted over it at some of its points. What a scrolling list
// has scrolled away does not count, nor what an element hides on purpose.
// The worlds are made here from the game's own modules (dist/*.js in node) and put into the browser's storage.
import {mkdir, rm} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {root, serve, launchBrowser, allModels} from './shots-common.mjs';

const args = process.argv.slice(2),
  option = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3),
  dist = path.resolve(root, option('dist') ?? 'dist'),
  out = path.resolve(root, option('out') ?? 'artifacts/overlaps'),
  screens = (option('screens') ?? 'flight,map,workshop,station').split(','),
  only = option('states')?.split(','),
  sizes = (option('sizes') ?? '915x412,740x360,412x915,360x740')
    .split(',')
    .map(s => s.split('x').map(Number)),
  langs = (option('langs') ?? 'ja,en').split(','),
  target = Number(option('target') ?? 40);

// ── The worlds ─────────────────────────────────────────────────────────────────────────────────
const load = name => import(pathToFileURL(path.join(dist, name + '.js')).href);
/** One saved game: `crafts` depart one after the other, the last one is flown; `then` works on the flight. */
async function world(crafts, then) {
  await load('sample-craft');
  await load('light-ship');
  const {preset} = await load('catalog'),
    {launchWorld} = await load('world-operations'),
    {worldFromFlight, flightFromWorld} = await load('world-save'),
    {loadFlight, saveFlight} = await load('flight-save'),
    {gameRecord} = await load('game-save');
  let w = worldFromFlight(null, {universalTime: 100});
  for (const [craft, name, environment] of crafts)
    w = launchWorld(w, {parts: preset(craft), name, environment});
  if (then) {
    const f = loadFlight(flightFromWorld(w));
    await then(f);
    w = worldFromFlight(saveFlight(f, {name: f.vesselName, worldHistory: w.history}));
    f.dispose();
  }
  return JSON.stringify(
    gameRecord({
      world: w,
      draft: {name: 'モナカ探検船', bay: 'vab', environment: 'land', parts: preset('crew-launcher')}
    })
  );
}
const steps = (f, seconds) => {
  for (let i = 0; i < seconds * 60; i++) f.step(1 / 60);
};
const WORLDS = {
  pad: () => world([['crew-launcher', 'モナカ探検船 1号', 'land']]),
  climb: () =>
    world([['crew-launcher', 'モナカ探検船 1号', 'land']], f => {
      f.throttle = 1;
      f.stageNext();
      steps(f, 25);
    }),
  orbit: () =>
    world(
      [
        ['sport-jet', 'スポーツ機', 'runway'],
        ['moon-expedition', 'モナカ探検', 'orbit']
      ],
      f => {
        f.throttle = 0;
        f.stageNext();
        steps(f, 1);
        f.stageNext();
        f.throttle = 0;
        steps(f, 10);
      }
    ),
  jet: () => world([['sport-jet', 'スポーツ機', 'runway']]),
  electric: () => world([['electric-plane', '電動機', 'runway']]),
  air: () => world([['transport', '大型輸送機', 'drop']]),
  rover: () => world([['scout-rover', '探検車', 'land']], f => steps(f, 5)),
  ship: () => world([['research-ship', '調査船', 'water']], f => steps(f, 5)),
  sub: () => world([['research-sub', '潜水調査船', 'water']], f => steps(f, 5)),
  docking: async () => {
    const {flightFromWorld, worldFromFlight} = await load('world-save'),
      {withRendezvousTarget} = await load('rendezvous-practice'),
      {gameRecord} = await load('game-save'),
      game = JSON.parse(await world([['space-tug', '軌道タグ', 'orbit']])),
      near = withRendezvousTarget(game.world, {close: true});
    if (!flightFromWorld(near)) throw Error('no flight in the docking world');
    void worldFromFlight;
    return JSON.stringify(gameRecord({world: near, draft: game.workshop}));
  },
  // Craft at three bodies, with what one of them dropped.
  fleet: () =>
    world(
      [
        ['sport-jet', 'スポーツ機', 'runway'],
        ['research-ship', '調査船', 'water'],
        ['scout-rover', '探検車', 'moon-surface'],
        ['space-tug', 'モナカ測量機', 'moon-orbit'],
        ['oboro-probe', 'シラタマ周回機', 'icemoon-orbit'],
        ['scout-rover', '探検車 2号', 'icemoon-surface'],
        ['moon-expedition', 'モナカ探検船 1号', 'orbit']
      ],
      f => {
        f.throttle = 0;
        f.stageNext();
        steps(f, 1);
        f.stageNext();
        f.throttle = 0;
        steps(f, 10);
      }
    ),
  // A craft that parts at its winch ring, high over home, with another one near it.
  tether: () =>
    world(
      [
        ['space-tug', '軌道タグ', 'orbit'],
        ['light-ship', '光で進む船 1号', 'orbit']
      ],
      f => {
        f.throttle = 0;
        steps(f, 2);
      }
    ),
  // A few seconds before the ground.
  falling: () =>
    world([['sport-jet', 'スポーツ機', 'drop']], f => {
      for (let i = 0; i < 6000 && !f.crashed && (f.orbit?.altitude ?? 1e9) > 120; i++) f.step(1 / 60);
    })
};

// ── The states ─────────────────────────────────────────────────────────────────────────────────
// A state: the world it starts from (states of the same world share the page, in this order) and `run`,
// which gets the helpers `h`. `undo` puts the page back for the next one.
const resumed = async h => {
  if (await h.page.evaluate(() => document.body.classList.contains('flying'))) return;
  await h.press('#centerResume');
  await h.arrived();
  await h.wait(1500);
  await h.press('#flightPause');
};
const sheet = (id, open) => async h => {
  await h.page.evaluate(
    ([id, open]) => {
      const b = document.querySelector(`#panelDock button[aria-controls="${id}"]`);
      if ((b.getAttribute('aria-expanded') === 'true') !== open) b.click();
    },
    [id, open]
  );
};
const details = (selector, open) => h =>
  h.page.evaluate(([s, open]) => void (document.querySelector(s).open = open), [selector, open]);
const say = h =>
  h.page.evaluate(async () => {
    const {notify} = await import('./ui-common.js');
    notify(
      '飛行を保存できませんでした：保存データが大きすぎます。機体を「書き出す」でファイルに残してください。'
    );
  });
const flying = (world, run = () => {}, undo) => ({
  world,
  run: async h => {
    await resumed(h);
    await run(h);
  },
  undo
});
const mapped = (run, undo) => ({
  world: 'orbit',
  run: async h => {
    await resumed(h);
    if (await h.page.evaluate(() => document.getElementById('orbitOverlay').hidden)) {
      await h.press('#openOrbitMap');
      await h.arrived();
      await h.wait(1500);
    }
    await run(h);
  },
  undo
});
const noPanels = h =>
  h.page.evaluate(() => {
    for (const d of document.querySelectorAll('.mapReadings>details')) d.open = false;
  });
const noCard = async h => {
  if (await h.page.evaluate(() => !!document.querySelector('.mapVesselCard:not([hidden])')))
    await h.page.keyboard.press('Escape');
};
/** One of the buttons over the parts library, with its filters. */
const shelf = name => ({
  ...hall(
    h => h.press(`#categories [data-shelf="${name}"]`),
    h => h.press('#categories button')
  )
});
/** A world as the target of the flight. */
const bound = (id, run = () => {}, undo) =>
  flying(
    'orbit',
    async h => {
      await h.page.evaluate(async id => {
        const {targetWorld} = await import('./target-choice.js'),
          {orbitingById} = await import('./bodies.js');
        targetWorld(orbitingById(id));
      }, id);
      await h.wait(2500);
      await run(h);
    },
    undo
  );
const panel = i =>
  mapped(async h => {
    await noCard(h);
    await h.page.evaluate(i => (document.querySelectorAll('.mapReadings>details')[i].open = true), i);
  }, noPanels);
/**
 * A part in the hand with the pointer over the craft, so that the second view stands (desktop); `high`: near the hint,
 * so that it has to go down. `window`: a tool of the tool bar whose window stands open meanwhile.
 */
const carrying = (card, {high = false, window: tool = null, bay = 'vab'} = {}) => ({
  desktop: true,
  world: 'pad',
  run: async h => {
    if (await h.page.evaluate(() => document.body.classList.contains('at-center'))) {
      await h.press('#enterVAB');
      await h.arrived();
      await h.wait(2000);
    }
    await h.press('#' + bay);
    await h.wait(1200);
    if (tool) await h.press(tool);
    await h.press(`#parts .partcard[data-type="${card}"]`);
  },
  each: async h => {
    // Near enough that the craft stands behind the hint, and the hint has to go down.
    await h.page.keyboard.press('f');
    await h.wait(900);
    if (high) {
      await h.page.mouse.move(700, 400);
      for (let i = 0; i < 12; i++) await h.page.mouse.wheel(0, -240);
      await h.wait(900);
    }
    // (The view may still glide: the pointer goes after it.)
    for (let tries = 0; tries < 8; tries++) {
      const [x, y] = await h.page.evaluate(
        async ([high, tries]) => {
          const {state} = await import('./app-state.js'),
            {sceneCore, objects} = await import('./scene.js'),
            {camera, canvas} = sceneCore(),
            r = canvas.getBoundingClientRect(),
            spots = state.parts
              .map(p => objects.get(p.id))
              .filter(Boolean)
              .map(o => {
                const v = o.getWorldPosition(o.position.clone()).project(camera);
                return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
              })
              .filter(([, y]) => y > (high ? 60 : 220) && y < innerHeight - 160)
              .sort((a, b) => a[1] - b[1]);
          if (high) {
            const {top, bottom} = document.querySelector('#placement').getBoundingClientRect();
            if (top < innerHeight / 2) return [spots[0][0] + tries * 6 - 12, (top + bottom) / 2 + 20];
          }
          return spots[Math.min(spots.length - 1, (spots.length >> 1) + (tries >> 1))];
        },
        [high, tries]
      );
      await h.page.mouse.move(x + 6, y + 6);
      await h.wait(200);
      await h.page.mouse.move(x, y, {steps: 4});
      await h.wait(1200);
      if (await h.page.evaluate(() => document.getElementById('secondView')?.hidden === false)) return;
    }
    throw Error('the second view does not stand');
  },
  undo: async h => {
    await h.page.evaluate(() => document.querySelector('#placementCancel').click());
    if (tool) await h.press(tool);
    if (bay !== 'vab') await h.press('#vab');
    await h.wait(500);
  }
});
const hall = (run = () => {}, undo) => ({
  world: 'pad',
  run: async h => {
    if (await h.page.evaluate(() => document.body.classList.contains('at-center'))) {
      await h.press('#enterVAB');
      await h.arrived();
      await h.wait(2000);
    }
    await run(h);
  },
  undo
});
const stationed = (run = () => {}, undo) => ({
  world: 'fleet',
  run: async h => {
    if (await h.page.evaluate(() => document.getElementById('station')?.hidden !== false)) {
      await h.press('#centerTracking');
      await h.arrived();
      await h.wait(1500);
    }
    await run(h);
    await h.wait(600);
  },
  undo
});
const STATES = {
  station: {
    station: stationed(),
    chosen: stationed(h => h.press('.stationRow:nth-of-type(2) .stationPick')),
    body: stationed(h => h.press('.stationList section:nth-of-type(2) .stationBody')),
    debris: stationed(h => h.press('.stationFold')),
    clearing: stationed(
      async h => {
        await h.press('.stationMany');
        await h.press('.stationPicks button:not(:disabled)');
      },
      h => h.page.keyboard.press('Escape')
    )
  },
  flight: {
    pad: flying('pad'),
    padMessage: flying('pad', say),
    menu: flying(
      'pad',
      h => h.press('#menuButton'),
      h => h.press('#menuButton')
    ),
    menuDesktop: {
      desktop: true,
      ...flying('pad', details('#flightMenu', true), details('#flightMenu', false))
    },
    craftPanel: flying('pad', sheet('inspector', true), sheet('inspector', false)),
    craftPanelMessage: flying(
      'pad',
      async h => {
        await sheet('inspector', true)(h);
        await say(h);
      },
      sheet('inspector', false)
    ),
    centerAfterWindow: {
      desktop: true,
      ...flying(
        'pad',
        async h => {
          await h.press('#sasAuto');
          if (!(await h.page.evaluate(() => !!document.querySelector('.attitudeWindow'))))
            throw Error('no window');
          await h.press('#toCenter');
          await h.arrived();
          await h.wait(800);
        },
        h => h.closeWindows()
      )
    },
    systems: flying('pad', details('#flightSystems', true), details('#flightSystems', false)),
    ascentWindow: flying(
      'pad',
      h => h.press('#openOrbitalAscent'),
      h => h.closeWindows()
    ),
    ascentFlying: flying('pad', async h => {
      await h.press('#openOrbitalAscent');
      await h.press('.ascentWindow .floatingContent>button');
      await h.closeWindows();
      await h.wait(4000);
    }),
    ascentStopped: flying('pad', async h => {
      await h.press('#autopilotBar button:not(.apDismiss)');
      await h.wait(400);
    }),
    escMenu: flying(
      'climb',
      async h => {
        await h.page.keyboard.press('Escape');
        await h.wait(400);
        if (!(await h.page.evaluate(() => !!document.querySelector('#modal[open] #menuRevert'))))
          throw Error('no menu');
      },
      h => h.page.keyboard.press('Escape')
    ),
    braking: flying('jet', async h => {
      await h.page.keyboard.press('z');
      await h.page.keyboard.press('Space');
      await h.page.waitForFunction(() => document.getElementById('brakeNote')?.hidden === false, null, {
        timeout: 30000
      });
    }),
    paused: flying('pad', h => h.press('#flightPause')),
    climb: flying('climb'),
    climbMessage: flying('climb', say),
    sasDirections: {
      touch: true,
      ...flying(
        'climb',
        h => h.press('#touchSasToggle'),
        h => h.press('#touchSasToggle')
      )
    },
    orbit: flying('orbit'),
    orbitMessage: flying('orbit', say),
    tracking: flying(
      'orbit',
      async h => {
        await h.page.evaluate(() => document.querySelector('#debrisList button').click());
        await h.wait(500);
      },
      h => h.press('#returnCamera')
    ),
    runway: flying('jet'),
    electric: flying('electric'),
    gearInAir: flying('air'),
    returnWindow: flying(
      'air',
      h => h.press('#openCruise'),
      h => h.closeWindows()
    ),
    rover: flying('rover'),
    ship: flying('ship'),
    submarine: flying('sub'),
    docking: flying('docking'),
    dockingWindow: flying(
      'docking',
      h => h.press('#openDocking'),
      h => h.closeWindows()
    ),
    boundMoon: bound('moon'),
    boundPlanet: bound('oboro'),
    wayList: bound(
      'azuki',
      h =>
        h.page.evaluate(() =>
          [...document.querySelectorAll('#flightGoal button')].find(b => b.textContent.includes('▾')).click()
        ),
      h => h.page.keyboard.press('Escape')
    ),
    tetherWhole: flying('tether', h => h.wait(1500)),
    tetherList: flying(
      'tether',
      h => h.press('#tetherMore'),
      h => h.page.keyboard.press('Escape')
    ),
    tetherTurning: flying('tether', async h => {
      await h.press('#tetherGo');
      await h.wait(500);
      await h.page.evaluate(async () => {
        const {state} = await import('./app-state.js'),
          {tetherReading} = await import('./tether.js');
        for (let i = 0; i < 60 * 900 && tetherReading(state.flight)?.phase !== 'steady'; i++) {
          state.worldRuntime.step(1 / 60, {});
          if (i % 3000 === 0) await new Promise(done => setTimeout(done, 30));
        }
      });
      await h.wait(1500);
    }),
    // The grains of the flown craft go off: nothing is left of it, nor of the other one.
    blast: flying('tether', async h => {
      await h.page.evaluate(async () => {
        const {state} = await import('./app-state.js'),
          {recordFailure} = await import('./failure-events.js'),
          f = state.flight,
          tank = f.parts.find(p => p.type === 'kompeitoTank');
        recordFailure(f, tank, 'thermal', {position: f.pos.clone()});
      });
      await h.page.waitForFunction(
        () =>
          !!document.querySelector('#modal[open]') ||
          document.getElementById('flightResult')?.hidden === false,
        null,
        {timeout: 60000}
      );
      await h.wait(900);
    }),
    blastResult: flying('tether', async h => {
      await h.page.keyboard.press('Escape');
      await h.page.waitForFunction(() => document.getElementById('flightResult')?.hidden === false, null, {
        timeout: 60000
      });
      await h.wait(700);
    }),
    result: flying('falling', async h => {
      await h.page.waitForFunction(() => document.getElementById('flightResult')?.hidden === false, null, {
        timeout: 90000
      });
      await h.wait(700);
    })
  },
  map: {
    map: mapped(noCard),
    mapMessage: mapped(say),
    craftCard: mapped(h => h.page.keyboard.press('BracketRight')),
    craftCardMessage: mapped(say),
    debrisCard: mapped(async h => {
      await h.page.keyboard.press('BracketRight');
      await h.page.keyboard.press('BracketRight');
    }),
    ownCard: mapped(async h => {
      await noCard(h);
      await h.ownCard();
    }, noCard),
    orbitPanel: panel(0),
    maneuverPanel: panel(1),
    maneuverPanelMessage: mapped(async h => {
      await panel(1).run(h);
      await say(h);
    }, noPanels),
    moonPanel: panel(2),
    landingPanel: panel(3),
    targetPanel: {
      touch: true,
      ...panel(4)
    },
    burnFlying: mapped(async h => {
      await h.page.evaluate(() => {
        const v = document.querySelector('#planDeltaV');
        v.value = '60';
        v.dispatchEvent(new Event('input', {bubbles: true}));
      });
      await h.wait(700);
      await h.press('#createAndExecute');
      await noPanels(h);
      await h.wait(600);
    }),
    burnMessage: mapped(say),
    burnOwnCard: mapped(h => h.ownCard(), noCard),
    burnPanel: panel(1),
    burnStopped: mapped(h => h.press('#autopilotBar button:not(.apDismiss)')),
    bodyCard: mapped(async h => {
      await h.page.evaluate(() => {
        const s = document.querySelector('.mapBodyChoice');
        s.value = [...s.options].find(o => /モナカ|Monaka/.test(o.textContent)).value;
        s.dispatchEvent(new Event('change', {bubbles: true}));
      });
      await h.wait(1200);
      await h.tapCanvas(20, 0);
    }, noCard),
    groundHint: mapped(async h => {
      await h.page.evaluate(() => {
        const d = document.querySelector('#mapLandingPanel');
        d.open = true;
        [...d.querySelectorAll('button')].find(b => /地図で選ぶ|map/i.test(b.textContent))?.click();
      });
      await noPanels(h);
    })
  },
  workshop: {
    hall: hall(),
    hallMessage: hall(say),
    shelfBody: shelf('胴体・タンク'),
    shelfRocket: shelf('ロケット'),
    shelfWing: shelf('翼'),
    shelfShip: shelf('船・潜水艦'),
    trayLow: {
      touch: true,
      ...hall(
        h => h.page.evaluate(() => void (document.body.dataset.tray = 'low')),
        h => h.page.evaluate(() => void (document.body.dataset.tray = 'mid'))
      )
    },
    trayHigh: {
      touch: true,
      ...hall(
        h => h.page.evaluate(() => void (document.body.dataset.tray = 'high')),
        h => h.page.evaluate(() => void (document.body.dataset.tray = 'mid'))
      )
    },
    // A symmetric part chosen: the tool bar speaks of its set, the panel offers one alone.
    setChosen: {
      desktop: true,
      ...hall(
        h =>
          h.page.evaluate(async () => {
            const {state} = await import('./app-state.js');
            (await import('./workshop-select.js')).select(state.parts.find(p => p.symmetryGroup).id);
          }),
        h => h.page.evaluate(async () => (await import('./workshop-select.js')).select(null))
      )
    },
    // An empty hall: the message with the way back to the craft before.
    otherCraft: hall(
      async h => {
        await h.page.evaluate(() => document.getElementById('newCraft').click());
        await h.wait(700);
      },
      async h => {
        await h.page.evaluate(() => document.querySelector('#firstChoice .former').click());
        await h.wait(1200);
      }
    ),
    more: {
      touch: true,
      ...hall(
        h => h.press('#toolbarMoreButton'),
        h => h.press('#toolbarMoreButton')
      )
    },
    menu: {
      touch: true,
      ...hall(
        h => h.press('#menuButton'),
        h => h.press('#menuButton')
      )
    },
    placing: hall(
      async h => {
        await h.press('#parts .partcard[data-card="tank"]');
        await h.wait(500);
      },
      h => h.press('#placementCancel')
    ),
    placingOver: carrying('radialDecoupler'),
    placingOverHigh: carrying('radialDecoupler', {high: true}),
    placingOverAero: carrying('radialDecoupler', {window: '#aero'}),
    placingOverAeroHigh: carrying('radialDecoupler', {window: '#aero', high: true}),
    placingHangar: carrying('radialDecoupler', {bay: 'sph', window: '#aero'}),
    aeroBesideSettings: {
      desktop: true,
      ...hall(
        async h => {
          await h.press('#aero');
          await h.page.evaluate(async () => {
            const {state} = await import('./app-state.js'),
              {hooks} = await import('./app-hooks.js');
            hooks.partWindow(state.parts[1].id);
          });
          await h.wait(900);
        },
        h => h.closeWindows()
      )
    },
    selected: hall(async h => {
      await h.page.evaluate(async () => {
        const {state} = await import('./app-state.js'),
          {select} = await import('./workshop-select.js');
        select(state.parts[1].id);
      });
      await h.wait(400);
    }),
    craftPanel: hall(sheet('inspector', true), sheet('inspector', false)),
    partWindow: hall(
      h =>
        h.page.evaluate(async () => {
          const {state} = await import('./app-state.js'),
            {partWindowPanels} = await import('./flight-panels.js');
          partWindowPanels().designPartWindows.open(state.parts[1].id, innerWidth / 2, innerHeight / 2);
        }),
      h => h.closeWindows()
    ),
    paint: hall(
      h => h.press('#paintTool'),
      h => h.press('#paintTool')
    ),
    paintPart: hall(
      async h => {
        await h.press('#paintTool');
        await h.page.evaluate(() => document.querySelectorAll('.paintScope button')[1].click());
        await h.wait(300);
      },
      h => h.press('#paintTool')
    ),
    paintMarks: hall(
      async h => {
        await h.press('#paintTool');
        await h.page.evaluate(() => document.querySelectorAll('.paintScope button')[2]?.click());
        await h.wait(300);
      },
      async h => {
        await h.page.evaluate(() => document.querySelectorAll('.paintScope button')[0].click());
        await h.press('#paintTool');
      }
    ),
    hangar: hall(async h => {
      await h.press('#sph');
      await h.wait(1500);
    }),
    // A craft begun from nothing: what comes next, in one line, and the place marked.
    firstLine: hall(
      async h => {
        await h.page.evaluate(() => document.getElementById('newCraft').click());
        await h.wait(700);
        await h.page.evaluate(() => document.querySelector('#firstChoice>div button').click());
        await h.wait(5000);
      },
      async h => {
        await h.page.evaluate(() => document.getElementById('undo').click());
        await h.wait(700);
        await h.page.evaluate(() => document.querySelector('#firstChoice .former').click());
        await h.wait(1200);
      }
    )
  }
};
if (args.includes('--list')) {
  for (const [screen, states] of Object.entries(STATES))
    console.log(screen + ': ' + Object.keys(states).join(', '));
  process.exit(0);
}
for (const s of screens) if (!STATES[s]) throw Error('unknown screen: ' + s);
for (const n of only ?? [])
  if (!screens.some(s => STATES[s][n])) throw Error('unknown state: ' + n + ' (--list names them)');

// ── What is looked for (runs in the page) ────────────────────────────────────────────────────────────
function look([touch, target]) {
  const style = document.createElement('style');
  // The hit test then follows what is painted, not what takes the pointer.
  style.textContent = '*{pointer-events:auto!important}';
  document.head.append(style);
  // Sheets, menus and windows one opens for a while and closes or moves away: they may lie on what is under them.
  const passing =
    '#appMenu,#toolbarMore.open,.sheetDetails[open],.floatingWindow,#inspector,#paintPanel,#flightSystems[open],' +
    '#flightMenu .hudtop,dialog';
  const name = e =>
      !e
        ? 'outside'
        : e.id
          ? '#' + e.id
          : (typeof e.className === 'string' && e.className
              ? '.' + e.className.split(' ')[0]
              : e.tagName.toLowerCase()) +
            (e.closest('[id]') && e.closest('[id]') !== document.body ? ' in #' + e.closest('[id]').id : ''),
    words = e =>
      (e.textContent.trim() || e.getAttribute('aria-label') || e.title || e.id)
        .replace(/\s+/g, ' ')
        .slice(0, 22),
    visible = e => e.checkVisibility({visibilityProperty: true, opacityProperty: true}),
    /** The part of the screen in which `e` can be seen: what its scrolling ancestors leave of it. */
    room = (e, own = false) => {
      let box = [0, 0, innerWidth, innerHeight];
      for (let a = e; a && a !== document.body; a = a.parentElement) {
        const s = getComputedStyle(a);
        if ((own || a !== e) && s.overflow !== 'visible' && s.display !== 'inline') {
          const r = a.getBoundingClientRect();
          box = [
            Math.max(box[0], r.left),
            Math.max(box[1], r.top),
            Math.min(box[2], r.right),
            Math.min(box[3], r.bottom)
          ];
        }
        if (s.position === 'fixed') break;
      }
      return box;
    },
    /** The nearest box over `e` that cuts off what runs over its right edge without scrolling to it. */
    clip = e => {
      for (let a = e; a && a !== document.body; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (/auto|scroll/.test(s.overflowX)) return null;
        if (/hidden|clip/.test(s.overflowX) && s.display !== 'inline')
          return s.textOverflow === 'ellipsis' ? null : {e: a, right: a.getBoundingClientRect().right};
        if (s.position === 'fixed') return null;
      }
      return null;
    },
    /** Whether some box round `e` scrolls. */
    scrolls = e => {
      for (let a = e.parentElement; a && a !== document.body; a = a.parentElement)
        if (/auto|scroll/.test(getComputedStyle(a).overflow)) return true;
      return false;
    },
    /** Whether `a` shows anything at (x, y): most boxes of a screen are empty layers. */
    paints = (a, x, y) => {
      if (!visible(a)) return false;
      if (['CANVAS', 'IMG', 'SELECT', 'INPUT', 'METER'].includes(a.tagName)) return true;
      const s = getComputedStyle(a),
        alpha = /^rgba\(.*, ([\d.]+)\)$/.exec(s.backgroundColor)?.[1] ?? 1;
      if (alpha > 0.25 || s.backgroundImage !== 'none') return true;
      const own = document.createRange();
      return [...a.childNodes].some(n => {
        if (n.nodeType !== 3 || !n.data.trim()) return false;
        own.selectNodeContents(n);
        return [...own.getClientRects()].some(
          r => x >= r.left && x <= r.right && y >= r.top + 2 && y <= r.bottom - 2
        );
      });
    },
    /** The heading of a list that stays at its top: rows run under it as they do under the list's edge. */
    heading = e => getComputedStyle(e.closest('button') ?? e).position === 'sticky',
    /** What lies on `e` within `r`, or null. */
    cover = (e, r, box) => {
      const w = r.width,
        h = r.height;
      for (const [fx, fy] of [
        [0.5, 0.5],
        [0.12, 0.5],
        [0.88, 0.5],
        [0.5, 0.2],
        [0.5, 0.8]
      ]) {
        const x = r.left + w * fx,
          y = r.top + h * fy;
        // A list fades out at its edges.
        if (x < box[0] + 1 || x > box[2] - 1 || y < box[1] + 4 || y > box[3] - 4) continue;
        const at = document
          .elementsFromPoint(x, y)
          .find(a => a === e || e.contains(a) || a.contains(e) || paints(a, x, y));
        if (!at || at === e || e.contains(at) || at.contains(e)) continue;
        // (The hint of a placement is read while a window stands open beside it: it has to keep clear of that.)
        if (at.closest(passing) && !e.closest(passing) && !e.closest('#placement')) continue;
        if (heading(at)) return null;
        const label = at.closest('label');
        if (label && (label.contains(e) || e.contains(label))) continue;
        return at;
      }
      return null;
    };
  const found = {covered: [], small: [], cut: []},
    modal = document.querySelector('dialog[open]'),
    // Under the open map lies the whole flight screen: only what belongs to the map is looked at then.
    roots = modal
      ? [modal]
      : document.getElementById('orbitOverlay').hidden
        ? [document.body]
        : [...document.querySelectorAll('#orbitOverlay,#autopilotBar,#toast')],
    all = selector => roots.flatMap(r => [...r.querySelectorAll(selector)]);
  for (const e of all('button,select,summary,input,textarea,a[href]')) {
    // (The tick of a row is a picture of what the whole row is.)
    if (!visible(e) || e.getAttribute('aria-hidden') === 'true') continue;
    const r = e.getBoundingClientRect(),
      box = room(e);
    if (
      r.width < 2 ||
      r.height < 2 ||
      r.right < box[0] ||
      r.left > box[2] ||
      r.bottom < box[1] ||
      r.top > box[3]
    )
      continue;
    // It runs over the edge of the screen, and nothing scrolls to it.
    if (!scrolls(e) && (r.bottom > innerHeight + 2 || r.right > innerWidth + 2))
      found.cut.push(words(e) + ' over the edge of the screen');
    const by = cover(e, r, box);
    // The speed's figure is drawn on its own button and lets the press through; the button's name is looked at below.
    if (by && !(e.id === 'navigationFrame' && by.closest('.navSpeed')))
      found.covered.push(words(e) + ' < ' + name(by));
    if (!touch || e.disabled) continue;
    // A checkbox is pressed on its label.
    const t = (e.closest('label') ?? e).getBoundingClientRect(),
      reach = getComputedStyle(e, '::before'),
      more = reach.position === 'absolute' && reach.content !== 'none' ? -2 * parseFloat(reach.top || 0) : 0,
      h = Math.max(t.height, r.height + (more > 0 ? more : 0));
    if (e.type !== 'range' && (t.width < target - 0.5 || h < target - 0.5))
      found.small.push(words(e) + ' ' + Math.round(t.width) + 'x' + Math.round(h));
  }
  // Two controls that share ground, whichever is on top: a round one by its circle.
  const controls = all('button,select,summary,[role=application]')
    .filter(e => visible(e) && !e.disabled)
    .map(e => {
      const r = e.getBoundingClientRect(),
        b = room(e);
      return {
        e,
        round: getComputedStyle(e).borderRadius === '50%',
        left: Math.max(r.left, b[0]),
        top: Math.max(r.top, b[1]),
        right: Math.min(r.right, b[2]),
        bottom: Math.min(r.bottom, b[3])
      };
    })
    .filter(c => c.right - c.left > 2 && c.bottom - c.top > 2);
  for (const [i, a] of controls.entries())
    for (const b of controls.slice(i + 1)) {
      if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
      if (!!a.e.closest(passing) !== !!b.e.closest(passing)) continue;
      if (heading(a.e) || heading(b.e)) continue;
      // The pencil stands on its row, behind the name (whose words are looked at below).
      if (b.e.closest('.stationRename') && a.e.parentElement === b.e.closest('.stationRow')) continue;
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) < 3) continue;
      if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < 3) continue;
      const [circle, box] = a.round ? [a, b] : [b, a];
      if (circle.round) {
        const x = (circle.left + circle.right) / 2,
          y = (circle.top + circle.bottom) / 2,
          near = Math.hypot(
            x - Math.max(box.left, Math.min(box.right, x)),
            y - Math.max(box.top, Math.min(box.bottom, y))
          );
        if (near > (circle.right - circle.left) / 2 - 2) continue;
      }
      // What lies wholly under a sheet or a card is told by the look at what covers it.
      const pair = words(a.e) + ' × ' + words(b.e);
      found.covered.push(pair);
    }
  const range = document.createRange(),
    texts = roots.flatMap(r => {
      const walker = document.createTreeWalker(r, NodeFilter.SHOW_TEXT),
        nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      return nodes;
    });
  for (const node of texts) {
    const e = node.parentElement;
    if (!node.data.trim() || !e || ['SCRIPT', 'STYLE', 'OPTION'].includes(e.tagName) || !visible(e)) continue;
    const size = parseFloat(getComputedStyle(e).fontSize),
      own = e.getBoundingClientRect();
    // Text for a screen reader alone.
    if (!size || (own.width < 3 && own.height < 3)) continue;
    range.selectNodeContents(node);
    const box = room(e, true);
    // A full-width bracket or stop at the end of a line may hang over by its empty half.
    const hang = /[）」』】、。]/.test(node.data) ? size / 2 : 0;
    for (const r of range.getClientRects()) {
      if (r.width < 3 || r.right < box[0] || r.left > box[2] || r.bottom < box[1] || r.top > box[3]) continue;
      const by = cover(e, r, box);
      // A message may stand on figures for its few seconds where there is no other room, never on a control.
      if (by && !by.closest('#toast')) {
        found.covered.push('"' + node.data.trim().slice(0, 22) + '" < ' + name(by));
        break;
      }
      const crop = clip(e);
      if (crop && r.right > crop.right + 1.5 && r.left < crop.right - 2) {
        found.cut.push('"' + node.data.trim().slice(0, 22) + '" cut off by ' + name(crop.e));
        break;
      }
      // Its own control or cell ends before the word does.
      const cell = e.closest(
          'button,summary,label,output,small,b,strong,em,span,p,dt,dd,dl,td,th,li,legend,fieldset,section,h2,h3,div'
        ),
        c = cell?.getBoundingClientRect(),
        s = cell && getComputedStyle(cell);
      if (
        c &&
        s.display !== 'inline' &&
        s.textOverflow !== 'ellipsis' &&
        (r.right > c.right + 1.5 + hang || r.left < c.left - 1.5)
      ) {
        found.cut.push(
          '"' +
            node.data.trim().slice(0, 22) +
            '" ' +
            Math.round(Math.max(r.right - c.right, c.left - r.left)) +
            ' px out of ' +
            name(cell)
        );
        break;
      }
    }
  }
  // The window of the aerodynamic centre is read while one changes the craft: it leaves the settings and the parts free.
  const aero = document.querySelector('.aeroWindow');
  if (aero && visible(aero)) {
    const a = aero.getBoundingClientRect();
    for (const e of document.querySelectorAll('#designPartWindows .docked,#library,#inspector')) {
      const r = e.getBoundingClientRect();
      if (r.width && a.left < r.right && a.right > r.left && a.top < r.bottom && a.bottom > r.top)
        found.covered.push(name(e) + ' < the window of the aerodynamic centre');
    }
  }
  // The windows of a flight end with it.
  if (document.body.classList.contains('at-center'))
    for (const w of document.querySelectorAll('.floatingWindow'))
      if (visible(w)) found.covered.push('left open over the space center: ' + w.getAttribute('aria-label'));
  style.remove();
  for (const k of Object.keys(found)) found[k] = [...new Set(found[k])];
  return found;
}

// ── The run ──────────────────────────────────────────────────────────────────────────────────
const server = await serve(dist),
  origin = `http://127.0.0.1:${server.address().port}/`,
  browser = await launchBrowser(),
  made = {};
let findings = 0,
  failed = 0;
function helpers(page, touch) {
  const wait = ms => page.waitForTimeout(ms),
    h = {
      page,
      touch,
      wait,
      arrived: () => page.waitForFunction(() => !document.body.dataset.transit, null, {timeout: 90000}),
      /** Presses through the element's own click(): it works under a covering panel too. */
      async press(selector) {
        await page.evaluate(s => {
          const e = document.querySelector(s);
          if (!e) throw Error('no element: ' + s);
          e.click();
        }, selector);
        await wait(350);
      },
      async closeWindows() {
        await page.evaluate(() => {
          for (const w of document.querySelectorAll('.floatingWindow'))
            if (w.checkVisibility()) w.querySelector('header button:last-child')?.click();
        });
        await wait(300);
      },
      async tapAt(x, y) {
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        await wait(500);
      },
      async tapCanvas(dx, dy) {
        const [x, y] = await page.evaluate(() => {
          const r = document.getElementById('largeOrbitMap').getBoundingClientRect();
          return [r.left + r.width / 2, r.top + r.height / 2];
        });
        await h.tapAt(x + dx, y + dy);
      },
      /** The card of the craft in control: a press on its label, wherever the map has drawn it. */
      async ownCard() {
        await page.evaluate(() => {
          const c = CanvasRenderingContext2D.prototype;
          if (!window.__drawText) {
            window.__drawText = c.fillText;
            c.fillText = function (text, x, y) {
              if (/^◆/.test(text)) window.__own = [x, y];
              return window.__drawText.apply(this, arguments);
            };
          }
          window.__own = null;
        });
        await page.waitForFunction(() => window.__own, null, {timeout: 5000});
        const [x, y] = await page.evaluate(() => {
          const r = document.getElementById('largeOrbitMap').getBoundingClientRect();
          return [r.left + window.__own[0], r.top + window.__own[1] - 4];
        });
        await h.tapAt(x, y);
      }
    };
  return h;
}
await rm(out, {recursive: true, force: true});
await mkdir(out, {recursive: true});
for (const lang of langs)
  for (const touch of [true, false]) {
    const mine = sizes.filter(([w, h]) => Math.min(w, h) < 600 === touch);
    if (!mine.length) continue;
    for (const screen of screens) {
      const states = Object.entries(STATES[screen]).filter(
        ([n, s]) =>
          (!only || only.includes(n)) &&
          !(touch && (s.desktop || n.endsWith('Desktop'))) &&
          !(!touch && (s.touch || n === 'menu'))
      );
      let context = null,
        page = null,
        at = null,
        h = null;
      const errors = [];
      for (const [name, state] of states) {
        try {
          if (at !== state.world) {
            await context?.close();
            at = state.world;
            context = await browser.newContext({
              viewport: {width: mine[0][0], height: mine[0][1]},
              deviceScaleFactor: touch ? 2 : 1,
              hasTouch: touch,
              isMobile: touch,
              locale: lang === 'en' ? 'en-US' : 'ja-JP'
            });
            page = await context.newPage();
            page.on('pageerror', e => errors.push(String(e)));
            h = helpers(page, touch);
            const game = (made[state.world] ??= await WORLDS[state.world]());
            await page.goto(origin + 'THIRD-PARTY-NOTICES.txt');
            await page.evaluate(game => {
              localStorage.setItem('nemonaut-game-v1', game);
              localStorage.setItem('nemonaut-handedness-told', '1');
              localStorage.setItem('nemonaut-kompeito', '1');
            }, game);
            await page.goto(origin + '?metrics=off');
            await page.waitForFunction(
              () => document.getElementById('boot')?.hidden && !document.getElementById('enterVAB').disabled,
              null,
              {timeout: 120000}
            );
            await allModels(page);
          }
          await page.setViewportSize({width: mine[0][0], height: mine[0][1]});
          await state.run(h);
          for (const [width, height] of mine) {
            await page.setViewportSize({width, height});
            // The message is said anew for every size: it stays for a few seconds only.
            await h.wait(700);
            await state.each?.(h);
            if (/Message$/.test(name)) {
              await say(h);
              await h.wait(500);
            }
            const found = await page.evaluate(look, [touch, target]),
              count = found.covered.length + found.small.length + found.cut.length,
              label = [screen, name, lang, width + 'x' + height].join(' ');
            findings += count;
            if (count || args.includes('--shots'))
              await page.screenshot({path: path.join(out, label.replaceAll(' ', '-') + '.png')});
            if (count) {
              console.log(label);
              for (const [kind, list] of Object.entries(found))
                if (list.length) console.log('  ' + kind + ': ' + list.join(' | '));
            }
          }
          await page.setViewportSize({width: mine[0][0], height: mine[0][1]});
          await state.undo?.(h);
          // The next state is looked at without this one's message.
          if (/Message$/.test(name)) await h.wait(4200);
          await h.wait(200);
        } catch (error) {
          failed++;
          console.log(`${screen} ${name} ${lang}: NOT REACHED ${String(error).split('\n')[0]}`);
          await page
            ?.screenshot({path: path.join(out, `${screen}-${name}-${lang}-stuck.png`)})
            .catch(() => {});
          at = null;
        }
      }
      await context?.close();
      if (errors.length) {
        failed++;
        console.log(`${screen} ${lang}: page errors ${errors[0]}`);
      }
    }
  }
await browser.close();
server.close();
console.log(`${findings} findings, ${failed} states not reached`);
process.exit(findings || failed ? 1 : 0);
