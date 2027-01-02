// A file whose answer stays away is asked for again beside the first request, and only then (steady-fetch.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {BESIDE, MOST, QUIET, SILENCE, steadyBytes, steadyJson} from '../dist/steady-fetch.js';
import {worthAgain} from '../dist/model-fetch.js';

const settle = () => new Promise(resolve => setImmediate(resolve));
let clock = 0;
/**
 * A line on a clock of its own. `answer(url, n)` tells what the n-th request for a file gets: a list of [ms, text]
 * pieces counted from the request, a status, `null` for an answer that never comes, or an error.
 */
function line(answer) {
  const asked = [],
    due = [],
    later = (run, ms) => void due.push([clock + ms, run]);
  return {
    asked,
    now: () => clock,
    later,
    fetch(url, init) {
      const n = asked.filter(a => a.url === url).length,
        what = answer(url, n),
        entry = {url, at: clock, cache: init.cache, signal: init.signal};
      asked.push(entry);
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        if (what === null) return;
        if (what instanceof Error) return later(() => reject(what), 100);
        if (typeof what === 'number') return later(() => resolve(new Response('no', {status: what})), 100);
        let give;
        const body = new ReadableStream({start: controller => void (give = controller)});
        for (const [i, [ms, text]] of what.entries())
          later(() => {
            if (i === 0) resolve(new Response(body));
            if (init.signal.aborted) return;
            give.enqueue(new TextEncoder().encode(text));
            if (i === what.length - 1) give.close();
          }, ms);
      });
    },
    /** Lets the clock run on for `ms`. */
    async run(ms) {
      const end = clock + ms;
      for (;;) {
        await settle();
        due.sort((a, b) => a[0] - b[0]);
        if (!due.length || due[0][0] > end) break;
        const [at, run] = due.shift();
        clock = at;
        run();
      }
      clock = end;
    }
  };
}
const text = bytes => new TextDecoder().decode(bytes);

test('what comes at once is asked for once, whole and in order', async () => {
  const l = line(() => [
      [40, 'one '],
      [90, 'two '],
      [95, 'three']
    ]),
    bytes = steadyBytes('a', l);
  await l.run(20000);
  assert.equal(text(await bytes), 'one two three');
  assert.deepEqual(
    l.asked.map(a => a.cache),
    [undefined]
  );
});
test('the one answer that stays away is asked for again past the cache, and the late one is given up', async () => {
  const l = line((url, n) => (url === 'lost' && n === 0 ? null : [[30, url]])),
    all = ['b', 'lost', 'c'].map(url => steadyBytes(url, l)),
    start = clock;
  await l.run(SILENCE + 600);
  assert.deepEqual((await Promise.all(all)).map(text), ['b', 'lost', 'c']);
  assert.deepEqual(
    l.asked.map(a => a.url),
    ['b', 'lost', 'c', 'lost']
  );
  assert.ok(l.asked[3].at - start >= SILENCE && l.asked[3].at - start <= SILENCE + 500);
  assert.equal(l.asked[3].cache, 'reload');
  assert.equal(l.asked[1].signal.aborted, true);
  assert.equal(l.asked[3].signal.aborted, false);
});
test('an answer that breaks off in the middle is brought whole by the second request', async () => {
  const l = line((url, n) =>
      n === 0
        ? [
            [30, 'ha'],
            [1e9, 'lf']
          ]
        : [[30, 'whole']]
    ),
    bytes = steadyBytes('half', l);
  await l.run(SILENCE + 1100);
  assert.equal(text(await bytes), 'whole');
  assert.equal(l.asked.length, 2);
});
test('the first answer still counts when it comes before the second', async () => {
  const l = line((url, n) => (n === 0 ? [[SILENCE + 700, 'first']] : [[5000, 'second']])),
    bytes = steadyBytes('late', l);
  await l.run(SILENCE + 1000);
  assert.equal(text(await bytes), 'first');
  assert.equal(l.asked.length, 2);
  assert.equal(l.asked[1].signal.aborted, true);
});
test('over a slow line, where the files come one after the other, nothing is asked for twice', async () => {
  // Sixty files, one a second; the last waits a minute for its turn.
  const urls = Array.from({length: 60}, (_, i) => 'slow' + i),
    l = line(url => [[(urls.indexOf(url) + 1) * (QUIET - 100), url]]),
    all = Promise.all(urls.map(url => steadyBytes(url, l)));
  await l.run(70000);
  assert.equal((await all).length, 60);
  assert.equal(l.asked.length, 60);
});
test('a line that is dead altogether gets a few requests, further and further apart', async () => {
  const one = line(() => null),
    start = clock;
  void steadyBytes('dead', one);
  await one.run(600000);
  const waits = one.asked.map(a => a.at - start);
  assert.equal(waits.length, MOST);
  for (const [i, n] of [0, 1, 3, 7].entries())
    assert.ok(waits[i] >= n * SILENCE && waits[i] <= n * SILENCE + 1500, String(waits));
  // Many at once: a few in every five seconds, and every one of them has its turn.
  const urls = Array.from({length: 30}, (_, i) => 'dead' + i),
    l = line(() => null);
  for (const url of urls) void steadyBytes(url, l);
  await l.run(SILENCE + 600);
  assert.equal(l.asked.length, urls.length + BESIDE);
  await l.run(600000);
  assert.equal(l.asked.length, urls.length * MOST);
  const again = l.asked.slice(urls.length).map(a => a.at);
  for (const at of again) assert.ok(again.filter(t => t >= at && t < at + 2 * SILENCE).length <= BESIDE);
});
test('a request that fails is told as fetch tells it, with the response where there is one', async () => {
  for (const [what, check] of [
    [404, error => error.response.status === 404 && !worthAgain(error)],
    [503, error => error.response.status === 503 && worthAgain(error)],
    [new TypeError('Failed to fetch'), worthAgain]
  ]) {
    const l = line(() => what),
      bytes = assert.rejects(steadyBytes('bad', l), check);
    await l.run(1000);
    await bytes;
    // And it can be asked for again.
    assert.equal(l.asked.length, 1);
  }
});
test('two who want the same file at the same time share it', async () => {
  const l = line(() => [[30, 'shared']]),
    [a, b] = [steadyBytes('same', l), steadyBytes('same', l)];
  await l.run(100);
  assert.equal(await a, await b);
  assert.equal(l.asked.length, 1);
  const c = steadyBytes('same', l);
  await l.run(100);
  assert.equal(text(await c), 'shared');
  assert.equal(l.asked.length, 2);
});
test('a dictionary comes the same way', async () => {
  const fetched = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"はい":"Yes"}');
  try {
    assert.deepEqual(await steadyJson('http://site/en.json'), {はい: 'Yes'});
  } finally {
    globalThis.fetch = fetched;
  }
  assert.ok(MOST > 1);
});
