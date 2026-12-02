import test from 'node:test';
import assert from 'node:assert/strict';
import {BootProgress, BOOT_STAGES, MODULE_SHARE} from '../dist/boot-progress.js';
import {preloadModules} from '../tools/build.mjs';

test('the bar runs from 0 to 1 through the stages in order, by their weights', () => {
  const progress = new BootProgress(),
    total = BOOT_STAGES.reduce((sum, s) => sum + s.weight, 0);
  assert.equal(progress.value, 0);
  let before = 0;
  for (const stage of BOOT_STAGES) {
    progress.set(stage.id);
    assert.equal(progress.stage, stage);
    assert.ok(Math.abs(progress.value - before / total) < 1e-12);
    progress.set(stage.id, 0.5);
    assert.ok(Math.abs(progress.value - (before + stage.weight / 2) / total) < 1e-12);
    before += stage.weight;
  }
  progress.set('shaders', 1);
  assert.equal(progress.value, 1);
  assert.equal(MODULE_SHARE, BOOT_STAGES[0].weight / total);
  assert.equal(BOOT_STAGES[0].id, 'modules');
});

test('the bar never moves backward and tolerates bad fractions', () => {
  const progress = new BootProgress();
  progress.set('parts', 0.6);
  const at = progress.value;
  progress.set('parts', 0.2);
  progress.set('physics', 1);
  assert.equal(progress.value, at);
  assert.equal(progress.stage.id, 'parts');
  for (const bad of [Number.NaN, -3, Number.POSITIVE_INFINITY]) progress.set('workshop', bad);
  assert.equal(progress.stage.id, 'workshop');
  progress.set('workshop', 7);
  progress.set('center', 0);
  assert.ok(progress.value > at && progress.value < 1);
});

test('every stage has a name to show', () => {
  for (const stage of BOOT_STAGES) assert.ok(stage.label.length > 3 && stage.weight > 0);
  assert.equal(new Set(BOOT_STAGES.map(s => s.id)).size, BOOT_STAGES.length);
});

test('the built page lists its modules for the loading screen and tells it their number', () => {
  const html =
    '<body><div id="boot" role="status" data-modules="290" data-share="0.25"></div><script id="bootModules" type="application/json">[]</script><script>go()</script></body>';
  const out = preloadModules(html, ['app.js', 'vendor/three/three.module.js']);
  assert.ok(
    out.includes(
      '<script id="bootModules" type="application/json">["app.js","vendor/three/three.module.js"]</script><script>go()'
    )
  );
  assert.match(out, /data-modules="2"/);
  // Nothing is preloaded from the markup itself: the links are made after the first paint.
  assert.equal(out.includes('rel="modulepreload"'), false);
});

// The inline loading-screen script of index.html, run against a minimal page: when the module graph of
// app.js cannot be fetched (a 500 or a dropped connection on any page module), the script element gets an
// `error` event and no module code ever runs, so only this script can say that start-up failed.
async function runBootScript({language = null} = {}) {
  const {readFile} = await import('node:fs/promises');
  const html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8'),
    code = /<script>(\(function\(\)\{var b=document\.getElementById\("boot"\)[\s\S]*?)<\/script>/.exec(
      html
    )?.[1];
  assert.ok(code, 'the inline loading-screen script is in index.html');
  const element = (id, extra = {}) => {
    const attributes = {};
    return {
      id,
      hidden: id === 'bootError',
      textContent: '',
      children: [],
      style: {},
      classList: {
        set: new Set(),
        add(c) {
          this.set.add(c);
        },
        contains(c) {
          return this.set.has(c);
        }
      },
      getAttribute: name => attributes[name] ?? null,
      setAttribute(name, value) {
        attributes[name] = String(value);
      },
      replaceChildren(...nodes) {
        this.children = nodes;
        this.textContent = nodes.map(n => (typeof n === 'string' ? n : n.textContent)).join('');
      },
      ...extra
    };
  };
  const elements = Object.fromEntries(
    ['boot', 'bootFill', 'bootStatus', 'bootError'].map(id => [id, element(id)])
  );
  const listeners = [];
  const timers = [];
  const page = {
    document: {
      getElementById: id => elements[id] ?? null,
      createElement: tag => element(tag),
      head: {appendChild() {}}
    },
    localStorage: {getItem: key => (key === 'nemonaut-lang' ? language : null)},
    navigator: {language: 'ja'},
    performance: {setResourceTimingBufferSize() {}, getEntriesByType: () => []},
    setTimeout: f => timers.push(f),
    requestAnimationFrame() {},
    addEventListener: (type, f, capture) => listeners.push({type, f, capture})
  };
  new Function(...Object.keys(page), code)(...Object.values(page));
  const fire = target => {
    for (const l of listeners) if (l.type === 'error') l.f({target});
  };
  return {elements, listeners, fire};
}
test('a page module that cannot be loaded ends the loading screen with a message', async () => {
  const {elements, listeners, fire} = await runBootScript();
  assert.ok(
    listeners.some(l => l.type === 'error' && l.capture === true),
    'script errors do not bubble: the listener captures'
  );
  // Errors of other elements (an image, a preload link) and of other scripts are not start-up failures.
  fire({tagName: 'IMG', getAttribute: () => 'x.png'});
  fire({tagName: 'LINK', getAttribute: () => 'app.js'});
  fire({tagName: 'SCRIPT', getAttribute: () => 'other.js'});
  fire({message: 'uncaught error'});
  assert.equal(elements.bootError.hidden, true);
  fire({tagName: 'SCRIPT', getAttribute: () => 'app.js'});
  assert.equal(elements.bootError.hidden, false);
  assert.ok(elements.boot.classList.contains('failed'), 'the bar and the status give way to the message');
  assert.equal(elements.boot.getAttribute('data-live'), '1', 'the module counter stops');
  assert.match(elements.bootError.textContent, /プログラムを読み込めませんでした/);
  const english = await runBootScript({language: 'en'});
  english.fire({tagName: 'SCRIPT', getAttribute: () => 'app.js'});
  assert.match(english.elements.bootError.textContent, /^Could not load the program/);
});
