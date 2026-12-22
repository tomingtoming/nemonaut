import test from 'node:test';
import assert from 'node:assert/strict';
import {PerspectiveCamera, Vector3, Quaternion} from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {
  setOrbitUp,
  frameTrackedVessel,
  constrainSurfaceCamera,
  flightFrameOffset,
  flightViewDistance,
  flightViewOffset
} from '../dist/camera-up.js';

test('OrbitControls uses the local vertical through body rotation and workshop return', () => {
  const camera = new PerspectiveCamera(),
    controls = new OrbitControls(camera, null);
  controls.target.set(120, 340, -210);
  const localOffset = new Vector3(12, 8, 16),
    worldUp = new Vector3(0, 1, 0);
  for (const angle of [0, Math.PI / 2, Math.PI, Math.PI * 1.5, 0]) {
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), angle);
    const up = worldUp.clone().applyQuaternion(rotation);
    const offset = localOffset.clone().applyQuaternion(rotation);
    camera.position.copy(controls.target).add(offset);
    setOrbitUp(controls, up);
    controls.update();
    camera.updateMatrixWorld();
    assert.ok(camera.position.distanceTo(controls.target.clone().add(offset)) < 1e-8);
    assert.ok(Math.abs(controls.getPolarAngle() - Math.acos(localOffset.y / localOffset.length())) < 1e-10);
    const screenUp = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const forward = controls.target.clone().sub(camera.position).normalize();
    const expectedUp = up.clone().addScaledVector(forward, -up.dot(forward)).normalize();
    assert.ok(screenUp.dot(expectedUp) > 1 - 1e-10, 'local horizon has no camera roll');
  }
});

test('tracking begins above the local surface at every latitude and longitude', () => {
  const camera = new PerspectiveCamera(40, 1, 0.05, 5e7),
    controls = new OrbitControls(camera, null);
  const center = new Vector3(0, -600000, 0),
    radius = 600000;
  for (const up of [
    new Vector3(0, 1, 0),
    new Vector3(0, -1, 0),
    new Vector3(1, 0, 0),
    new Vector3(0, 0, -1),
    new Vector3(1, -2, 3).normalize()
  ]) {
    const focus = center.clone().addScaledVector(up, radius + 2);
    frameTrackedVessel(controls, focus, up);
    assert.ok(camera.position.distanceTo(center) > radius + 11.99);
    assert.ok(Math.abs(camera.position.clone().sub(focus).dot(up) - 10) < 1e-7);
    assert.ok(controls.target.distanceTo(focus) < 1e-9);
  }
});

test('surface constraint keeps camera outside mother planet and moving moon without moving focus', () => {
  for (const [center, radius] of [
    [new Vector3(0, -600000, 0), 600000],
    [new Vector3(7100000, -3000000, 9000000), 200000]
  ]) {
    const camera = new PerspectiveCamera(40, 1, 0.05, 5e7),
      controls = new OrbitControls(camera, null);
    const up = new Vector3(1, -2, 3).normalize();
    controls.target.copy(center).addScaledVector(up, radius + 1);
    const focus = controls.target.clone();
    camera.position.copy(center).addScaledVector(up, radius - 15);
    assert.equal(constrainSurfaceCamera(controls, center, radius), true);
    assert.ok(Math.abs(camera.position.distanceTo(center) - (radius + 0.5)) < 1e-7);
    assert.deepEqual(controls.target, focus);
    const direction = new Vector3();
    camera.getWorldDirection(direction);
    assert.ok(direction.dot(focus.clone().sub(camera.position).normalize()) > 1 - 1e-9);
    camera.position.copy(center).addScaledVector(up, radius + 80000);
    const before = camera.position.clone();
    assert.equal(constrainSurfaceCamera(controls, center, radius), false);
    assert.deepEqual(camera.position, before);
  }
});

test('marine framing follows shallow dives while land framing retains the overhead view', () => {
  const center = new Vector3(0, -600000, 0),
    radius = 600000;
  for (const up of [new Vector3(0, 1, 0), new Vector3(0, -1, 0), new Vector3(1, 2, 3).normalize()])
    for (const distance of [20, 60, 100]) {
      const sea = flightFrameOffset(distance, up, true),
        land = flightFrameOffset(distance, up, false);
      assert.ok(Math.abs(sea.length() - distance) < 1e-8);
      assert.ok(sea.dot(up) > 0 && sea.dot(up) < 4);
      const focus = center.clone().addScaledVector(up, radius - 8.9);
      assert.ok(
        focus.clone().add(sea).distanceTo(center) < radius - 5,
        'camera enters water with the shallow-diving vessel'
      );
      assert.ok(land.dot(up) > distance * 0.3, 'ordinary flight retains its overhead view');
    }
});

test('a flight starts in a low three-quarter view on the lit side, sized to the craft and the screen', () => {
  for (const up of [new Vector3(0, 1, 0), new Vector3(0, -1, 0), new Vector3(1, 2, 3).normalize()]) {
    const frame = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up),
      east = new Vector3(1, 0, 0).applyQuaternion(frame),
      south = new Vector3(0, 0, 1).applyQuaternion(frame);
    for (const light of [east, east.clone().negate()]) {
      const small = flightViewOffset(12, up, light, 5),
        tall = flightViewOffset(120, up, light, 48);
      assert.ok(Math.abs(small.length() - 12) < 1e-9 && Math.abs(tall.length() - 120) < 1e-9);
      // Above a small craft's middle (over the 1.8 m blast walls), below a tall rocket's.
      assert.ok(small.dot(up) > 1.5 && small.dot(up) < 12 * 0.3);
      assert.ok(tall.dot(up) < 0 && tall.dot(up) > -24, 'the eye stays above the ground under a 48 m rocket');
      // South of the craft (the open side of the pad), on the side the light comes from.
      assert.ok(small.dot(south) > 0.85 * 12 && small.dot(east) * east.dot(light) > 0);
      // On the launch pad a small craft is seen from due north (the towers are then behind the eye),
      // still above the blast walls; a tall rocket keeps the view from the south.
      const pad = flightViewOffset(12, up, light, 5, true);
      assert.ok(pad.dot(south) < -0.95 * 12 && Math.abs(pad.dot(east)) < 1e-9 && pad.dot(up) > 1.5);
      assert.ok(flightViewOffset(120, up, light, 48, true).distanceTo(tall) < 1e-9);
      // Never beside the blast walls (|x| > 11 m while |z| < 12 m).
      for (let d = 5; d < 300; d += 1) {
        const o = flightViewOffset(d, up, light, d / 3, d % 2 === 0);
        assert.ok(
          Math.abs(o.dot(east)) < 11 || Math.abs(o.dot(south)) > 12.5,
          `clear of the walls at ${d} m`
        );
      }
    }
  }
  // 16:9 and an upright phone: a 5 m rocket and a 9 m wide aircraft each fill 30 to 60 % of the frame.
  for (const [aspect, height, width] of [
    [16 / 9, 5, 2],
    [16 / 9, 48, 6],
    [16 / 9, 2.5, 11],
    [0.45, 5, 2],
    [0.45, 48, 6],
    [0.45, 2.5, 11]
  ]) {
    const d = flightViewDistance(height, width, 40, aspect),
      v = Math.tan((20 * Math.PI) / 180),
      tall = height / (2 * d * v),
      wide = width / (2 * d * v * aspect);
    assert.ok(Math.max(tall, wide) > 0.3 && tall <= 0.501 && wide <= 0.701, `${aspect} ${height} ${width}`);
  }
  assert.equal(flightViewDistance(0.5, 0.5, 40, 1), 5);
});
