// Programs made ahead: the wait for them ends whatever becomes of the materials meanwhile.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import * as T from 'three';
import {compileReady} from '../dist/compile-ready.js';
import {RenderPipeline} from '../dist/render-pipeline.js';

/** What the wait asks of a renderer: like three.js, it forgets a material's program when that is disposed of. */
function fake(materials, {parallel = true} = {}) {
  const known = new Map(
    materials.map(m => [
      m,
      {
        currentProgram: {
          linked: false,
          isReady() {
            return this.linked;
          }
        }
      }
    ])
  );
  for (const m of materials) m.addEventListener('dispose', () => known.delete(m));
  return {
    known,
    compile: () => new Set(materials),
    properties: {get: m => known.get(m) ?? {}},
    extensions: {has: () => parallel}
  };
}
const materials = () => [new T.MeshBasicMaterial(), new T.MeshBasicMaterial()],
  root = new T.Object3D(),
  camera = new T.PerspectiveCamera(),
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
  watched = promise => {
    const seen = {done: false};
    void promise.then(() => (seen.done = true));
    return seen;
  };
/** Runs `work` and gives what was thrown outside of any promise meanwhile. */
async function thrown(work) {
  const errors = [],
    note = error => errors.push(error);
  process.on('uncaughtException', note);
  await work();
  process.off('uncaughtException', note);
  return errors;
}
for (const parallel of [true, false])
  test(`a material disposed of during the wait is let go, the others are waited for (parallel ${parallel})`, async () => {
    const errors = await thrown(async () => {
      const [gone, stays] = materials(),
        renderer = fake([gone, stays], {parallel}),
        wait = watched(compileReady(renderer, root, camera));
      await pause(30);
      assert.ok(!wait.done);
      gone.dispose();
      await pause(40);
      assert.ok(!wait.done, 'the other is not linked yet');
      renderer.known.get(stays).currentProgram.linked = true;
      await pause(40);
      assert.ok(wait.done);
    });
    assert.deepEqual(errors, []);
  });
test('all disposed of, a lost context, a program that never links: the wait ends', async () => {
  const errors = await thrown(async () => {
    const all = materials(),
      wait = watched(compileReady(fake(all), root, camera));
    for (const m of all) m.dispose();
    await pause(40);
    assert.ok(wait.done);
    const lost = fake(materials());
    lost.properties.get = () => {
      throw Error('context lost');
    };
    await compileReady(lost, root, camera);
    const from = performance.now();
    await compileReady(fake(materials()), root, camera, undefined, 80);
    assert.ok(performance.now() - from < 1000);
  });
  assert.deepEqual(errors, []);
});
test('nobody waits for compileAsync of three.js itself', () => {
  const dir = new URL('../src/', import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith('.ts')))
    for (const [, on] of readFileSync(new URL(file, dir), 'utf8').matchAll(/(\w+)\.compileAsync\(/g))
      assert.equal(on, 'pipeline', file);
  assert.match(String(RenderPipeline.prototype.compileAsync), /compileReady/);
});
test('a browser that does not say when a program is linked is asked by a fence, once a program', async () => {
  class WebGLProgram {}
  class WebGL2RenderingContext {
    SYNC_GPU_COMMANDS_COMPLETE = 1;
    SYNC_STATUS = 2;
    SIGNALED = 3;
    fences = 0;
    passed = false;
    fenceSync() {
      this.fences++;
      return {};
    }
    flush() {}
    isContextLost() {
      return false;
    }
    getSyncParameter() {
      return this.passed ? this.SIGNALED : 0;
    }
    deleteSync() {}
  }
  Object.assign(globalThis, {WebGLProgram, WebGL2RenderingContext});
  try {
    const all = materials(),
      gl = new WebGL2RenderingContext(),
      used = [],
      shared = {program: new WebGLProgram()},
      renderer = {
        compile: () => new Set(all),
        properties: {get: () => ({currentProgram: shared})},
        extensions: {has: () => false},
        getContext: () => gl,
        state: {useProgram: p => used.push(p)}
      },
      first = watched(compileReady(renderer, root, camera)),
      second = watched(compileReady(renderer, root, camera));
    await pause(60);
    assert.ok(!first.done && !second.done, 'the driver is not through');
    assert.deepEqual(used, [shared.program], 'taken up once, so that the driver finishes it');
    gl.passed = true;
    await pause(40);
    assert.ok(first.done && second.done);
    await compileReady(renderer, root, camera);
    assert.equal(gl.fences, 1, 'known from then on');
  } finally {
    delete globalThis.WebGLProgram;
    delete globalThis.WebGL2RenderingContext;
  }
});
