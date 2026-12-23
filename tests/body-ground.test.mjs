import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {bodyGround} from '../dist/body-ground.js';
const R = 200000,
  centre = new T.Vector3(1.2e7, -3e5, 4e5),
  camera = (up, height, look) => {
    const c = new T.PerspectiveCamera(40, 0.52, 0.05, 5e7);
    c.position.copy(centre).addScaledVector(up, R + height);
    c.up.set(0.1, 0.2, 0.97);
    c.lookAt(c.position.clone().add(look));
    return c;
  },
  patches = mesh =>
    Array.from({length: mesh.geometry.instanceCount}, (_, i) =>
      ['cornerA', 'cornerB', 'cornerC'].map(name =>
        new T.Vector3().fromBufferAttribute(mesh.geometry.getAttribute(name), i)
      )
    ),
  /** Whether the ray from the middle of the body along `d` leaves through a triangle. */
  covers = ([a, b, c], d) =>
    [
      [a, b],
      [b, c],
      [c, a]
    ].every(([p, q]) => new T.Vector3().crossVectors(p, q).dot(d) >= -1e-9);
test('The standing ground holds every place in view at any height', () => {
  const ground = bodyGround(R, new T.MeshBasicMaterial()),
    up = new T.Vector3(0.3, 0.8, -0.52).normalize(),
    ahead = new T.Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize();
  for (const height of [10, 900, 5000, 20000, 120000, 1e6])
    for (const pitch of [0.05, 0.8, 1.5]) {
      const eye = camera(
          up,
          height,
          ahead.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(up, -Math.sin(pitch))
        ),
        ray = new T.Raycaster();
      eye.updateMatrixWorld();
      ground.view(eye, centre);
      const drawn = patches(ground.mesh);
      for (const x of [-0.98, 0, 0.98])
        for (const y of [-0.98, -0.3, 0.4, 0.98]) {
          ray.setFromCamera(new T.Vector2(x, y), eye);
          const hit = ray.ray.intersectSphere(new T.Sphere(centre, R), new T.Vector3());
          if (!hit) continue;
          hit.sub(centre).normalize();
          assert.ok(
            drawn.some(p => covers(p, hit)),
            `${height} m, ${pitch}, ${x}/${y}`
          );
        }
      assert.ok(drawn.length < 5120 / 2);
    }
});
test('It changes its mesh only when it is folded into the coarser one', () => {
  const ground = bodyGround(R, new T.MeshBasicMaterial()),
    up = new T.Vector3(0, 1, 0),
    at = height => {
      const fold = ground.view(camera(up, height, up.clone().negate()), centre);
      return {fold, geometry: ground.mesh.geometry};
    };
  let last = at(10),
    changes = 0;
  for (let height = 10; height < 3e6; height *= 1.0005) {
    const now = at(height);
    assert.ok(now.fold >= 0 && now.fold <= 1);
    if (now.geometry !== last.geometry) {
      changes++;
      assert.ok(last.fold > 0.99 && now.fold === 0, `${height} m: ${last.fold}`);
    } else assert.ok(Math.abs(now.fold - last.fold) < 0.01);
    last = now;
  }
  assert.equal(changes, 4);
});
test('A folded vertex lies on an edge of the coarser mesh', () => {
  const ground = bodyGround(R, new T.MeshBasicMaterial()),
    up = new T.Vector3(0, 1, 0);
  ground.view(camera(up, 10, up.clone().negate()), centre);
  const {position, fold} = ground.mesh.geometry.attributes,
    n = 32,
    even = v => v.toArray().every(x => Math.abs((x * n) / 2 - Math.round((x * n) / 2)) < 1e-4);
  for (let i = 0; i < position.count; i++) {
    const p = new T.Vector3().fromBufferAttribute(position, i),
      f = new T.Vector3().fromBufferAttribute(fold, i);
    assert.ok(even(p.clone().add(f)) && even(p.clone().sub(f)));
    assert.ok(Math.abs(f.x + f.y + f.z) < 1e-6);
    assert.ok(Math.min(...p.clone().add(f).toArray(), ...p.clone().sub(f).toArray()) > -1e-6);
  }
});
test('Beside a cap the patches go in pieces with the same vertices, and none that the cap covers', () => {
  const ground = bodyGround(R, new T.MeshBasicMaterial()),
    up = new T.Vector3(0.3, 0.8, -0.52).normalize(),
    down = camera(up, 1500, up.clone().negate()),
    ahead = camera(up, 1500, new T.Vector3(1, -0.4, 0).addScaledVector(up, -0.3)),
    corners = mesh => patches(mesh).flat();
  ground.view(ahead, centre);
  const whole = patches(ground.mesh),
    edges = ground.mesh.geometry.attributes.position.count;
  ground.view(ahead, centre, {up, reach: 10000});
  const pieces = patches(ground.mesh);
  assert.ok(ground.mesh.geometry.attributes.position.count < edges);
  assert.ok(pieces.length < 16 * whole.length);
  for (const piece of pieces) {
    assert.ok(piece.some(v => v.angleTo(up) * R >= 9999));
    const middle = piece[0].clone().add(piece[1]).add(piece[2]).normalize();
    assert.ok(whole.some(p => covers(p, middle)));
  }
  assert.ok(corners(ground.mesh).length);
  ground.view(down, centre, {up, reach: 26000});
  assert.equal(ground.mesh.visible, false);
});
