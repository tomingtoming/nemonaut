// Craft with shaped parts, put together by the rules of the workshop: a rocket with a tapering tank, and an
// aircraft of the Swift's size whose fuselage, wings and tail are all shapes.
import * as T from 'three';
import {part, preset, spec} from '../../dist/catalog.js';
import {completeShapes, uprightShape} from '../../dist/reshape.js';
import {surfaceHitPose} from '../../dist/placement-poses.js';
import {bodySkin} from '../../dist/shape-skin.js';
import {symmetricParts} from '../../dist/symmetry-placement.js';

const round = d => ({w: d, h: d, n: 2}),
  FIN = {
    kind: 'wing',
    span: 2,
    root: 2.2,
    tip: 1.2,
    sweep: 0.6,
    thick: [0.06, 0.06],
    camber: 0,
    hand: 1,
    tipStyle: 'cut',
    fillet: 0.1,
    cuts: []
  };
/** A pod on two tanks that widen from 1.25 m to 2 m, one skin with fins at its foot, and a stock engine. */
export function taperedRocket() {
  const pod = part('capsule'),
    below = (above, p) => {
      p.parent = above.id;
      p.p = [0, above.p[1] - (spec(above).size[1] + spec(p).size[1]) / 2, 0];
      p.attachment = {mode: 'node', parentNode: 1, ownNode: 0};
      return p;
    },
    upper = below(pod, {
      ...part('shapedBody'),
      shape: {kind: 'body', length: 5, front: round(1.25), rear: round(1.6), use: 'tank'}
    }),
    lower = below(upper, {
      ...part('shapedBody'),
      shape: {kind: 'body', length: 3, front: round(1.6), rear: round(2), use: 'tank', fill: 0.3}
    }),
    engine = below(lower, part('engineSeaMedium'));
  // Four swept fins at the foot of the lower tank: without them it tumbles, as a stock stack does.
  const skin = bodySkin(lower.shape),
    pose = surfaceHitPose(
      {type: 'shapedWing', shape: FIN},
      {...lower, position: new T.Vector3(...lower.p), rotation: new T.Quaternion()},
      skin.point(-0.35, Math.PI / 2).add(new T.Vector3(...lower.p)),
      skin.normal(-0.35, Math.PI / 2)
    ),
    parts = [pod, upper, lower, engine];
  parts.push(
    ...symmetricParts(
      parts,
      {type: 'shapedWing', shape: FIN},
      {...pose, parent: lower.id, attachment: {mode: 'surface'}},
      '4',
      'vab'
    )
  );
  return completeShapes(parts);
}
const UP = new T.Vector3(0, 1, 0);
/** The Swift with an oval fuselage tank and one tapered, cambered panel a side in place of its two. */
export function shapedJet() {
  const swift = preset('plane'),
    keep = swift.filter(p => ['cockpit', 'jet', 'nosegear', 'maingear'].includes(p.type)),
    stock = swift.find(p => p.type === 'tank'),
    hull = {
      ...stock,
      type: 'shapedBody',
      shape: {
        kind: 'body',
        length: 2,
        front: round(1.25),
        rear: round(1.25),
        use: 'tank'
      }
    };
  let parts = [keep[0], hull, ...keep.slice(1)];
  const wing = (shape, on, at, side, symmetry, incidence = 0) => {
    const parent = parts.find(p => p.type === on),
      rotation = new T.Quaternion().setFromEuler(new T.Euler(...parent.r)),
      up = side.y > 0.5 ? new T.Vector3(1, 0, 0) : UP,
      what = {type: 'shapedWing', shape},
      pose = surfaceHitPose(what, {...parent, position: new T.Vector3(...parent.p), rotation}, at, side, UP);
    if (incidence)
      pose.q.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -incidence));
    what.shape = uprightShape(shape, pose.q, up);
    parts.push(
      ...symmetricParts(
        parts,
        what,
        {...pose, parent: parent.id, attachment: {mode: 'surface'}},
        symmetry,
        'sph'
      )
    );
  };
  const panel = (o, ...cuts) => ({
    kind: 'wing',
    sweep: 0.1,
    thick: [0.12, 0.1],
    camber: 0,
    hand: 1,
    tipStyle: 'round',
    fillet: 0.1,
    cuts: cuts.map(([role, from, to, chord]) => ({key: role, role, from, to, chord})),
    ...o
  });
  wing(
    panel(
      {span: 4.4, root: 1.45, tip: 0.75, camber: 0.01},
      ['flap', 0.1, 0.55, 0.25],
      ['aileron', 0.6, 0.95, 0.25]
    ),
    'shapedBody',
    new T.Vector3(0.625, 1.3, 0.45),
    new T.Vector3(1, 0, 0),
    'mirror',
    0.045
  );
  const tail = {span: 1.9, root: 1.05, tip: 0.75, sweep: 0.15, thick: [0.1, 0.1]};
  wing(
    panel(tail, ['elevator', 0.05, 0.95, 0.38]),
    'jet',
    new T.Vector3(0.5, 1.3, -1.8),
    new T.Vector3(1, 0, 0),
    'mirror'
  );
  wing(
    panel(tail, ['rudder', 0.1, 0.9, 0.38]),
    'jet',
    new T.Vector3(0, 1.8, -1.8),
    new T.Vector3(0, 1, 0),
    '1'
  );
  return completeShapes(parts);
}
