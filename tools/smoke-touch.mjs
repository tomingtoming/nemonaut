// Touch smoke check: drives the game as a phone (touch, no mouse or keyboard) in landscape
// and portrait, taps through the main path and saves a screenshot of each screen. Fails on a console
// error, a missing result, horizontal overflow, or when body.touch is not set.
// Usage: node tools/smoke-touch.mjs <url> [screenshot dir]
// Needs the playwright library (PLAYWRIGHT_MODULE = path or file URL of playwright/index.mjs when it
// is not installed in this repository) and Chrome (PLAYWRIGHT_CHANNEL, default 'chrome'; 'chromium' for
// playwright's own build). PLAYWRIGHT_ARGS adds browser flags (space separated).
// Headless Chrome on Linux draws WebGL in software (SwiftShader) unless given a GPU, e.g.
// PLAYWRIGHT_ARGS='--enable-gpu --use-angle=vulkan --enable-features=Vulkan'. In software the game runs at
// a few frames per second: every page call waits ~0.3 s for the busy main thread, a run takes about 15
// minutes, and the checks that depend on time (the climb, the double tap) are slower to pass. The renderer is
// printed at the start; progress goes to stderr; SMOKE_TIMEOUT_S (default 1500) ends a stuck run with the
// step it was on.
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [url, outDir = 'smoke-touch'] = process.argv.slice(2);
if (!url) throw Error('usage: node tools/smoke-touch.mjs <url> [screenshot dir]');
const spec = process.env.PLAYWRIGHT_MODULE ?? 'playwright';
const {chromium, devices} = await import(/^[A-Za-z]:|^\//.test(spec) ? pathToFileURL(spec).href : spec);
mkdirSync(outDir, {recursive: true});

let failed = 0;
const expect = (label, ok, value) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${value}`);
  if (!ok) failed = 1;
};
const started = Date.now();
let step = 'launch';
const progress = name => {
  step = name;
  console.error(`-- ${((Date.now() - started) / 1000).toFixed(0)} s ${name}`);
};
const deadline = Number(process.env.SMOKE_TIMEOUT_S ?? 1500);
setTimeout(() => {
  console.log(`FAIL no result within ${deadline} s, stuck at: ${step}`);
  process.exit(2);
}, deadline * 1000).unref();
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome',
  args: (process.env.PLAYWRIGHT_ARGS ?? '').split(/\s+/).filter(Boolean)
});
for (const name of ['Pixel 7 landscape', 'Pixel 7']) {
  const context = await browser.newContext({...devices[name]});
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', e => errors.push(e.message));
  const shot = file => (
    progress(`${name}: ${file}`),
    page.screenshot({path: path.join(outDir, `${name.replace(/\s+/g, '-')}-${file}.png`)})
  );
  const tag = name.includes('landscape') ? 'landscape' : 'portrait';
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) =>
    cdp.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y, id: 1}]});
  // Part windows: a long press on the canvas over a part opens the part window (right click on desktop).
  const partWindows = host =>
    page.evaluate(h => document.querySelectorAll(`#${h} .floatingWindow`).length, host);
  const closePartWindows = host =>
    page.evaluate(
      h =>
        document.querySelectorAll(`#${h} .floatingWindow header button:last-child`).forEach(b => b.click()),
      host
    );
  // The craft's screen point is not exposed: try canvas points nearest the canvas centre (only where the
  // canvas itself is on top) until a long press opens a window.
  // The view slides aside while a sheet is open and back when it closes: canvas points are only
  // meaningful once it is back (a loaded machine can take longer than any fixed wait).
  // A change of screen runs behind the veil (transition-veil.ts): it is over when body has no
  // data-transit (a loaded machine can take longer than any fixed wait).
  const arrived = () =>
    page.waitForFunction(() => !document.body.dataset.transit, null, {timeout: 60000}).catch(() => {});
  const viewSettled = () =>
    page
      .waitForFunction(
        () =>
          document.body.classList.contains('sheet-open') ||
          getComputedStyle(document.getElementById('scene')).transform === 'none',
        null,
        {timeout: 10000}
      )
      .catch(() => {});
  /** The middle of what the workshop's panels leave free: the craft stands there (workshop-centre.ts). */
  const freeCentre = () =>
    page.evaluate(async () => {
      const {freeView, freeMiddle} = await import(new URL('workshop-free-view.js', location.href).href),
        r = document.getElementById('scene').getBoundingClientRect(),
        {x, y} = freeMiddle(freeView(), r.width, r.height);
      return [r.left + r.width / 2 + x, r.top + r.height / 2 + y];
    });
  const longPressPart = async host => {
    await viewSettled();
    const middle = host === 'designPartWindows' ? await freeCentre() : null;
    const points = await page.evaluate(middle => {
      const c = document.getElementById('scene').getBoundingClientRect(),
        cx = middle?.[0] ?? c.left + c.width / 2,
        out = [];
      for (let x = c.left + 10; x < c.right; x += 10)
        for (let y = c.top + 10; y < c.bottom; y += 10)
          if (document.elementFromPoint(x, y)?.id === 'scene') out.push([x, y]);
      // The craft stands in the middle of the picture that the panels leave free.
      const cy = middle?.[1] ?? out.reduce((sum, p) => sum + p[1], 0) / Math.max(1, out.length);
      return out.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    }, middle);
    for (const [i, [x, y]] of points.slice(0, 40).entries()) {
      await viewSettled();
      await touch('touchStart', x, y);
      await page.waitForTimeout(700);
      const during = await partWindows(host);
      await touch('touchEnd', x, y);
      await page.waitForTimeout(300);
      if (during > 0 && (await partWindows(host)) > 0) return {x, y, tries: i + 1};
    }
    return null;
  };
  // A short tap. The release is sent 80 ms after the press without waiting for the page to answer the
  // press first: on a loaded machine that answer can take longer than the long-press time, and the tap
  // would then be a long press made by the tool, not by the game. What the canvas saw is kept in
  // `tapLog` (ms between events) so a failing expectation can say which it was.
  const quickTap = async (x, y) => {
    const press = touch('touchStart', x, y);
    await page.waitForTimeout(70);
    await Promise.all([press, touch('touchEnd', x, y)]);
  };
  let tapLog = '';
  const shortTap = async (x, y) => {
    await viewSettled();
    await page.evaluate(() => {
      const scene = document.getElementById('scene'),
        log = (window.__tapLog = []);
      if (scene.dataset.tapLogged) return;
      scene.dataset.tapLogged = '1';
      for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'contextmenu'])
        scene.addEventListener(type, e => window.__tapLog.push([e.type, Math.round(e.timeStamp)]), true);
      void log;
    });
    await quickTap(x, y);
    await page.waitForTimeout(700);
    tapLog = await page.evaluate(() => {
      const log = window.__tapLog ?? [],
        t0 = log[0]?.[1] ?? 0;
      return log.map(([type, t]) => `${type}+${t - t0}`).join(' ');
    });
  };
  // Layout: the key controls of a screen do not overlap each other and lie inside the viewport, and
  // the visible buttons in its key panels are at least 40 px in both directions (touch targets).
  const checkLayout = async (screen, keys, panels) => {
    const r = await page.evaluate(
      ({keys, panels}) => {
        const shown = e => {
          const b = e.getBoundingClientRect(),
            cs = getComputedStyle(e);
          return b.width > 0 && b.height > 0 && cs.visibility !== 'hidden' && !e.closest('[hidden]');
        };
        const boxes = keys.flatMap(k =>
          [...document.querySelectorAll(k)]
            .filter(shown)
            .map((e, i) => ({k: k + (i ? '#' + i : ''), b: e.getBoundingClientRect()}))
        );
        const overlaps = [];
        for (let i = 0; i < boxes.length; i++)
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i].b,
              c = boxes[j].b;
            if (
              Math.min(a.right, c.right) - Math.max(a.left, c.left) > 1 &&
              Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > 1
            )
              overlaps.push(boxes[i].k + ' x ' + boxes[j].k);
          }
        const outside = boxes
          .filter(
            ({b}) => b.left < -1 || b.top < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1
          )
          .map(({k}) => k);
        const small = panels.flatMap(p =>
          [...document.querySelectorAll(p + ' :is(button,summary)')]
            .filter(
              e =>
                // A disabled button is a picture, not a target (the stage icons in flight).
                shown(e) &&
                !e.disabled &&
                (e.getBoundingClientRect().width < 40 || e.getBoundingClientRect().height < 40)
            )
            .map(e => {
              const b = e.getBoundingClientRect();
              return `${p} "${(e.textContent ?? '').trim().slice(0, 12)}" ${Math.round(b.width)}x${Math.round(b.height)}`;
            })
        );
        return {count: boxes.length, overlaps, outside, small};
      },
      {keys, panels}
    );
    expect(
      `${tag} ${screen} key controls do not overlap (${r.count})`,
      r.overlaps.length === 0,
      r.overlaps.join(', ') || 0
    );
    expect(
      `${tag} ${screen} key controls inside the viewport`,
      r.outside.length === 0,
      r.outside.join(', ') || 0
    );
    expect(
      `${tag} ${screen} touch targets >= 40 px`,
      r.small.length === 0,
      r.small.slice(0, 8).join(', ') || 0
    );
  };
  const selectedPart = () => page.evaluate(() => !!document.querySelector('#selection .parttitle'));
  progress(`${name}: load`);
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById('boot')?.classList.contains('done'), null, {
    timeout: 60000
  });
  await page.waitForTimeout(1500);
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2'),
      info = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'no WebGL2';
  });
  console.log(`info WebGL renderer: ${renderer}`);
  if (/SwiftShader|llvmpipe|Software/i.test(renderer))
    console.error('-- software WebGL: expect a slow run (see PLAYWRIGHT_ARGS in the header)');
  const layout = () =>
    page.evaluate(() => ({
      touch: document.body.classList.contains('touch'),
      overflow: document.documentElement.scrollWidth > innerWidth
    }));
  let l = await layout();
  expect(`${tag} body.touch`, l.touch, l.touch);
  expect(`${tag} center no overflow`, !l.overflow, l.overflow);
  await shot('center');
  // Performance: on touch the renderers draw at a capped pixel ratio (main 1.5, space centre 1.25).
  const pixelRatio = id =>
    page.evaluate(id => {
      const c = document.getElementById(id);
      return c && c.clientWidth ? c.width / c.clientWidth : null;
    }, id);
  const centerRatio = await pixelRatio('centerScene');
  expect(
    `${tag} space centre pixel ratio <= 1.25`,
    centerRatio !== null && centerRatio <= 1.25 + 0.01,
    centerRatio
  );
  await checkLayout(
    'center',
    ['.centerSidebar', '.centerFacilityCard', '#audioButton', '#fullscreenButton'],
    []
  );
  const fullscreen = await page.evaluate(() => document.fullscreenEnabled);
  if (fullscreen) {
    await page.tap('#fullscreenButton');
    await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
    expect(
      `${tag} the whole game fills the screen`,
      await page.locator('#fullscreenButton.exit').isVisible(),
      'center'
    );
  }
  await page.tap('#enterVAB');
  await arrived();
  await page.waitForTimeout(3000);
  l = await layout();
  expect(`${tag} workshop no overflow`, !l.overflow, l.overflow);
  await shot('workshop');
  // Part cards keep their height (names readable) and no key letters show on touch (real-device report).
  const cards = await page.evaluate(() => {
    const card = document.querySelector('#library .partcard'),
      name = card?.querySelector('strong')?.getBoundingClientRect(),
      box = card?.getBoundingClientRect();
    const toolbar = document.getElementById('toolbar');
    const keys = (toolbar?.innerText.match(/(^|\s)[A-Z](?=\s|$)/g) ?? []).map(k => k.trim());
    return {
      height: Math.round(box?.height ?? 0),
      nameInside: !!name && !!box && name.bottom <= box.bottom + 0.5 && name.height > 0,
      keys: keys.join(',')
    };
  });
  expect(`${tag} part card name visible`, cards.height >= 60 && cards.nameInside, JSON.stringify(cards));
  expect(`${tag} no key letters in the toolbar`, cards.keys === '', JSON.stringify(cards.keys));
  const mainRatio = await pixelRatio('scene');
  expect(`${tag} main pixel ratio <= 1.5`, mainRatio !== null && mainRatio <= 1.5 + 0.01, mainRatio);
  await checkLayout(
    'workshop',
    [
      'header nav',
      'header>#craftName',
      '.craftFiles',
      '.headright',
      '#panelDock button',
      '.viewactions',
      '#library',
      '#toolbar',
      '#stageDock',
      '#audioButton'
    ],
    ['header', '#panelDock', '.viewactions', '#categories', '#toolbar', '#stageDock']
  );
  // On touch the file buttons live in the ≡ menu sheet: open it, check them, close it.
  await page.tap('#menuButton');
  await page.waitForTimeout(400);
  const files = await page.evaluate(() =>
    ['save', 'load', 'examples'].map(id => {
      const e = document.getElementById(id),
        b = e?.getBoundingClientRect(),
        top = b && b.width > 0 && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return `${id}:${!!top && !!e?.contains(top) && b.right <= innerWidth && b.bottom <= innerHeight}`;
    })
  );
  expect(
    `${tag} save/load/examples reachable`,
    files.every(f => f.endsWith('true')),
    files.join(' ')
  );
  if (fullscreen) {
    await page.tap('#appMenu #fullscreenButton');
    await page.waitForFunction(() => !document.fullscreenElement);
    const closed = await page.evaluate(
      () => document.getElementById('appMenu').hidden && !document.querySelector('#fullscreenButton.exit')
    );
    expect(`${tag} exit fullscreen from the workshop menu`, closed, closed);
    await page.tap('#menuButton');
  }
  await page.tap('#appMenu .sheetClose');
  await page.waitForTimeout(400);
  const selectedBefore = await selectedPart();
  const designHit = await longPressPart('designPartWindows');
  expect(`${tag} workshop long press opens a design part window`, !!designHit, JSON.stringify(designHit));
  if (designHit) {
    await shot('workshop-partwindow');
    // The window is about the part that was pressed: it is the selected one from then on.
    expect(`${tag} long press selects the part`, !!(await selectedPart()), selectedBefore);
    await closePartWindows('designPartWindows');
    // The view slides back from under the closed sheet before the next tap.
    await page.waitForTimeout(400);
    // The view has turned to the part: it stands in the middle of the free picture now.
    const at = await freeCentre();
    await page.waitForTimeout(600);
    await shortTap(at[0], at[1]);
    const opened = await partWindows('designPartWindows');
    expect(`${tag} workshop short tap opens no window`, opened === 0, `${opened} ${tapLog}`);
    expect(`${tag} workshop short tap still selects`, await selectedPart(), await selectedPart());
    await closePartWindows('designPartWindows');
  }
  // Placement: the first tap previews the ghost (no part added), a second tap on it places the part;
  // which ends placing; the touch cancel button does so without placing. Taps go to the canvas through CDP.
  const partCount = () => page.evaluate(() => Number(document.getElementById('count')?.textContent));
  const placement = () =>
    page.evaluate(() => {
      const e = document.getElementById('placement');
      return {
        shown: !!e && !e.hidden && e.getBoundingClientRect().width > 0,
        preview: e?.dataset.touchPreview ?? null,
        text: e?.firstChild?.textContent ?? ''
      };
    });
  const canvasPoints = step =>
    page.evaluate(step => {
      const c = document.getElementById('scene').getBoundingClientRect(),
        cx = c.left + c.width / 2,
        cy = c.top + c.height / 2,
        out = [];
      for (let x = c.left + step / 2; x < c.right; x += step)
        for (let y = c.top + step / 2; y < c.bottom; y += step)
          if (document.elementFromPoint(x, y)?.id === 'scene') out.push([x, y]);
      return out.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    }, step);
  const countBefore = await partCount();
  // In portrait the open vessel panel covers the part library: close it first, as a player would.
  const cardCovered = await page.evaluate(() => {
    const c = document.querySelector('#parts .partcard'),
      b = c?.getBoundingClientRect(),
      top = b && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return !top || !c.contains(top);
  });
  if (cardCovered) {
    await page.tap('#inspector .sheetClose');
    await page.waitForTimeout(300);
  }
  await page.tap('#parts .partcard');
  await page.waitForTimeout(500);
  const started = await placement();
  expect(
    `${tag} part card tap starts placing (tap hint, no keys)`,
    started.shown && /タップ|Tap/.test(started.text) && !/Esc|クリック|Click/.test(started.text),
    JSON.stringify(started)
  );
  // Points 40 px apart (beyond the commit radius), centre first, until a tap previews on an attach node.
  let previewAt = null,
    previewTries = 0;
  for (const [x, y] of (await canvasPoints(40)).slice(0, 30)) {
    previewTries++;
    await quickTap(x, y);
    await page.waitForTimeout(250);
    if ((await placement()).preview === 'node') {
      previewAt = [x, y];
      break;
    }
  }
  const previewed = await placement(),
    countPreview = await partCount();
  expect(
    `${tag} first tap previews on an attach node`,
    !!previewAt && /もう一度タップ|Tap again/.test(previewed.text),
    JSON.stringify({previewAt, previewTries, ...previewed})
  );
  expect(`${tag} first tap adds no part`, countPreview === countBefore, `${countBefore} -> ${countPreview}`);
  await shot('workshop-place-preview');
  await checkLayout(
    'workshop placing',
    ['#placement', '#toolbar', '.viewactions', '#panelDock button'],
    ['#placement']
  );
  if (previewAt) {
    await quickTap(previewAt[0], previewAt[1]);
    await page.waitForTimeout(800);
    const placed = await placement(),
      countPlaced = await partCount();
    expect(
      `${tag} second tap on the preview places the part`,
      countPlaced > countBefore && placed.preview === null,
      `${countBefore} -> ${countPlaced} ${JSON.stringify(placed)}`
    );
    await shot('workshop-place-placed');
  }
  // One part, then the hand is empty; taken again, it is put away by the cancel button.
  expect(`${tag} a placed part leaves the hand empty`, !(await placement()).shown, previewAt);
  if (!(await placement()).shown) await page.tap('#parts .partcard');
  await page.waitForTimeout(300);
  await page.tap('#placementCancel');
  await page.waitForTimeout(300);
  expect(
    `${tag} touch cancel button ends placing`,
    !(await placement()).shown,
    JSON.stringify(await placement())
  );
  while ((await partCount()) > countBefore && (await page.isEnabled('#undo'))) {
    await page.evaluate(() => document.getElementById('undo').click());
    await page.waitForTimeout(400);
  }
  expect(`${tag} undo restores the part count`, (await partCount()) === countBefore, await partCount());
  // Gizmo: select a part, switch to translate, drag the gizmo centre with one finger: the part moves and
  // the camera does not rotate. The camera and gizmo are read from the page's own scene module (test only).
  const sceneModule = new URL('scene.js', page.url()).href;
  const view = () =>
    page.evaluate(async u => {
      const {sceneCore, editorMarkers} = await import(u),
        {camera, canvas} = sceneCore(),
        {gizmo} = editorMarkers(),
        r = canvas.getBoundingClientRect();
      camera.updateMatrixWorld();
      const o = gizmo.object,
        p = o ? o.getWorldPosition(o.position.clone()).project(camera) : null;
      return {
        camera: camera.matrixWorld.elements.map(v => +v.toFixed(4)),
        size: gizmo.size,
        attached: !!o,
        axis: gizmo.axis,
        dragging: gizmo.dragging,
        screen: p && [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height]
      };
    }, sceneModule);
  const partPos = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('#selection .partPose .posePlaces input')].map(i => i.value).join(',')
    );
  const cameraMoved = (a, b) => a.camera.some((v, i) => Math.abs(v - b.camera[i]) > 1e-3);
  // The view may have moved to keep the placed part in the picture: look for a part anew.
  const gizmoHit = designHit && (await longPressPart('designPartWindows'));
  if (gizmoHit) {
    await closePartWindows('designPartWindows');
    await page.waitForTimeout(400);
    await page.waitForTimeout(600);
    await shortTap(...(await freeCentre()));
    // On a loaded machine the tap can last long enough to count as a long press: a part sheet would
    // hide the toolbar, so close any before going on.
    await closePartWindows('designPartWindows');
    await page.tap('#toolbar button[data-mode=translate]');
    await page.waitForTimeout(500);
    const g0 = await view(),
      pos0 = await partPos();
    expect(
      `${tag} gizmo attached and enlarged`,
      g0.attached && g0.size > 1.2,
      `${g0.attached} ${g0.size} selected=${await selectedPart()} windows=${await partWindows('designPartWindows')} ${tapLog}`
    );
    if (g0.attached && g0.screen) {
      const [gx, gy] = g0.screen;
      await touch('touchStart', gx, gy);
      await page.waitForTimeout(50);
      const grabbed = await view();
      for (let i = 1; i <= 8; i++) await touch('touchMove', gx + i * 6, gy - i * 4);
      await page.waitForTimeout(100);
      const during = await view();
      await touch('touchEnd', gx + 48, gy - 32);
      await page.waitForTimeout(600);
      const g1 = await view(),
        pos1 = await partPos();
      expect(
        `${tag} finger on the gizmo grabs a handle`,
        grabbed.dragging,
        `${grabbed.axis} ${grabbed.dragging}`
      );
      expect(`${tag} gizmo drag moves the part`, pos1 !== pos0 && pos1 !== '', `${pos0} -> ${pos1}`);
      expect(
        `${tag} gizmo drag does not rotate the camera`,
        !cameraMoved(g0, during) && !cameraMoved(g0, g1),
        cameraMoved(g0, g1)
      );
      await shot('workshop-gizmo');
      // Control: the same finger drag away from the gizmo rotates the camera (the observable works).
      const innerFreeBottom = await page.evaluate(() => {
        const r = document.querySelector('#viewport>.metrics')?.getBoundingClientRect();
        return r && r.top > innerHeight / 2 ? r.top : innerHeight;
      });
      // Clear of every panel's edge: a finger that near a button is taken as meant for it.
      const clear = ([x, y]) =>
        page.evaluate(
          ([x, y]) =>
            [-28, 0, 28].every(dx =>
              [-28, 0, 28].every(dy => document.elementFromPoint(x + dx, y + dy)?.id === 'scene')
            ),
          [x, y]
        );
      // Over it, not in the strip above the part tray: a drag there moves the tray.
      let free = null;
      // From where the gizmo stands now, with its arrows; the farthest place first.
      const [hx, hy] = g1.screen ?? [gx, gy],
        off = at => Math.hypot(at[0] - hx, at[1] - hy);
      for (const at of (await canvasPoints(20)).sort((a, b) => off(b) - off(a)))
        if (
          off(at) > 120 &&
          at[1] < innerFreeBottom &&
          (await clear(at)) &&
          (await clear([at[0] + 48, at[1]]))
        ) {
          free = at;
          break;
        }
      if (free) {
        await touch('touchStart', free[0], free[1]);
        for (let i = 1; i <= 8; i++) await touch('touchMove', free[0] + i * 6, free[1]);
        await touch('touchEnd', free[0] + 48, free[1]);
        await page.waitForTimeout(600);
        expect(
          `${tag} control: a free drag rotates the camera`,
          cameraMoved(g1, await view()),
          `from ${free.map(Math.round)}`
        );
      }
      await page.evaluate(() => document.getElementById('undo').click());
      await page.waitForTimeout(400);
    }
    await page.tap('#toolbar button[data-mode=select]');
    await page.waitForTimeout(300);
  }
  await page.tap('#launch');
  await arrived();
  await page.waitForTimeout(6000);
  await shot('flight');
  // On the pad (before staging) the vessel stands still.
  const flightHit = await longPressPart('partWindows');
  expect(`${tag} flight long press opens a part window`, !!flightHit, JSON.stringify(flightHit));
  if (flightHit) {
    await shot('flight-partwindow');
    await closePartWindows('partWindows');
    // The view slides back from under the closed sheet before the next tap.
    await page.waitForTimeout(400);
    await shortTap(flightHit.x, flightHit.y);
    const opened = await partWindows('partWindows');
    expect(`${tag} flight short tap opens no window`, opened === 0, opened);
    // A window left open would be the one sheet on screen and hide the controls checked below.
    if (opened) await closePartWindows('partWindows');
  }
  const flightKeys = [
    '#universalTime',
    '.hudreadings.altimeter',
    '#flightQuickNav',
    '.navpanel',
    '#flightReadouts',
    '#flightMenu',
    '#flightSystems',
    '#stageDock',
    '#openDocking',
    '#audioButton',
    '#panelDock button[aria-controls=inspector]',
    '.headright',
    '#touchStick',
    '#touchFlight .touchRoll',
    '#touchFlight .touchMain',
    '#vesselControls'
  ];
  const flightPanels = [
    '.navpanel',
    '#stageDock',
    '#touchFlight',
    '#flightQuickNav',
    '#panelDock',
    '.headright',
    '#flightMenu',
    '#flightSystems',
    '#vesselControls'
  ];
  // A part selected in the workshop opens the vessel panel, which stays open in flight: it must not cover
  // the flight controls either. Then close it for the rest of the run.
  const inspectorToggle = '#panelDock button[aria-controls=inspector]';
  // In flight the 機体 button is an entry of the ≡ menu; the panel is a sheet with its own close button.
  if ((await page.getAttribute(inspectorToggle, 'aria-expanded')) !== 'true') {
    await page.tap('#menuButton');
    await page.waitForTimeout(400);
    await page.tap(inspectorToggle);
  }
  await page.waitForTimeout(400);
  const oneSheet = await page.evaluate(() => ({
    open: document.body.classList.contains('sheet-open'),
    menu: document.getElementById('appMenu').hidden,
    hud: getComputedStyle(document.querySelector('.navpanel')).visibility
  }));
  expect(
    `${tag} the vessel panel is the one open sheet and the HUD steps aside`,
    oneSheet.open && oneSheet.menu && oneSheet.hud === 'hidden',
    JSON.stringify(oneSheet)
  );
  await checkLayout(
    'flight vessel panel',
    [
      '#inspector',
      '.navpanel',
      '#touchStick',
      '#touchFlight .touchRoll',
      '#touchFlight .touchMain',
      '#flightSystems',
      inspectorToggle,
      '.headright',
      '#stageDock'
    ],
    []
  );
  await shot('flight-inspector');
  await page.tap('#inspector .sheetClose');
  await page.waitForTimeout(400);
  await checkLayout('flight', flightKeys, flightPanels);
  // The controls panel lists this vessel's controls by on-screen names, no key letters; 「? 操作」 opens
  // the full list with touch gestures.
  const noKeys = text => !/(^|[\s/·])([A-Z]|Space|Shift|Ctrl)(?=[\s/·]|$)/m.test(text);
  // On touch it starts collapsed; a tap on its title opens it.
  const startsCollapsed = await page.evaluate(() => {
    const e = document.getElementById('vesselControls');
    return !!e && !e.hidden && !e.open;
  });
  expect(`${tag} controls panel starts collapsed on touch`, startsCollapsed, startsCollapsed);
  await page.tap('#menuButton');
  await page.waitForTimeout(400);
  await page.tap('#vesselControls summary');
  await page.waitForTimeout(300);
  const panel = await page.evaluate(() => {
    const e = document.getElementById('vesselControls');
    return e
      ? {
          open: e.open,
          shown: e.getBoundingClientRect().height > 0,
          rows: e.querySelectorAll('dt').length,
          text: e.innerText
        }
      : null;
  });
  expect(
    `${tag} controls panel shown open with rows`,
    !!panel && panel.open && panel.shown && panel.rows >= 3,
    JSON.stringify(panel && {open: panel.open, shown: panel.shown, rows: panel.rows})
  );
  expect(
    `${tag} controls panel has no key letters`,
    !!panel && noKeys(panel.text),
    JSON.stringify(panel?.text)
  );
  expect(`${tag} controls panel names the throttle buttons`, !!panel && /「全推力」/.test(panel.text), '');
  await shot('flight-controls-panel');
  // 「? 操作」 is in the same menu (still open).
  await page.tap('#help');
  await page.waitForTimeout(500);
  const help = await page.evaluate(() => ({
    open: document.getElementById('modal').open,
    text: document.getElementById('modalBody').innerText
  }));
  expect(`${tag} help opens by tap`, help.open && /「次段」/.test(help.text), help.open);
  expect(`${tag} help has no key letters on touch`, noKeys(help.text), '');
  await shot('flight-help');
  await page.tap('#modal .close');
  await page.waitForTimeout(300);
  // The SAS directions open above the compact console and close after a choice.
  await page.tap('#touchSasToggle');
  await page.waitForTimeout(300);
  await checkLayout(
    'flight SAS directions',
    ['#sasDirections', '#navball', '#touchStick'],
    ['#sasDirections']
  );
  await shot('flight-sas');
  await page.tap('#sasDirections button[data-mode=hold]');
  await page.waitForTimeout(300);
  const sasClosed = await page.evaluate(
    () => getComputedStyle(document.getElementById('sasDirections')).display
  );
  expect(`${tag} SAS directions close after a choice`, sasClosed === 'none', sasClosed);
  // Flight controls: stage, full throttle and the stick feed the keyboard's held-key path.
  const controls = await page.evaluate(() => {
    const visible = e => !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0;
    // On a phone the one stage button is 「次段」 by the thumb; the stage box keeps the list only.
    const stage = [...document.querySelectorAll('#touchFlight button')].find(b =>
        /次段|Stage/.test(b.textContent)
      ),
      box = stage?.getBoundingClientRect(),
      top = box && document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      pad: visible(document.getElementById('touchFlight')),
      stick: visible(document.getElementById('touchStick')),
      stageReachable: !!top && !!stage?.contains(top)
    };
  });
  expect(`${tag} touch flight controls shown`, controls.pad && controls.stick, JSON.stringify(controls));
  expect(`${tag} the stage button is reachable`, controls.stageReachable, controls.stageReachable);
  // The gear button exists only for craft with retractable gear: none on the rocket here.
  const gearShown = await page.evaluate(() =>
    ['#touchFlight button[data-code=KeyG]', '#gear'].map(s => {
      const e = document.querySelector(s);
      return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0;
    })
  );
  expect(`${tag} no gear button without landing gear`, !gearShown.some(Boolean), JSON.stringify(gearShown));
  await page.tap('#touchFlight button[data-code=Space]');
  await page.waitForTimeout(1500);
  const toast = await page.evaluate(() => document.getElementById('toast')?.textContent ?? '');
  expect(`${tag} stage by touch button`, /ステージ|Stage/.test(toast), toast);
  expect(`${tag} ignition hint without keys`, /「全推力」/.test(toast) && !/Zで/.test(toast), toast);
  const readout = () =>
    page.evaluate(() => ({
      alt: Number(document.getElementById('alt')?.textContent?.replace(/[^0-9.-]/g, '')),
      unit: document.getElementById('alt')?.nextElementSibling?.textContent ?? '',
      attitude: document.getElementById('navPitch')?.textContent ?? '',
      held: document.getElementById('touchFlight')?.dataset.held ?? '',
      throttle: document.getElementById('throttleVal')?.textContent ?? ''
    }));
  const before = await readout();
  await page.tap('#touchFlight button[data-code=KeyZ]');
  // At least 4 s; in software rendering the simulation runs slower than the clock, so wait for the climb
  // (up to 30 s) rather than for a fixed time.
  await page.waitForTimeout(4000);
  const meters = r => r.alt * (r.unit.trim() === 'km' ? 1000 : 1);
  let climbing = await readout();
  for (let waited = 4; waited < 30 && meters(climbing) <= meters(before) + 5; waited++) {
    await page.waitForTimeout(1000);
    climbing = await readout();
  }
  expect(`${tag} full throttle by tap`, climbing.throttle === '100%', climbing.throttle);
  expect(
    `${tag} altitude increases`,
    meters(climbing) > meters(before) + 5,
    `${before.alt} -> ${climbing.alt}`
  );
  // Drag the stick up (W, pitch) with a real touch through CDP and hold it.
  const stick = await page.locator('#touchStick').boundingBox();
  const cx = stick.x + stick.width / 2,
    cy = stick.y + stick.height / 2;
  await touch('touchStart', cx, cy);
  for (let i = 1; i <= 5; i++) await touch('touchMove', cx + i, cy - i * 10);
  await page.waitForTimeout(400);
  const holding = await readout();
  await page.waitForTimeout(2000);
  const turned = await readout();
  await shot('flight-stick');
  await touch('touchEnd', cx, cy - 50);
  await page.waitForTimeout(300);
  const released = await readout();
  expect(`${tag} stick holds W`, holding.held === 'KeyW', holding.held);
  expect(
    `${tag} attitude changes with the stick`,
    turned.attitude !== climbing.attitude,
    `${climbing.attitude} -> ${turned.attitude}`
  );
  expect(`${tag} stick released`, released.held === '', JSON.stringify(released.held));
  // Orbit map: open by tap, pinch out zooms in (the #mapScale readout shrinks), a double tap on the
  // body re-centres (focus switches, extent resets), close by tap.
  await page.tap('#openOrbitMap');
  await arrived();
  await page.waitForTimeout(1500);
  const mapState = () =>
    page.evaluate(() => {
      const overlay = document.getElementById('orbitOverlay');
      return {
        visible: !!overlay && !overlay.hidden && overlay.getBoundingClientRect().width > 0,
        km: Number(document.getElementById('mapScale')?.textContent?.replace(/[^0-9.]/g, '')),
        focus: document.querySelector('.mapToolbar button[aria-pressed=true]')?.dataset.focus ?? ''
      };
    });
  const mapOpen = await mapState();
  await checkLayout(
    'orbit map',
    [
      '.mapToolbar',
      '#closeOrbitMap',
      '#mapPlanPanel',
      '#mapOrbitPanel',
      '#mapMoonPanel',
      '.mapTargets',
      '#mapThrottle'
    ],
    ['.mapToolbar', '#orbitOverlay .mapHeader', '#mapThrottle']
  );
  expect(`${tag} orbit map opens by tap`, mapOpen.visible && mapOpen.km > 0, JSON.stringify(mapOpen));
  // Free canvas points (not under the toolbar or panels), nearest the canvas centre first.
  const mapPoints = await page.evaluate(() => {
    const c = document.getElementById('largeOrbitMap').getBoundingClientRect(),
      cx = c.left + c.width / 2,
      cy = c.top + c.height / 2,
      out = [];
    for (let x = c.left + 10; x < c.right; x += 10)
      for (let y = c.top + 10; y < c.bottom; y += 10)
        if (document.elementFromPoint(x, y)?.id === 'largeOrbitMap') out.push([x, y]);
    return out.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
  });
  // A horizontal pair of free points 40 px apart moving to 160 px apart.
  const pair = mapPoints.find(([x, y]) =>
    [-80, -20, 20, 80].every(d => mapPoints.some(p => p[0] === x + d && p[1] === y))
  );
  expect(`${tag} free map area for a pinch`, !!pair, JSON.stringify(pair));
  if (pair) {
    const [px, py] = pair,
      fingers = d => [
        {x: px - d, y: py, id: 11},
        {x: px + d, y: py, id: 12}
      ];
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: fingers(20)});
    for (let d = 30; d <= 80; d += 10)
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: fingers(d)});
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await page.waitForTimeout(500);
    const pinched = await mapState();
    expect(
      `${tag} pinch out zooms in`,
      pinched.km < mapOpen.km * 0.5 && pinched.km > 0,
      `${mapOpen.km} km -> ${pinched.km} km`
    );
    await shot('orbitmap-pinch');
    // Zoomed in, the current body fills the middle of the map: double tap there re-centres on it.
    await page.waitForTimeout(400);
    // The four touches are sent without waiting for each to be handled: on a busy main thread (software
    // rendering) the acknowledgements alone took longer than the 300 ms a double tap may span.
    await Promise.all(['touchStart', 'touchEnd', 'touchStart', 'touchEnd'].map(type => touch(type, px, py)));
    await page.waitForTimeout(500);
    const centred = await mapState();
    expect(
      `${tag} double tap re-centres`,
      centred.focus !== pinched.focus && centred.km !== pinched.km,
      `${pinched.focus} ${pinched.km} km -> ${centred.focus} ${centred.km} km`
    );
    await shot('orbitmap-doubletap');
  }
  await page.tap('#closeOrbitMap');
  await page.waitForTimeout(800);
  const mapClosed = await mapState();
  expect(`${tag} orbit map closes by tap`, !mapClosed.visible, JSON.stringify(mapClosed));
  l = await layout();
  expect(`${tag} flight no overflow`, !l.overflow, l.overflow);
  expect(`${tag} console errors`, errors.length === 0, errors.length ? errors.slice(0, 3).join(' | ') : 0);
  await context.close();
}
await browser.close();
process.exitCode = failed;
