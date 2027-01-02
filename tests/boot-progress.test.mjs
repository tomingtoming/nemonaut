import test from 'node:test';
import assert from 'node:assert/strict';
import {BootProgress, BOOT_STAGES, MODULE_SHARE} from '../dist/boot-progress.js';
import {readFileSync} from 'node:fs';
import {startPage} from '../tools/build.mjs';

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

test('the built page knows what it starts from and where its modules are', () => {
  const html =
      '<script type="importmap">{"imports":{}}</script><script id="bootFiles" type="application/json">[]</script><script>go()</script>',
    files = [
      ['style-1.css', 7, 'mainStyle'],
      ['nemonaut-2.js', 9]
    ],
    out = startPage(html, files, 'nemonaut-2.js'),
    {imports} = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(out)[1]);
  assert.ok(
    out.endsWith(
      `<script id="bootFiles" type="application/json">${JSON.stringify(files)}</script><script>go()</script>`
    )
  );
  // The longest name that fits counts: every module by way of m/, the program itself as it is.
  const resolve = address =>
    Object.entries(imports)
      .filter(([from]) => (from.endsWith('/') ? address.startsWith(from) : address === from))
      .sort((a, b) => b[0].length - a[0].length)
      .map(([from, to]) => to + address.slice(from.length))[0];
  assert.equal(resolve('./app-state.js'), './m/app-state.js');
  assert.equal(resolve('./m/app-state.js'), './m/app-state.js');
  assert.equal(resolve('./nemonaut-2.js'), './nemonaut-2.js');
  assert.equal(resolve('three'), './m/vendor/three/three.module.js');
  assert.equal(resolve('three/addons/loaders/GLTFLoader.js'), './m/vendor/addons/loaders/GLTFLoader.js');
});

// The inline script of index.html, run against a minimal page with a clock and a line of its own. It fetches the program
// and the style sheets, and where they do not come only it can say so: no code of the game runs then.
const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8'),
  files = JSON.parse(/<script id="bootFiles" type="application\/json">(.*?)<\/script>/.exec(html)[1]),
  [mainStyle, flowStyle, program] = files.map(([name]) => './' + name);
const settle = () => new Promise(resolve => setImmediate(resolve));
/** `answer(url, n)`: what the n-th request for a file gets — 'whole', a part of it (0..1) and then silence, `null` for silence, a status, or an error. */
function bootPage({language = null, answer = () => 'whole', readyState = 'loading'} = {}) {
  const code = /<script>(\(function\(\)\{var b=document\.getElementById\("boot"\)[\s\S]*?)<\/script>/.exec(
    html
  )?.[1];
  assert.ok(code, 'the inline loading-screen script is in index.html');
  const element = (id, extra = {}) => {
    const attributes = {...extra.attributes};
    return {
      id,
      hidden: id === 'bootError',
      textContent: extra.textContent ?? '',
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
      }
    };
  };
  const elements = Object.fromEntries(
    ['bootFill', 'bootError', 'mainStyle', 'flowStyle'].map(id => [id, element(id)])
  );
  elements.boot = element('boot', {attributes: {'data-share': '0.25'}});
  elements.bootStatus = element('bootStatus', {attributes: {'data-en': 'Loading'}});
  elements.bootFiles = element('bootFiles', {textContent: JSON.stringify(files)});
  const scripts = [],
    asked = [],
    ready = [];
  let clock = 0,
    timers = [];
  const document = {
    readyState,
    getElementById: id => elements[id] ?? null,
    createElement: tag => element(tag),
    body: {appendChild: script => void scripts.push(script)}
  };
  const page = {
    document,
    localStorage: {getItem: key => (key === 'nemonaut-lang' ? language : null)},
    navigator: {language: 'ja'},
    performance: {setResourceTimingBufferSize() {}},
    setTimeout(run, ms) {
      const timer = {at: clock + ms, run};
      timers.push(timer);
      return timer;
    },
    clearTimeout: timer => void (timers = timers.filter(t => t !== timer)),
    addEventListener: (type, run) => void (type === 'DOMContentLoaded' && ready.push(run)),
    fetch(url, {signal, cache}) {
      const what = answer(url, asked.filter(a => a.url === url).length),
        size = files.find(([name]) => './' + name === url)[1];
      asked.push({url, at: clock, cache, signal});
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        if (what === null) return;
        if (what instanceof Error) return reject(what);
        if (typeof what === 'number' && what > 1) return resolve(new Response('no', {status: what}));
        const give = new TextEncoder().encode(
          'é'.repeat(Math.round((size * (what === 'whole' ? 1 : what)) / 2))
        );
        resolve(
          new Response(
            new ReadableStream({
              start(body) {
                // (In two pieces that part a letter.)
                body.enqueue(give.slice(0, 5));
                body.enqueue(give.slice(5));
                if (what === 'whole') body.close();
              }
            })
          )
        );
      });
    }
  };
  new Function(...Object.keys(page), code)(...Object.values(page));
  return {
    elements,
    scripts,
    asked,
    fill: () => Number(/scaleX\((.*)\)/.exec(elements.bootFill.style.transform ?? 'scaleX(0)')[1]),
    read() {
      document.readyState = 'interactive';
      for (const run of ready) run();
    },
    async run(ms) {
      const end = clock + ms;
      for (;;) {
        for (let i = 0; i < 12; i++) await settle();
        timers.sort((a, b) => a.at - b.at);
        if (!timers.length || timers[0].at > end) break;
        const timer = timers.shift();
        clock = timer.at;
        timer.run();
      }
      clock = end;
    }
  };
}
test('the program starts once all files are there and the page is read, with its looks in place', async () => {
  const page = bootPage();
  await page.run(0);
  assert.deepEqual(
    page.asked.map(a => a.url),
    [mainStyle, flowStyle, program]
  );
  assert.ok(page.asked.every(a => a.cache === undefined));
  assert.ok(Math.abs(page.fill() - MODULE_SHARE) < 1e-4, 'the bar has come to the end of its first stage');
  assert.equal(page.scripts.length, 0);
  page.read();
  assert.deepEqual(
    page.scripts.map(s => [s.type, s.src]),
    [['module', program]]
  );
  assert.match(page.elements.mainStyle.textContent, /^é+$/);
  assert.match(page.elements.flowStyle.textContent, /^é+$/);
  await page.run(100000);
  assert.equal(page.asked.length, 3);
  assert.equal(page.scripts.length, 1);
  assert.equal(page.elements.bootError.hidden, true);
  // The same where the page was read first.
  const late = bootPage({readyState: 'interactive'});
  await late.run(0);
  assert.equal(late.scripts.length, 1);
});
test('a file that stays away or breaks off is asked for again, and the bar does not go back', async () => {
  for (const first of [null, 0.5]) {
    const page = bootPage({
      readyState: 'interactive',
      answer: (url, n) => (url === program && n === 0 ? first : 'whole')
    });
    await page.run(2900);
    assert.equal(page.asked.length, 3);
    assert.equal(page.scripts.length, 0);
    const before = page.fill();
    assert.ok(first === null ? before < 0.02 : before > 0.12 && before < 0.14, String(before));
    await page.run(200);
    assert.equal(page.asked.length, 4);
    assert.equal(page.asked[3].url, program);
    assert.equal(page.asked[3].cache, 'reload');
    assert.equal(page.asked[2].signal.aborted, true);
    assert.equal(page.scripts.length, 1);
    assert.ok(Math.abs(page.fill() - MODULE_SHARE) < 1e-4);
  }
});
test('a program that cannot be loaded ends the loading screen with a message', async () => {
  for (const answer of [() => 500, () => new TypeError('Failed to fetch')]) {
    const page = bootPage({
      readyState: 'interactive',
      answer: (url, n) => (url === program ? answer(url, n) : 'whole')
    });
    await page.run(600);
    assert.equal(page.elements.bootError.hidden, true, 'the first failure is not the end');
    await page.run(5000);
    assert.equal(page.asked.filter(a => a.url === program).length, 4);
    assert.equal(page.elements.bootError.hidden, false);
    assert.ok(
      page.elements.boot.classList.contains('failed'),
      'the bar and the status give way to the message'
    );
    assert.equal(page.elements.boot.getAttribute('data-live'), '1');
    assert.match(page.elements.bootError.textContent, /プログラムを読み込めませんでした/);
    assert.equal(page.scripts.length, 0);
  }
  // And one that came but does not start.
  const english = bootPage({language: 'en', readyState: 'interactive'});
  await english.run(0);
  assert.equal(english.elements.bootStatus.textContent, 'Loading');
  assert.equal(english.elements.bootError.hidden, true);
  english.scripts[0].onerror();
  assert.match(english.elements.bootError.textContent, /^Could not load the program/);
});
test('once the game runs the bar is its own', async () => {
  const page = bootPage({answer: () => 0.5});
  page.elements.boot.setAttribute('data-live', '1');
  await page.run(100);
  assert.equal(page.fill(), 0);
});
