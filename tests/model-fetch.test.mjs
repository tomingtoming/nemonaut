// A model that did not come over a weak line is asked for again (model-fetch.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {WAITS, tryAgain, worthAgain} from '../dist/model-fetch.js';

const broken = () => new TypeError('Failed to fetch'),
  answered = status => Object.assign(Error('responded'), {response: new Response(null, {status})});
/** Fails with these in turn, then gives 'model'. */
const line = errors => {
  let tries = 0;
  return {
    get: async () => {
      const error = errors[tries++];
      if (error) throw error;
      return 'model';
    },
    tries: () => tries
  };
};
test('after a broken line it comes at the second or a later try, with longer and longer waits', async () => {
  const waited = [],
    wait = async ms => void waited.push(ms),
    l = line([broken(), answered(503), broken()]);
  assert.equal(await tryAgain(l.get, wait), 'model');
  assert.equal(l.tries(), 4);
  assert.equal(waited.length, 3);
  for (const [i, ms] of waited.entries()) assert.ok(ms >= 0.7 * WAITS[i] && ms <= 1.3 * WAITS[i]);
});
test('it gives up in the end, and at once where another try cannot help', async () => {
  const never = line(Array.from({length: 20}, broken)),
    gone = line([answered(404)]),
    bad = line([new SyntaxError('no glTF')]),
    wait = async () => {};
  await assert.rejects(tryAgain(never.get, wait), TypeError);
  assert.equal(never.tries(), WAITS.length + 1);
  await assert.rejects(tryAgain(gone.get, wait));
  assert.equal(gone.tries(), 1);
  await assert.rejects(tryAgain(bad.get, wait), SyntaxError);
  assert.equal(bad.tries(), 1);
  assert.equal(worthAgain(answered(429)), true);
});
test('every model is fetched that way', () => {
  const dir = new URL('../src/', import.meta.url);
  for (const file of readdirSync(dir))
    if (file.endsWith('.ts') && file !== 'model-fetch.ts')
      assert.ok(!/new GLTFLoader/.test(readFileSync(new URL(file, dir), 'utf8')), file);
});
