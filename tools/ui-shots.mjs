// Screenshots of the game's UI states (dialogs, panels, HUD), for judging the interface before and after
// a change. The rendering scenes and frame times are tools/shots.mjs; this drives the same built game to a
// named UI state and saves the whole viewport with the UI on, at a desktop and two phone sizes.
// Usage: node tools/ui-shots.mjs [--out=artifacts/ui-shots] [--viewports=desktop,portrait,landscape]
//          [--scenes=a,b] [--query=quality=medium] [--no-build] [--allow-software] [--list]
//   NODE_PATH must reach a `playwright` package (it is not a dependency of this repository).
// Writes <out>/<viewport>/<scene>.png and <out>/<viewport>/manifest.json. Every scene starts from a fresh
// page with empty storage and checks that the state it names is really on screen; a scene that cannot
// reach its state writes no picture, is listed as failed in the manifest and makes the run exit 1.
// The states are reached the way a player reaches them (clicks, keys, taps); where a screen position
// would have to be guessed (a part under the pointer) the page's own modules are asked, as shots.mjs does.
import {mkdir, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {root, serve, launchBrowser, checkRenderer, allModels} from './shots-common.mjs';

const args = process.argv.slice(2),
  option = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3),
  only = option('scenes')?.split(','),
  query = option('query') ?? '',
  outRoot = path.resolve(root, option('out') ?? 'artifacts/ui-shots');

const VIEWPORTS = {
  desktop: {viewport: {width: 1600, height: 900}},
  portrait: {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true},
  landscape: {viewport: {width: 844, height: 390}, hasTouch: true, isMobile: true}
};
const viewports = (option('viewports') ?? 'desktop,portrait,landscape').split(',');
for (const v of viewports) if (!VIEWPORTS[v]) throw Error('unknown viewport: ' + v);

const modalTitled = pattern => async h =>
  h.expect(
    p => {
      const modal = document.getElementById('modal');
      return modal.open && new RegExp(p).test(modal.querySelector('h2')?.textContent ?? '');
    },
    pattern.source,
    'the dialog is not open: ' + pattern.source
  );

/**
 * Scenes, in the order of a first session. `run(h)` drives the page (h: the helpers of `helpers` below)
 * and throws when the state is not reached. `touch: true` scenes exist on the phone viewports only,
 * `mouse: true` scenes on the desktop only (the 飛行 drop-down is part of the ≡ sheet on phones),
 * `toast: true` keeps a toast in the picture (the others wait for it to go).
 */
const SCENES = [
  // The loading screen, held by delaying the part models.
  {
    name: 'boot',
    async run(h) {
      let release;
      const gate = new Promise(resolve => (release = resolve));
      await h.page.route('**/*.glb', async route => {
        await gate;
        await route.continue();
      });
      h.after(async () => {
        // Let the start finish before the next page: an abandoned download is reported as an error.
        release();
        await h.booted();
        await h.page.unroute('**/*.glb');
      });
      await h.open({wait: false});
      await h.page.waitForFunction(() => document.getElementById('boot')?.dataset.live === '1', null, {
        timeout: 30000
      });
      await h.page.waitForTimeout(1200);
      await h.expect(
        () => {
          const boot = document.getElementById('boot');
          return !boot.hidden && !boot.classList.contains('done') && boot.getBoundingClientRect().width > 0;
        },
        null,
        'the loading screen is not up'
      );
    }
  },
  {
    name: 'center-first',
    async run(h) {
      await h.open();
      await h.expect(() => !document.getElementById('centerFirstSteps').hidden, null, 'no first-steps card');
    }
  },
  {
    name: 'center-returning',
    async run(h) {
      await h.returning();
      await h.expect(
        () =>
          document.getElementById('centerFirstSteps').hidden &&
          !document.getElementById('centerResume').disabled,
        null,
        'the centre does not show a flight in progress'
      );
    }
  },
  // The 運用 list (guidance, the session, the world history) opened.
  {
    name: 'center-records',
    async run(h) {
      await h.returning();
      await h.page.evaluate(() => {
        document.getElementById('centerRecords').open = true;
        document.getElementById('worldHistory').open = true;
        // On a short screen the list opens below the fold of the sidebar.
        document.getElementById('centerRecords').scrollIntoView({block: 'start'});
      });
      await h.expect(() => document.getElementById('worldHistoryRows').children.length > 0);
    }
  },
  {
    name: 'center-tracking',
    async run(h) {
      await h.returning();
      await h.click('#centerTracking');
      await h.expect(
        () =>
          document.getElementById('station')?.hidden === false &&
          !document.body.dataset.transit &&
          document.querySelectorAll('#station .stationRow').length > 0,
        null,
        'the tracking station lists no vessel'
      );
    }
  },
  // Choosing what departs from the pad (a saved design); the runway dialog is the same with another title.
  {
    name: 'center-pad',
    async run(h) {
      await h.returning();
      await h.click('#centerPad');
      await modalTitled(/発射台|Launch pad|Pad/)(h);
      await h.expect(() => document.querySelectorAll('#launchDesignRows .facilityRow').length > 0);
    }
  },
  // The exploration programme (探査計画) opened from the centre.
  {
    name: 'center-exploration',
    async run(h) {
      await h.returning();
      await h.click('#centerDelivery');
      await h.page.waitForTimeout(600);
      await h.expect(
        () =>
          [...document.querySelectorAll('.floatingWindow')].some(w => w.getBoundingClientRect().width > 0),
        null,
        'the exploration window is not open'
      );
    }
  },
  {
    name: 'workshop',
    async run(h) {
      await h.open();
      await h.workshop();
    }
  },
  // The 機体 panel (mass, TWR, checks, the staging list), which starts closed.
  {
    name: 'workshop-inspector',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.panel('inspector', true);
    }
  },
  {
    name: 'workshop-selected',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.selectPart('tank');
      await h.panel('inspector', true);
      await h.page.evaluate(() => document.getElementById('selection').scrollIntoView({block: 'start'}));
      await h.expect(() => !!document.querySelector('#selection .parttitle'), null, 'no part selected');
    }
  },
  // A part picked from the library, its ghost on an attachment node of the craft.
  {
    name: 'workshop-placing',
    async run(h) {
      await h.open();
      await h.workshop();
      if (h.touch) await h.panel('inspector', false);
      await h.click('#parts .partcard[data-card="tank"]');
      await h.page.waitForTimeout(400);
      await h.expect(() => !document.getElementById('placement').hidden, null, 'placing did not start');
      const at = await h.ghostOnNode();
      if (!at) throw Error('no canvas point puts the ghost on an attachment node');
      return `ghost at ${at.map(Math.round).join(',')}`;
    }
  },
  // The settings window of a part (right click, long press on touch): settings, paint, action groups.
  {
    name: 'workshop-part-window',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.openPartWindow('engine', 'design');
      await h.expect(
        () => !!document.querySelector('#designPartWindows .floatingWindow'),
        null,
        'no part window'
      );
    }
  },
  {
    name: 'workshop-paint',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.click('#paintTool');
      await h.expect(
        () => {
          const panel = document.getElementById('paintPanel');
          return !panel.hidden && panel.querySelectorAll('.paintScheme:not([hidden])').length > 1;
        },
        null,
        'the paint panel is not open'
      );
    }
  },
  {
    name: 'workshop-examples',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.click('#examples');
      await h.expect(
        () => document.getElementById('modal').open && document.querySelectorAll('[data-example]').length > 3,
        null,
        'the example dialog is not open'
      );
    }
  },
  // The saved designs (読込), after two saves.
  {
    name: 'workshop-designs',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.click('#save');
      await h.example('rocket', 'crew-launcher');
      await h.click('#save');
      await h.click('#load');
      await h.expect(
        () =>
          document.getElementById('modal').open &&
          document.querySelectorAll('#launchDesignRows .facilityRow').length === 2,
        null,
        'the design dialog does not list the two saved designs'
      );
    }
  },
  {
    name: 'workshop-diagnostics',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.example('rocket', 'crew-launcher');
      await h.panel('inspector', true);
      await h.page.evaluate(() => {
        // The panel opens with its short form; the diagnostics are in the long one (くわしく見る).
        if (document.getElementById('inspector').classList.contains('brief'))
          document.getElementById('craftMore').click();
        const panel = document.getElementById('designDiagnostics');
        panel.open = true;
        panel.scrollIntoView({block: 'start'});
      });
      await h.expect(() => {
        const panel = document.getElementById('designDiagnostics');
        return panel.open && panel.getBoundingClientRect().height > 60;
      });
    }
  },
  // Where the craft departs from: the selector and its notice at the foot of the 機体 panel.
  {
    name: 'workshop-departure',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.panel('inspector', true);
      // The panel as it opens; it is scrolled only where the selector is below the fold.
      await h.page.evaluate(() => document.getElementById('environment').scrollIntoView({block: 'nearest'}));
      await h.expect(() => {
        const r = document.getElementById('environment').getBoundingClientRect();
        return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight;
      });
    }
  },
  {
    name: 'hangar',
    async run(h) {
      await h.open();
      await h.workshop('sph');
      await h.example('vehicle', 'sport-jet');
      await h.expect(() => document.getElementById('sph').classList.contains('active'), null, 'not the SPH');
    }
  },
  {
    name: 'help-workshop',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.click('#help');
      await modalTitled(/操作|Controls/)(h);
    }
  },
  {
    name: 'flight-pad',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('land');
    }
  },
  // A climbing two-stage rocket with the automatic ascent window (自動投入) open and running.
  {
    name: 'flight-ascent',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.example('rocket', 'crew-launcher');
      await h.launch('land');
      await h.page.evaluate(() => {
        const button = [...document.querySelectorAll('#flightSystems > button')].find(
          b => !b.hidden && b.textContent.startsWith('自動投入')
        );
        document.getElementById('flightSystems').open = true;
        button?.click();
      });
      await h.expect(() => !!document.querySelector('.ascentWindow'), null, 'no automatic ascent window');
      await h.page.evaluate(() => document.querySelector('.ascentWindow .floatingContent > button').click());
      await h.page.waitForTimeout(14000);
      await h.expect(
        () => Number(document.getElementById('alt').textContent.replace(/[^0-9.]/g, '')) > 0,
        null,
        'the rocket did not leave the pad'
      );
    }
  },
  // The 機器 and 飛行 menus of the flight screen opened.
  {
    name: 'flight-menus',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('land');
      // On phones the 飛行 menu is part of the ≡ sheet (one sheet at a time): that is the picture there.
      if (h.touch) {
        await h.click('#menuButton');
        await h.expect(() => !document.getElementById('appMenu').hidden, null, 'the menu sheet is not open');
        return;
      }
      await h.page.evaluate(() => {
        document.getElementById('flightSystems').open = true;
        document.getElementById('flightMenu').open = true;
      });
    }
  },
  // A part's operation window in flight, the action group buttons and the list of this vessel's controls.
  {
    name: 'flight-part-window',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.openPartWindow('engine', 'design');
      await h.page.evaluate(() => {
        const select = document.querySelector('#designPartWindows .groupSelect');
        if (!select) throw Error('the engine offers no action group');
        select.value = '1';
        select.dispatchEvent(new Event('change', {bubbles: true}));
        document.querySelector('#designPartWindows .floatingWindow header button:last-child').click();
      });
      await h.launch('land');
      await h.page.evaluate(() => (document.getElementById('vesselControls').open = true));
      await h.openPartWindow('engine', 'flight');
      await h.expect(
        () =>
          !!document.querySelector('#partWindows .floatingWindow') &&
          !document.getElementById('actionGroups').hidden &&
          document.getElementById('vesselControls').open,
        null,
        'part window, action groups or the controls list missing'
      );
    }
  },
  {
    name: 'flight-inspector',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('land');
      await h.panel('inspector', true);
    }
  },
  // The staging stack of a three-stage rocket, the first stage burning.
  {
    name: 'flight-staging',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.example('rocket', 'moon-expedition');
      await h.launch('land');
      await h.page.keyboard.press('z');
      await h.page.keyboard.press('Space');
      await h.page.waitForTimeout(2500);
      await h.expect(
        () => document.querySelectorAll('#stageStack .stageStackRow').length >= 3,
        null,
        'fewer than three stages in the stack'
      );
    }
  },
  {
    name: 'flight-paused',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('land');
      await h.click('#flightPause');
      await h.expect(
        () => document.getElementById('flightPause').getAttribute('aria-pressed') === 'true',
        null,
        'not paused'
      );
    }
  },
  {
    name: 'help-flight',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('land');
      await h.click('#help');
      await modalTitled(/操作|Controls/)(h);
    }
  },
  // The SAS directions above the touch console.
  {
    name: 'flight-sas',
    touch: true,
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('land');
      await h.click('#touchSasToggle');
      await h.expect(
        () => getComputedStyle(document.getElementById('sasDirections')).display !== 'none',
        null,
        'the SAS directions are not shown'
      );
    }
  },
  {
    name: 'orbit-map',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('orbit');
      await h.click('#openOrbitMap');
      await h.page.waitForTimeout(1500);
      await h.expect(() => !document.getElementById('orbitOverlay').hidden, null, 'the map is not open');
    }
  },
  // A fixed manoeuvre plan on the map: 120 m/s prograde from the current position.
  {
    name: 'orbit-map-plan',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('orbit');
      await h.click('#openOrbitMap');
      await h.page.waitForTimeout(1000);
      await h.page.evaluate(() => {
        document.getElementById('mapPlanPanel').open = true;
        const enabled = document.getElementById('planEnabled');
        if (!enabled.checked) enabled.click();
        const dv = document.getElementById('planDeltaV');
        dv.value = '120';
        for (const type of ['input', 'change']) dv.dispatchEvent(new Event(type, {bubbles: true}));
      });
      await h.page.waitForTimeout(500);
      await h.click('#fixManeuver');
      await h.page.waitForTimeout(1500);
      await h.expect(
        () =>
          !document.getElementById('orbitOverlay').hidden &&
          !/^(マニューバなし|No plan)/.test(
            document.getElementById('fixedManeuverStatus').textContent.trim()
          ),
        null,
        'no manoeuvre was fixed'
      );
    }
  },
  // The docking window, with the docking practice craft (two vessels joined in orbit).
  {
    name: 'docking',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.example('practice', 'docking');
      await h.launch('orbit');
      await h.click('#openDocking');
      await h.page.waitForTimeout(800);
      await h.expect(
        () => {
          const w = document.querySelector('.floatingWindow .portAxes')?.closest('.floatingWindow');
          return !!w && !w.hidden && w.getBoundingClientRect().width > 0;
        },
        null,
        'the docking window is not open'
      );
    }
  },
  // A rocket dropped from 1 km without a parachute: what the player sees after the impact.
  {
    name: 'flight-crash',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('drop');
      await h.crashed();
      // The toast names the part at once; the result card follows when the wreck has come to rest.
      await h.result(/crashed/);
    }
  },
  // The same with the 飛行 menu and its damage record (損傷記録) opened.
  {
    name: 'flight-crash-log',
    mouse: true,
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('drop');
      await h.crashed();
      await h.page.evaluate(() => {
        document.getElementById('flightMenu').open = true;
        document.getElementById('failureLog').open = true;
      });
      await h.expect(() => document.getElementById('failureLog').getBoundingClientRect().height > 20);
    }
  },
  {
    name: 'perf-overlay',
    async run(h) {
      await h.open({query: 'perf'});
      await h.workshop();
      await h.launch('land');
      await h.page.waitForTimeout(2500);
      await h.expect(
        () => (document.querySelector('#perfReadout pre')?.textContent ?? '').length > 20,
        null,
        'the perf readout is empty'
      );
    }
  },
  {
    name: 'en-center-first',
    async run(h) {
      await h.open({lang: 'en'});
      await h.expect(() => !document.getElementById('centerFirstSteps').hidden, null, 'no first-steps card');
      await h.english();
    }
  },
  {
    name: 'en-workshop',
    async run(h) {
      await h.open({lang: 'en'});
      await h.workshop();
      await h.panel('inspector', true);
      await h.english();
    }
  },
  {
    name: 'en-flight-pad',
    async run(h) {
      await h.open({lang: 'en'});
      await h.workshop();
      await h.launch('land');
      await h.english();
    }
  },
  {
    name: 'en-help-flight',
    async run(h) {
      await h.open({lang: 'en'});
      await h.workshop();
      await h.launch('land');
      await h.click('#help');
      await modalTitled(/Controls|操作/)(h);
      await h.english();
    }
  },
  // The result card of a flight that came down safely: the first-steps rocket under its parachute.
  {
    name: 'flight-result-landed',
    async run(h) {
      await h.open();
      await h.click('#centerFirstSteps button');
      await h.page.waitForTimeout(1500);
      await h.launch('drop');
      // Ignition (throttle closed), the capsule leaves the rocket, the parachute.
      for (let i = 0; i < 3; i++) {
        await h.page.keyboard.press('Space');
        await h.page.waitForTimeout(700);
      }
      await h.result(/landed|splashed/);
    }
  },
  // 発射前からやり直す asked for in the middle of a flight: the question before the restart.
  {
    name: 'flight-restart',
    async run(h) {
      await h.open();
      await h.workshop();
      await h.launch('land');
      await h.page.keyboard.press('z');
      await h.page.keyboard.press('Space');
      await h.page.waitForTimeout(2500);
      await h.click('#restartFlight');
      await modalTitled(/やり直|again|Restart|restart/)(h);
    }
  },
  // The automatic-flight window of an aircraft in the air, with the conditions of the return listed.
  {
    name: 'flight-return-checklist',
    async run(h) {
      await h.open();
      await h.workshop('sph');
      await h.example('vehicle', 'sport-jet');
      await h.launch('drop');
      await h.click('#openCruise');
      await h.page.waitForTimeout(800);
      await h.expect(
        () => {
          const list = document.getElementById('returnChecklist');
          return !!list && !list.hidden && list.children.length > 0 && list.getBoundingClientRect().width > 0;
        },
        null,
        'the return checklist is not shown'
      );
    }
  },
  {
    name: 'en-flight-result-crash',
    async run(h) {
      await h.open({lang: 'en'});
      await h.workshop();
      await h.launch('drop');
      await h.crashed();
      await h.result(/crashed/);
      await h.english();
    }
  }
];

if (args.includes('--list')) {
  for (const s of SCENES) console.log(s.name + (s.touch ? ' (touch only)' : s.mouse ? ' (mouse only)' : ''));
  process.exit(0);
}
for (const name of only ?? []) if (!SCENES.some(s => s.name === name)) throw Error('unknown scene: ' + name);

if (!args.includes('--no-build')) {
  const {buildSite} = await import('./build.mjs');
  await buildSite({quiet: true});
}
const server = await serve(path.join(root, 'dist'));
const origin = `http://127.0.0.1:${server.address().port}/`;
const browser = await launchBrowser();
let failed = false;

/** The helpers a scene drives the page with. */
function helpers(page, touch) {
  const cleanups = [];
  const h = {
    page,
    touch,
    /** Runs after the scene's picture is taken. */
    after: fn => cleanups.push(fn),
    cleanups,
    async booted() {
      await page.waitForFunction(
        () => document.getElementById('loading')?.hidden && document.getElementById('boot')?.hidden,
        null,
        {timeout: 90000}
      );
      await allModels(page);
    },
    /** A fresh page with empty storage, at the space centre. */
    async open({lang, query: extra, wait = true} = {}) {
      // Cleared from a static file of the same origin (see shots.mjs).
      await page.goto(origin + 'THIRD-PARTY-NOTICES.txt');
      await page.evaluate(lang => {
        localStorage.clear();
        if (lang) localStorage.setItem('nemonaut-lang', lang);
      }, lang);
      const search = ['metrics=off', query, extra].filter(Boolean).join('&');
      await page.goto(origin + '?' + search, {waitUntil: wait ? 'load' : 'commit'});
      if (!wait) return;
      await h.booted();
      await page.waitForTimeout(1500);
      const isTouch = await page.evaluate(() => document.body.classList.contains('touch'));
      if (isTouch !== touch) throw Error(`body.touch is ${isTouch}, expected ${touch}`);
    },
    async expect(predicate, arg = null, message = 'the expected state is not on screen') {
      if (!(await page.evaluate(predicate, arg))) throw Error(message);
    },
    /** A change of screen runs behind the veil (transition-veil.ts): over when body has no data-transit. */
    async arrived() {
      await page.waitForFunction(() => !document.body.dataset.transit, null, {timeout: 60000});
    },
    /** Clicks through the element's own click(): it works under a covering panel and on touch alike. */
    async click(selector) {
      await page.evaluate(selector => {
        const e = document.querySelector(selector);
        if (!e) throw Error('no element: ' + selector);
        if (e.disabled) throw Error('disabled: ' + selector);
        e.click();
      }, selector);
      await h.arrived();
      await page.waitForTimeout(400);
    },
    async workshop(bay = 'vab') {
      await h.click(bay === 'sph' ? '#enterSPH' : '#enterVAB');
      await page.waitForTimeout(1500);
      await h.expect(() => document.getElementById('spaceCenter').hidden, null, 'still at the centre');
    },
    async example(group, key) {
      await page.evaluate(
        ([group, key]) => {
          document.getElementById('examples').click();
          document.querySelector(`[data-example-group="${group}"]`).click();
          document.querySelector(`[data-example="${key}"]`).click();
          const modal = document.getElementById('modal');
          if (modal.open) modal.close();
        },
        [group, key]
      );
      await page.waitForTimeout(1500);
    },
    /** Opens or closes a docked panel (`library`, `inspector`) by its dock button. */
    async panel(id, open) {
      await page.evaluate(
        ([id, open]) => {
          const button = document.querySelector(`#panelDock button[aria-controls="${id}"]`);
          if ((button.getAttribute('aria-expanded') === 'true') !== open) button.click();
        },
        [id, open]
      );
      await page.waitForTimeout(400);
    },
    async launch(environment) {
      await page.evaluate(environment => {
        const select = document.getElementById('environment');
        select.value = environment;
        select.dispatchEvent(new Event('change', {bubbles: true}));
        document.getElementById('launch').click();
      }, environment);
      await page.waitForFunction(
        () => document.body.classList.contains('flying') && !document.body.dataset.transit,
        null,
        {timeout: 30000}
      );
      await page.waitForTimeout(3500);
    },
    /** A world with one saved design and one vessel standing on the pad, seen from the space centre. */
    async returning() {
      await h.open();
      await h.workshop();
      await h.click('#save');
      await h.launch('land');
      await h.click('#toCenter');
      await page.waitForTimeout(1500);
      await h.expect(() => !document.getElementById('spaceCenter').hidden, null, 'not back at the centre');
    },
    /** Viewport position of the first part of `type`, pulled inside the canvas. */
    partPoint: type =>
      page.evaluate(async type => {
        const {state} = await import('./app-state.js');
        const {sceneCore, objects} = await import('./scene.js');
        const T = await import('three');
        const parts = state.flight ? state.flight.parts : state.parts,
          p = parts.find(p => p.type === type) ?? parts[0],
          {camera, canvas} = sceneCore(),
          r = canvas.getBoundingClientRect();
        camera.updateMatrixWorld();
        const v = new T.Box3().setFromObject(objects.get(p.id)).getCenter(new T.Vector3()).project(camera);
        const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
        return {
          id: p.id,
          x: clamp(r.left + ((v.x + 1) / 2) * r.width, r.left + 10, r.right - 10),
          y: clamp(r.top + ((1 - v.y) / 2) * r.height, r.top + 10, r.bottom - 10)
        };
      }, type),
    /** Selects a part as a click on it does. */
    async selectPart(type) {
      await page.evaluate(async type => {
        const {state} = await import('./app-state.js');
        const {select} = await import('./workshop-select.js');
        select((state.parts.find(p => p.type === type) ?? state.parts[0]).id);
      }, type);
      await page.waitForTimeout(400);
    },
    /** Opens the part window a right click (a long press on touch) on the part opens, next to the part. */
    async openPartWindow(type, kind) {
      const at = await h.partPoint(type);
      await page.evaluate(
        async ({at, kind}) => {
          const {partWindowPanels} = await import('./flight-panels.js');
          const {partWindows, designPartWindows} = partWindowPanels();
          (kind === 'flight' ? partWindows : designPartWindows).open(at.id, at.x, at.y);
        },
        {at, kind}
      );
      await page.waitForTimeout(500);
    },
    /**
     * While placing: moves the pointer (taps, on touch) over free canvas points, nearest the centre first,
     * until the ghost stands on an attachment node. Returns the point or null.
     */
    async ghostOnNode() {
      const points = await page.evaluate(touch => {
        // On touch a second tap within 30 px of a preview commits the part: the taps lie on one 40 px grid.
        const step = touch ? 40 : 30,
          c = document.getElementById('scene').getBoundingClientRect(),
          cx = c.left + c.width / 2,
          cy = c.top + c.height / 2,
          out = [];
        for (let x = c.left + step / 2; x < c.right; x += step)
          for (let y = c.top + step / 2; y < c.bottom; y += step)
            if (document.elementFromPoint(x, y)?.id === 'scene') out.push([x, y]);
        out.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
        // With a mouse: the craft stands in the middle, and its top node (the ghost in full view) is found
        // down the centre column before the nodes inside the stack.
        const column = [];
        if (!touch)
          for (let y = c.top + 8; y < cy; y += 8)
            if (document.elementFromPoint(cx, y)?.id === 'scene') column.push([cx, y]);
        return [...column, ...out.slice(0, 150)];
      }, touch);
      const partCount = () => page.evaluate(async () => (await import('./app-state.js')).state.parts.length);
      const before = await partCount();
      for (const [x, y] of points) {
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.move(x, y);
        await page.waitForTimeout(touch ? 250 : 60);
        const on = await page.evaluate(async () => {
          const {state} = await import('./app-state.js');
          return !!state.ghost?.visible && state.pendingPose?.attachment.mode === 'node';
        });
        if (!on) continue;
        const count = await partCount();
        if (count !== before) throw Error(`the search placed a part (${before} -> ${count} parts)`);
        return [x, y];
      }
      return null;
    },
    /** Waits for the first recorded failure (an impact, an overheated part). */
    async crashed() {
      await page.waitForFunction(() => document.getElementById('failureLog')?.hidden === false, null, {
        timeout: 90000
      });
      await page.waitForTimeout(1200);
    },
    /** Waits for the result card of the flight (kind: crashed, landed, splashed) and for it to settle. */
    async result(kind) {
      await page.waitForFunction(
        k => {
          const card = document.getElementById('flightResult');
          return !!card && !card.hidden && new RegExp(k).test(card.dataset.kind ?? '');
        },
        kind.source,
        {timeout: 150000}
      );
      await page.waitForTimeout(600);
    },
    /** No Japanese text is left on screen (the English display is complete). */
    async english() {
      const left = await page.evaluate(() => {
        const japanese = /[぀-ヿ㐀-鿿]/,
          walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT),
          found = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const parent = n.parentElement;
          if (!parent || parent.tagName === 'SCRIPT' || parent.tagName === 'STYLE') continue;
          if (japanese.test(n.data) && parent.getClientRects().length) found.push(n.data.trim().slice(0, 30));
        }
        return found;
      });
      h.notes.push(left.length ? `Japanese text left on screen: ${left.slice(0, 5).join(' | ')}` : '');
    },
    notes: []
  };
  return h;
}

try {
  for (const name of viewports) {
    const touch = !!VIEWPORTS[name].hasTouch,
      outDir = path.join(outRoot, name);
    await mkdir(outDir, {recursive: true});
    const context = await browser.newContext({...VIEWPORTS[name], deviceScaleFactor: 1});
    const page = await context.newPage();
    const errors = [];
    page.on('console', m => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', e => errors.push(String(e)));
    const manifest = {viewport: name, ...VIEWPORTS[name].viewport, touch, query, gl: null, scenes: []};
    let first = true;
    for (const scene of SCENES) {
      if ((only && !only.includes(scene.name)) || (scene.touch && !touch) || (scene.mouse && touch)) continue;
      const started = Date.now(),
        file = path.join(outDir, scene.name + '.png'),
        h = helpers(page, touch),
        seen = errors.length;
      let entry;
      try {
        const note = await scene.run(h);
        if (first) {
          manifest.gl = await checkRenderer(page, args.includes('--allow-software'));
          first = false;
        }
        if (!scene.toast)
          await page
            .waitForFunction(() => !document.getElementById('toast')?.classList.contains('show'), null, {
              timeout: 6000
            })
            .catch(() => {});
        await page.waitForTimeout(500);
        await page.screenshot({path: file});
        entry = {name: scene.name, ok: true, note: [note, ...h.notes].filter(Boolean).join('; ')};
      } catch (error) {
        if (/software renderer/.test(String(error))) throw error;
        failed = true;
        await rm(file, {force: true});
        entry = {name: scene.name, ok: false, error: String(error).split('\n')[0]};
      }
      for (const fn of h.cleanups)
        await fn().catch(error => {
          failed = true;
          entry.cleanup = String(error).split('\n')[0];
        });
      if (errors.length > seen) entry.consoleErrors = errors.slice(seen, seen + 5);
      manifest.scenes.push(entry);
      console.log(
        `${name} ${scene.name}: ${entry.ok ? 'ok' : 'FAILED ' + entry.error}` +
          (entry.note ? ` (${entry.note})` : '') +
          (entry.consoleErrors ? ` [console errors: ${entry.consoleErrors.length}]` : '') +
          ` ${((Date.now() - started) / 1000).toFixed(0)} s`
      );
    }
    manifest.errors = errors;
    await writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 1));
    console.log(`${name}: console errors: ${errors.length}` + (errors.length ? '\n' + errors[0] : ''));
    if (errors.length) failed = true;
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
