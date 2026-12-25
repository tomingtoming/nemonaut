// Marks and fittings are laid out, not stamped: on every sample craft, in every design for its kind, no mark is cut,
// crosses an edge of colour, a joint, an opening or something that stands on the hull, and each can be read.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset, spec} from '../dist/catalog.js';
import {CraftBuilder, body, cap, oval, panel, round} from '../dist/craft-builder.js';

import {bodySkin, shellSkin, wingSkin} from '../dist/shape-skin.js';
import {FEED, RACEWAY, bodyFeatures, directionAt} from '../dist/skin-body.js';
import {FAMILY, PLATE, linearColor, liveryCode, readLivery, slotAt} from '../dist/livery-plan.js';
import {LIVERY_SCHEMES, liveryPlan, schemeLivery} from '../dist/livery-schemes.js';
import {craftKind, measureCraft} from '../dist/livery-frame.js';
import {CraftSurfaces, contrast, layoutMarks, onMark} from '../dist/livery-layout.js';
import {layoutDetails} from '../dist/livery-details.js';
import {STUFF_COLOUR, WING_GREY, byParts, stuffIn} from '../dist/skin-stuff.js';
import {examples} from '../dist/examples.js';
import {STRUCTURES} from '../dist/shape.js';
import {sideAt, strakeUnder} from '../dist/skin-structure.js';
import {DETAIL} from '../dist/skin-details.js';
import {EMBLEM_ASPECT, STENCILS, letteringAspect} from '../dist/livery-atlas.js';
import {craftDress, fitted} from '../dist/craft-livery.js';
import {freshLaunchParts} from '../dist/launch-fleet.js';

/** A workboat 37 m long with a house on deck. */
function boat() {
  const c = new CraftBuilder('sph'),
    section = oval(7.6, 4.2, 4),
    bow = c.root(
      body(9, oval(1.2, 3.6, 2), section, {shift: [0, 0.5], caps: {front: cap(1.2, 0.4)}}),
      [0, 4, 14]
    ),
    middle = c.join(bow, body(14, section)),
    stern = c.join(middle, body(14, section, oval(7, 3.6, 5)));
  c.place(middle, body(9, oval(5, 3, 6), oval(5.4, 3.2, 6), {use: 'cabin'}), [0, 7.4, 1], {lying: true});
  c.place(middle, 'probe', [0, 9.2, 1]);
  c.place(stern, 'propeller', [0, 2.6, -24], {lying: true});
  return c.done();
}
/** A submarine 28 m long: a tower on its back, planes and rudder at the tail. */
function diver() {
  const c = new CraftBuilder('sph'),
    bow = c.root(body(7, round(3.8), round(3.8), {use: 'cabin', caps: {front: cap(5, 0.9)}}), [0, 4, 10]),
    middle = c.join(bow, body(9, round(3.8))),
    tail = c.join(middle, body(12, round(3.8), round(0.8), {caps: {rear: cap(0.8, 0.7)}}));
  c.mount(
    middle,
    panel({span: 2.8, root: 6, tip: 5.4, lead: 6, thick: [0.16, 0.14], fillet: 0.4}),
    [0, 5.9, 3],
    [0, 1, 0]
  );
  c.mount(
    tail,
    panel({span: 2.6, root: 2.4, tip: 1.4, lead: 24, thick: [0.1, 0.1]}, {e: ['elevator', 0.05, 0.95, 0.4]}),
    c.flank(tail, -11.5, 0),
    [1, 0, 0],
    {copies: 'mirror'}
  );
  c.mount(tail, panel({span: 2.2, root: 2.4, tip: 1.4, lead: 24}), [0, 5.2, -11.5], [0, 1, 0]);
  c.place(bow, 'probe', [0, 4, 10]);
  c.place(tail, 'propeller', [0, 4, -15.5], {lying: true});
  return c.done();
}
/** A lander: a cabin on a square stage on four legs. */
function lander() {
  const c = new CraftBuilder('vab'),
    top = c.root('probe', [0, 7.6, 0]),
    cabin = c.join(top, body(2, oval(1.8, 1.8, 2.6), oval(2.6, 2.6, 2.6), {use: 'cabin'})),
    stage = c.join(cabin, body(1.7, oval(4, 4, 4), oval(4, 4, 4), {use: 'tank'}));
  c.join(stage, 'engineVacMedium');
  c.place(stage, 'landerLeg', [0, stage.p[1], 2], {copies: '4'});
  return c.done();
}
/** A rover: a flat body on six wheels. */
function rover() {
  const c = new CraftBuilder('sph'),
    tub = c.root(body(3.2, oval(1.9, 0.8, 6)), [0, 1.1, 0]);
  c.place(tub, 'probe', [0, 1.7, 0.6]);
  for (const z of [-1.2, 0, 1.2]) c.place(tub, 'roverWheel', [1.2, 0.5, z], {copies: 'mirror'});
  return c.done();
}
/** A craft by its key: the game's own, or one of those above for the kinds that have designs of their own. */
const BUILT = {boat, diver, lander, rover},
  craft = key => BUILT[key]?.() ?? preset(key),
  SAMPLES = {
    'crew-launcher': 'MERIDIAN',
    'first-rocket': 'SKYLARK',
    'sport-jet': 'KESTREL',
    'regional-twin': 'HERON',
    // Samples that may not be there yet.
    ...Object.fromEntries(
      Object.entries({
        'heavy-lifter': 'CONDOR',
        'moon-expedition': 'SELENE',
        'moon-lander': 'LUNA',
        'scout-rover': 'NOMAD'
      }).filter(([key]) => preset(key).length)
    ),
    boat: 'TERN',
    diver: 'NAUTILUS',
    lander: 'SELENE',
    rover: 'NOMAD'
  },
  KINDS = {boat: 'ship', diver: 'submarine', lander: 'lander', rover: 'rover'},
  SLOTS = {base: 0, second: 1, accent: 2};
const styleOf = parts => ({jet: 'aircraft', transport: 'aircraft'})[craftKind(parts)] ?? craftKind(parts);
/** Every craft in every design of its kind, with its marks laid out. */
function* liveries() {
  for (const [key, name] of Object.entries(SAMPLES)) {
    const parts = craft(key),
      kind = craftKind(parts),
      measured = measureCraft(parts);
    if (KINDS[key]) assert.equal(kind, KINDS[key], key);
    for (const scheme of LIVERY_SCHEMES.filter(
      s => s.kind === kind || (kind === 'jet' && s.kind === 'transport')
    ))
      for (const places of [
        [0.5, 0.5, 0.5],
        [0.1, 0.9, 0.2],
        [0.9, 0.1, 0.8]
      ]) {
        const livery = {...schemeLivery(scheme, name), places},
          hull = new CraftSurfaces(parts, livery, measured),
          marks = layoutMarks(hull);
        yield {key, parts, scheme, livery, measured, hull, marks, plain: places[0] === 0.5};
      }
  }
}
/** Points over the letters of a mark, in paint space, on each side it is painted on. */
function* samples(m, livery) {
  const aspect = m.what === 'emblem' ? EMBLEM_ASPECT : letteringAspect(livery[m.what]),
    reads = m.face === 'flank' || m.face === 'rocket',
    // Along the craft and across it.
    long = (reads ? aspect : 1) * m.size,
    tall = (reads ? 1 : aspect) * m.size,
    N = 8;
  for (const side of m.face === 'wing' ? [-1] : [1, -1])
    for (let i = 0; i <= N; i++)
      for (let j = 0; j <= N; j++) {
        const a = m.a + (i / N - 0.5) * long,
          v = m.v + (j / N - 0.5) * tall;
        if (!m.round) yield {a, v, side, q: null};
        else {
          const t = v / m.round,
            r = m.round,
            q =
              m.face === 'flank'
                ? new T.Vector3(a, side * r * Math.cos(t), m.level + r * Math.sin(t))
                : new T.Vector3(a, side * r * Math.sin(t), m.level + side * r * Math.cos(t));
          yield {a, v, side, q};
        }
      }
}

test('no mark is cut or crossed, and every one can be read', () => {
  let marksSeen = 0;
  for (const {key, parts, scheme, livery, measured, hull, marks, plain} of liveries()) {
    const {zones, marks: wanted} = liveryPlan(livery, measured.frame),
      colors = [livery.base, livery.second, livery.accent].map(linearColor),
      inks = [...colors, [0.72, 0.71, 0.68], [0.018, 0.019, 0.022]],
      where = `${key} ${scheme.id} ${livery.places}`;
    if (plain && !key.endsWith('rover')) {
      assert.ok(
        marks.some(m => m.what === 'name') || !wanted.some(m => m.what === 'name'),
        where + ': no name'
      );
      assert.ok(
        marks.length >= Math.min(3, wanted.length),
        `${where}: ${marks.length} of ${wanted.length} marks`
      );
    }
    for (const m of marks) {
      marksSeen++;
      // A plate brings its own ground.
      if (m.ink >= PLATE) continue;
      const at = `${where} ${m.what}`,
        slots = new Set();
      if (m.round) {
        for (const {q, side} of samples(m, livery)) {
          slots.add(side + slotAt(zones, FAMILY.body, q.x, q.y, q.z));
          const on = parts
            .filter(p => measured.trunk.has(p.id))
            .find(p => {
              const y = q.clone().applyMatrix4(hull.place(p).clone().invert()).y;
              return Math.abs(y) <= spec(p).size[1] / 2 - 0.02;
            });
          assert.ok(on, `${at} runs over a joint or off the hull at ${q.x.toFixed(2)}`);
          const shape = spec(on).shape,
            local = q.clone().applyMatrix4(hull.place(on).clone().invert());
          if (shape?.kind !== 'body') continue;
          // On the skin, wrapped: not a picture of the letters that falls off its round.
          const s = bodySkin(shape).at(local.y);
          assert.ok(
            Math.abs(Math.hypot(local.x - s.x, local.z - s.z) - (s.w + s.h) / 4) < 0.16 * s.h,
            at + ' leaves the skin'
          );
          for (const f of bodyFeatures(shape)) {
            const c = bodySkin(shape).point(f.y, f.girth / ((s.w + s.h) / 4));
            assert.ok(
              Math.abs(local.y - f.y) > f.halfH || local.distanceTo(c) > Math.hypot(f.halfW, f.halfH),
              `${at} crosses a ${f.kind}`
            );
          }
          for (const w of parts) {
            const wing = spec(w).shape;
            if (wing?.kind !== 'wing') continue;
            const p = q.clone().applyMatrix4(hull.place(w).clone().invert()),
              {s: out, x, z} = wingSkin(wing).locate(p);
            assert.ok(
              x < -0.02 ||
                x > 1.02 ||
                Math.abs(out * wing.span) > 0.4 ||
                Math.abs(z) > wing.thick[0] * wing.root + 0.6 * wing.fillet,
              `${at} runs into a wing's root`
            );
          }
        }
      } else if (m.on & FAMILY.body) {
        // Flat on the side of a ship, or of a rover's deck.
        for (const {a, v} of samples(m, livery)) slots.add('1' + slotAt(zones, FAMILY.body, a, 0.6, v));
      } else {
        const p = parts.find(q => q.id === (m.face === 'wing' ? measured.wing : measured.fin)),
          shape = spec(p).shape,
          skin = wingSkin(shape),
          hinge = shape.cuts.length ? 1 - Math.max(...shape.cuts.map(c => c.chord)) : 1,
          middle = new T.Vector3().applyMatrix4(hull.place(p)),
          sign = Math.sign(middle.y) || 1;
        for (const {a, v} of samples(m, livery)) {
          const q = m.face === 'wing' ? new T.Vector3(a, sign * v, middle.z) : new T.Vector3(a, middle.y, v),
            inverse = hull.place(p).clone().invert(),
            ray = new T.Vector3(...(m.face === 'wing' ? [0, 0, 1] : [0, 1, 0])).transformDirection(inverse),
            local = q.clone().applyMatrix4(inverse);
          local.addScaledVector(ray, -local.z / ray.z);
          const {s, x} = skin.locate(local);
          assert.ok(s > 0.02 && s < 0.97, `${at} leaves the panel at ${s.toFixed(2)} of its span`);
          assert.ok(
            x > 0.07 && x < hinge,
            `${at} runs over an edge or a hinge at ${x.toFixed(2)} of the chord`
          );
          slots.add('1' + slotAt(zones, m.face === 'wing' ? FAMILY.wing : FAMILY.fin, q.x, q.y, q.z));
        }
      }
      assert.equal(slots.size, m.round ? 2 : 1, at + ' stands on two colours');
      // (A wing in a design of materials is grey where the first colour would be.)
      const grey = !(m.on & FAMILY.body) && byParts(livery) && scheme.kind === 'transport',
        grounds = [...slots].map(k => {
          const slot = SLOTS[k.replace(/^-?1/, '')];
          return !slot && grey ? WING_GREY : colors[slot];
        });
      // The flag has its own white border.
      if (m.what !== 'emblem')
        for (const [i, ground] of grounds.entries())
          assert.ok(
            contrast(inks[m.face !== 'flank' && i ? Math.floor(m.ink / 5) : m.ink % 5], ground) >= 2,
            `${at}: contrast on side ${i}`
          );
    }
    for (const [i, m] of marks.entries())
      for (const n of marks.slice(i + 1)) {
        if (m.face === 'wing' || n.face === 'wing' || !m.round !== !n.round) continue;
        // On the flank and on the front: a quarter of a turn apart.
        if (!m.round && (m.face === 'flank') !== (n.face === 'flank')) continue;
        const half = k => {
          const w = (k.what === 'emblem' ? EMBLEM_ASPECT : letteringAspect(livery[k.what])) * k.size;
          return k.face === 'upright' ? [k.size / 2, w / 2] : [w / 2, k.size / 2];
        };
        assert.ok(
          Math.abs(m.a - n.a) > half(m)[0] + half(n)[0] || Math.abs(m.v - n.v) > half(m)[1] + half(n)[1],
          `${where}: ${m.what} on ${n.what}`
        );
      }
  }
  assert.ok(marksSeen > 100);
});

test('the places of the marks travel with the code of a craft that takes off', () => {
  for (const {livery, measured, marks} of liveries()) {
    const code = liveryCode(livery, false, {...measured.frame, marks}),
      back = readLivery(code);
    assert.ok(code.length <= 420, String(code.length));
    assert.equal(back.frame.marks.length, marks.length);
    for (const [i, m] of marks.entries()) {
      assert.equal(back.frame.marks[i].what, m.what);
      for (const k of ['a', 'v', 'size', 'round', 'level'])
        assert.ok(Math.abs(back.frame.marks[i][k] - m[k]) < 0.006, k);
    }
  }
});

test('fittings come where the work is: enough of them, clear of marks and edges of colour, with calm skin between', () => {
  const least = {
    'crew-launcher': 10,
    'first-rocket': 5,
    'sport-jet': 5,
    'regional-twin': 16,
    boat: 6,
    diver: 6
  };
  for (const {key, parts, scheme, livery, measured, hull, marks, plain} of liveries()) {
    if (!plain) continue;
    const details = layoutDetails(hull, marks, styleOf(parts)),
      {zones} = liveryPlan(livery, measured.frame),
      // (What stands out all round is another matter: see the test after this one.)
      all = [...details.values()].flat().filter(d => !d.built),
      where = `${key} ${scheme.id}`;
    // (A ring or a section counts as something to look at.)
    const built = [...details.values()].flat().length - all.length;
    assert.ok(
      all.length + built >= (least[key] ?? 0) && all.length <= (measured.frame.length > 50 ? 84 : 60),
      `${where}: ${all.length} fittings`
    );
    let covered = 0,
      skin_ = 0;
    for (const p of parts) {
      const {shape} = spec(p);
      if (shape?.kind !== 'body' || !measured.trunk.has(p.id)) continue;
      const skin = bodySkin(shape),
        m = hull.place(p);
      skin_ += (Math.PI / 2) * (skin.size[0] + skin.size[2]) * shape.length;
      for (const d of details.get(p.id) ?? []) {
        if (d.built) continue;
        covered += 4 * d.half[0] * d.half[1];
        assert.ok(Math.abs(d.y) < shape.length / 2, where);
        const s = skin.at(d.y),
          slots = new Set();
        for (const x of [-1, 0, 1])
          for (const y of [-1, 0, 1]) {
            const q = skin
              .point(d.y + y * d.half[1], d.theta + (x * d.half[0]) / ((s.w + s.h) / 4))
              .applyMatrix4(m);
            slots.add(slotAt(zones, FAMILY.body, q.x, q.y, q.z));
          }
        // (Draught marks count on down through the water's line.)
        if (STENCILS[d.zone - DETAIL.stencil]?.[0] === '#') continue;
        assert.equal(slots.size, 1, `${where}: a fitting (${d.zone}) lies across an edge of colour`);
      }
    }
    assert.ok(
      covered < 0.12 * skin_,
      `${where}: ${((100 * covered) / skin_).toFixed(0)} % of the hull is busy`
    );
  }
});
/** A tank with ducts and boxes on its skin wherever its hatch would like to be. */
function* cluttered() {
  for (let turn = 0; turn < 360; turn += 30) {
    const c = new CraftBuilder('vab'),
      nose = c.join(c.root('probe', [0, 14, 0]), body(1.6, round(0.8), round(2))),
      tank = c.join(nose, body(6, round(2), round(2), {use: 'tank'}));
    for (const [y, more] of [
      [-2.45, 0],
      [0.4, 95],
      [1.6, 200]
    ]) {
      const way = ((turn + more) * Math.PI) / 180,
        out = [Math.sin(way), 0, Math.cos(way)];
      c.mount(tank, 'battery', [out[0], tank.p[1] + y, out[2]], out, {copies: 1});
    }
    c.join(tank, 'engine');
    yield [`tank with boxes at ${turn}`, c.done()];
  }
}
/** Whether a point is in what a part takes up, bare of any margin. */
function insideOf(p, q, place) {
  const {size} = spec(p),
    v = q.clone().applyMatrix4(place.clone().invert());
  return Math.abs(v.x) < size[0] / 2 && Math.abs(v.y) < size[1] / 2 && Math.abs(v.z) < size[2] / 2;
}
test('no hatch, door, vent or plate lies under a duct, another part, a mark or its like, on any craft', () => {
  const crafts = [
    ...Object.entries(examples).map(([id, [title]]) => [id, preset(id), title.split(' / ')[0]]),
    ...[...cluttered()].map(([id, parts]) => [id, parts, 'Test'])
  ];
  let seen = 0;
  const faults = [];
  for (const [id, parts, name] of crafts) {
    const dress = craftDress(parts, true, name),
      style = styleOf(parts),
      details = fitted(parts, dress, style),
      hull = new CraftSurfaces(parts, dress.livery, measureCraft(parts)),
      marks = layoutMarks(hull);
    for (const p of parts) {
      const {shape} = spec(p);
      if (shape?.kind !== 'body') continue;
      const skin = bodySkin(shape),
        m = hull.place(p),
        // (The box round a swept wing is mostly air.)
        on = parts.filter(
          o => o.parent === p.id && o.attachment?.mode === 'surface' && spec(o).shape?.kind !== 'wing'
        ),
        runs = style === 'rocket' && shape.use === 'tank' ? [RACEWAY, FEED] : [],
        cut = bodyFeatures(shape)
          .filter(f => f.kind === 'hatch' || f.kind === 'door')
          .map(f => ({
            what: 'cut-in ' + f.kind,
            y: f.y,
            theta: directionAt(skin, f.y, f.girth),
            half: [f.halfW, f.halfH],
            cut: true
          })),
        put = (details.get(p.id) ?? [])
          .filter(d => !d.built && !d.end && (d.kit || d.zone < DETAIL.stencil || d.zone >= DETAIL.bare))
          .map(d => ({what: d.kit?.kind ?? `fitting ${d.zone}`, y: d.y, theta: d.theta, half: d.half})),
        all = [...cut, ...put].map(d => {
          const {w, h} = skin.at(d.y),
            r = (w + h) / 4,
            points = [];
          for (let i = -4; i <= 4; i++)
            for (let j = -4; j <= 4; j++) {
              const y = d.y + (d.half[1] * j) / 4,
                theta = d.theta + (d.half[0] * i) / 4 / r;
              points.push({y, theta, q: skin.point(y, theta).applyMatrix4(m)});
            }
          return {...d, r, points};
        });
      seen += all.length;
      const turned = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
      all.forEach((d, n) => {
        const say = over => faults.push(`${id}: ${d.what} at ${d.y.toFixed(1)} of ${p.type} ${over}`);
        if (d.points.some(({theta}) => runs.some(a => turned(theta, a) * d.r < 0.018 * 4 * d.r)))
          say('under a duct');
        const over = on.find(o => d.points.some(({q}) => insideOf(o, q, hull.place(o))));
        if (over) say(`under ${over.type}`);
        if (d.points.some(({q}) => marks.some(k => onMark(k, dress.livery, q, 0)))) say('under a mark');
        const like = all
          .slice(n + 1)
          .find(
            o =>
              Math.abs(o.y - d.y) < o.half[1] + d.half[1] - 0.01 &&
              turned(o.theta, d.theta) * d.r < o.half[0] + d.half[0] - 0.01
          );
        if (like) say(`over ${like.what}`);
      });
    }
  }
  assert.ok(seen > 150, `${seen} fittings`);
  assert.deepEqual(faults, []);
});
test('every sample craft can be read: names and numbers stand out, in two sizes, on skin that does not draw in', () => {
  const INKS = [
      [0.72, 0.71, 0.68],
      [0.018, 0.019, 0.022]
    ],
    samples = Object.entries(examples).filter(([key]) => preset(key).length),
    wrong = [];
  let seen = 0;
  for (const [key, [title]] of samples) {
    const parts = preset(key),
      dress = craftDress(parts, true, title),
      hull = new CraftSurfaces(parts, dress.livery),
      {livery} = dress,
      colors = [livery.base, livery.second, livery.accent].map(linearColor),
      inks = [...colors, ...INKS],
      marks = dress.frame.marks ?? [],
      name = marks.find(m => m.what === 'name' && m.round),
      rocket = name?.face === 'rocket';
    for (const m of marks) {
      if (m.what === 'emblem' || m.ink >= PLATE) continue;
      seen++;
      const at = `${key} ${m.what} on its ${m.face}`,
        aspect = letteringAspect(livery[m.what]),
        long = ((m.face === 'upright' ? 1 : aspect) * m.size) / 2;
      // The number of a rocket is two fifths of its name: under a third it is lost beside it.
      if (rocket && m.what === 'number' && !(m.size > 0.3 * name.size && m.size < 0.7 * name.size))
        wrong.push(`${at}: ${(m.size / name.size).toFixed(2)} of the name's height`);
      if (!m.round) continue;
      // Written round the hull, its first and last letter are both in sight: no more than 56 degrees of the arc.
      const arc = m.face === 'upright' ? ((aspect * m.size) / m.round) * (180 / Math.PI) : 0;
      if (arc > 56) wrong.push(`${at}: ${arc.toFixed(0)} degrees of the arc`);
      const [r0, r1] = [m.a - long, m.a + long].map(hull.radius);
      if (Math.abs(r1 - r0) > 0.12 * 2 * long + 0.01) wrong.push(`${at}: on a taper`);
      // What is under it: the paint of a zone, or what the part there is made of.
      const across = m.face === 'flank' ? [0.99 * m.round, m.level + m.v] : [0, m.level + 0.99 * m.round],
        {zones} = liveryPlan(livery, dress.frame),
        slot = SLOTS[slotAt(zones, FAMILY.body, m.a, ...across)],
        part = parts.find(
          p =>
            hull.measured.trunk.has(p.id) &&
            Math.abs(new T.Vector3(m.a, 0, 0).applyMatrix4(hull.place(p).clone().invert()).y) <=
              spec(p).size[1] / 2
        ),
        stuff = part ? stuffIn(livery, part, 'body', {upper: m.a < dress.frame.split}) : 0,
        ground = (!slot && STUFF_COLOUR.get(stuff)) || colors[slot],
        reads = contrast(inks[m.ink % 5], ground);
      if (reads < 3.2) wrong.push(`${at}: contrast ${reads.toFixed(1)}`);
    }
  }
  assert.ok(seen >= 15, `${seen} marks`);
  assert.deepEqual(wrong, []);
});
test('no lettering or emblem lies across a ribbed section, a ring, a strake or a door', () => {
  const kinds = new Set();
  let looked = 0,
    letters = 0;
  const craftsOf = function* () {
    yield* liveries();
    // Every example of the game under its own name and colours, and every way to build a tank.
    for (const [key, [title]] of Object.entries(examples))
      for (const way of [undefined, ...STRUCTURES]) {
        const parts = preset(key).map(p =>
          way && p.shape?.kind === 'body' && p.shape.use === 'tank'
            ? {...p, shape: {...p.shape, structure: way}}
            : p
        );
        if (!parts.some(p => p.shape?.kind === 'body') || (way && !parts.some(p => p.shape?.structure)))
          continue;
        const dress = craftDress(parts, true, title.split(' / ')[0]),
          hull = new CraftSurfaces(parts, dress.livery);
        yield {
          key: `${key} ${way ?? ''}`,
          parts,
          livery: dress.livery,
          measured: hull.measured,
          hull,
          marks: dress.frame.marks,
          plain: true
        };
      }
  };
  for (const {key, parts, livery, measured, hull, marks, plain} of craftsOf()) {
    if (!plain) continue;
    const style = styleOf(parts),
      details = layoutDetails(hull, marks, style);
    letters += marks.length;
    for (const p of parts) {
      const {shape} = spec(p);
      // The walls between stages and the skirts have ribs and rings from end to end.
      if (shape?.kind === 'shell' && shape.form !== 'fairing' && measured.trunk.has(p.id)) {
        const skin = shellSkin(shape),
          m = hull.place(p);
        for (let i = 0; i <= 20; i++)
          for (let k = 0; k < 48; k++) {
            const q = skin.point((i / 20 - 0.5) * shape.length * 0.98, (k * Math.PI) / 24).applyMatrix4(m);
            assert.ok(!marks.some(mark => onMark(mark, livery, q, 0)), `${key}: a mark on the wall ${p.id}`);
          }
        looked++;
      }
      if (shape?.kind !== 'body') continue;
      const skin = bodySkin(shape),
        m = hull.place(p),
        clear = (y, theta, what) => {
          const q = skin.point(y, theta).applyMatrix4(m);
          assert.ok(!marks.some(mark => onMark(mark, livery, q, 0)), `${key}: a mark over a ${what} at ${y}`);
        };
      for (const d of details.get(p.id) ?? []) {
        if (d.built) {
          kinds.add(d.built.kind);
          looked++;
          const rows = Math.max(2, Math.ceil(d.half[1] / 0.03));
          for (let i = -rows; i <= rows; i++) {
            const y = d.y + (d.half[1] * i) / rows;
            if (d.built.kind === 'strake') clear(y, sideAt(skin, y, d.built.side, d.built.under), 'strake');
            else for (let k = 0; k < 90; k++) clear(y, (k * Math.PI) / 45, d.built.kind);
          }
        } else if (d.zone === DETAIL.door && !d.end) {
          looked++;
          const {w, h} = skin.at(d.y),
            reach = d.half.map(v => v + 0.1);
          for (let i = -6; i <= 6; i++)
            for (let k = -6; k <= 6; k++)
              clear(d.y + (reach[1] * i) / 6, d.theta + (reach[0] * k) / 6 / ((w + h) / 4), 'door');
        }
      }
    }
  }
  assert.ok(looked > 200 && letters > 200, `${looked} ${letters}`);
  for (const kind of ['ribbed', 'corrugated', 'grid', 'land', 'strap', 'strake'])
    assert.ok(kinds.has(kind), kind);
});
test('a craft is laid out once: drawn again or taken to the runway it keeps what was found', () => {
  for (const key of Object.keys(SAMPLES)) {
    const parts = craft(key),
      dress = craftDress(parts, true, SAMPLES[key]),
      style = styleOf(parts),
      details = fitted(parts, dress, style),
      moved = freshLaunchParts(parts),
      again = craftDress(moved, true, SAMPLES[key]);
    assert.notEqual(moved[0].id, parts[0].id);
    assert.equal(again.frame.marks, dress.frame.marks, key + ': the marks are laid out twice');
    const carried = fitted(moved, again, style);
    assert.equal(carried.size, details.size);
    for (const [i, p] of parts.entries())
      assert.equal(carried.get(moved[i].id), details.get(p.id), key + ': the fittings are laid out twice');
    // One part elsewhere is another craft.
    const other = parts.map((p, i) =>
      i === parts.length - 1 ? {...p, p: [p.p[0], p.p[1] + 0.5, p.p[2]]} : p
    );
    assert.notEqual(craftDress(other, true, SAMPLES[key]).frame.marks, dress.frame.marks);
  }
});

/** One hull with a screw: narrow, short, flared, square, slab-sided; what players build before they build well. */
const HULLS = {
    narrow: body(17, oval(1.3, 1.6, 3), oval(1.3, 1.6, 3), {caps: {front: cap(2.4, 0.4)}}),
    short: body(3.2, oval(2.2, 1.2, 4)),
    flared: body(14, oval(1.2, 3.4, 2.4), oval(4.8, 1.6, 6), {
      shift: [0, 0.9],
      caps: {front: cap(2, 0.3, -1)}
    }),
    'flared and short': body(6, oval(1, 2.8, 2.2), oval(3.6, 1.2, 5), {shift: [0, 0.8]}),
    square: body(12, oval(3, 3, 8)),
    'low and wide': body(17, oval(3.6, 1.5, 4), oval(3.8, 1.5, 6), {caps: {front: cap(5, 0.3, 0.5)}}),
    needle: body(17, oval(0.7, 0.7, 2), oval(0.9, 0.7, 5), {caps: {front: cap(1.2, 0.2)}})
  },
  hullCraft = (shape, bay) => {
    const c = new CraftBuilder(bay),
      hull = c.root(shape, [0, 5, 0]);
    c.place(hull, 'probe', [0, 5, 0]);
    if (bay === 'sph') c.place(hull, 'propeller', [0, 4, -shape.length / 2], {lying: true});
    return c.done();
  };
test('a mark is whole on one face that is seen, or it is not there: narrow, short, flared and square hulls', () => {
  let seen = 0,
    out = 0;
  for (const [name, shape] of Object.entries(HULLS))
    for (const bay of ['sph', 'vab']) {
      const parts = hullCraft(shape, bay),
        kind = craftKind(parts),
        measured = measureCraft(parts);
      for (const scheme of LIVERY_SCHEMES.filter(
        s => s.kind === kind || s.kind === 'ship' || s.kind === 'submarine'
      ))
        for (const letters of ['PC', 'UMINEKO', 'SOUTHERN CROSS']) {
          const livery = {...schemeLivery(scheme, letters), number: 'PC 33'},
            hull = new CraftSurfaces(parts, livery, measured),
            marks = layoutMarks(hull);
          out += liveryPlan(livery, measured.frame).marks.length - marks.length;
          for (const m of marks) {
            if (!(m.on & FAMILY.body) || m.face === 'wing') continue;
            seen++;
            const where = `${name} ${bay} ${scheme.id} ${m.what} '${letters}'`,
              // The smallest that is read from beside the craft; a plate brings its own ground and may be smaller.
              least = m.ink >= PLATE ? 0.05 : 0.069;
            assert.ok(m.size >= least, `${where}: ${m.size.toFixed(3)} m high`);
            const skin = bodySkin(shape),
              toPaint = hull.place(parts[0]),
              back = toPaint.clone().invert();
            for (const {a, v, side, q} of samples(m, livery)) {
              const y = new T.Vector3(a, 0, 0).applyMatrix4(back).y;
              assert.ok(Math.abs(y) < shape.length / 2, where + ' runs off the end');
              if (q) {
                // Wrapped: the skin is where the letters are, or the shader would leave them out.
                const theta = skin.theta(q.clone().applyMatrix4(back)),
                  p = skin.point(y, theta).applyMatrix4(toPaint);
                assert.ok(
                  p.distanceTo(q) < 0.14 * m.round + 0.03,
                  `${where}: ${p.distanceTo(q).toFixed(2)} m off`
                );
                continue;
              }
              // Flat: at that height, or that far from the middle, there is a side that faces the reader.
              const flank = m.face === 'flank';
              let best = 0;
              for (let k = 0; k < 720; k++) {
                const theta = (k / 360) * Math.PI,
                  p = skin.point(y, theta).applyMatrix4(toPaint);
                if (Math.abs((flank ? p.z : p.y * Math.sign(p.z)) - v) > 0.05) continue;
                if (flank && Math.sign(p.y) !== side) continue;
                const n = skin.normal(y, theta).transformDirection(toPaint);
                best = Math.max(best, Math.abs(flank ? n.y : n.z));
              }
              assert.ok(
                best > 0.8,
                `${where} lies over an edge at ${a.toFixed(1)}, ${v.toFixed(2)} (${best.toFixed(2)})`
              );
            }
          }
        }
    }
  assert.ok(seen > 40, seen + ' marks');
  // Some are left out: there are hulls with no room.
  assert.ok(out > 0);
});
test('a jet with a narrow back wears its name on the trunk of its intake, where the wall stands upright and is of one colour', () => {
  const parts = preset('sport-jet'),
    {livery, frame} = craftDress(parts, true, 'Kestrel'),
    hull = new CraftSurfaces(parts, livery),
    name = frame.marks.find(m => m.what === 'name'),
    trunk = parts.find(p => p.shape?.kind === 'body' && p.shape.intake),
    m = hull.place(trunk),
    skin = bodySkin(trunk.shape);
  assert.ok(name && name.face === 'flank' && name.round === 0 && name.size > 0.2);
  const half = (letteringAspect(livery.name) * name.size) / 2,
    middle = new T.Vector3().applyMatrix4(m).y,
    colours = new Set(),
    /** The wall at a station and a height: round the section, on the side away from the hull. */
    wallAt = (a, v) => {
      const {y} = new T.Vector3(a, middle, v).applyMatrix4(m.clone().invert());
      return Array.from({length: 1440}, (_, i) => (i / 720) * Math.PI)
        .map(theta => ({y, theta, q: skin.point(y, theta).applyMatrix4(m)}))
        .filter(({q}) => (q.y - middle) * middle > 0)
        .reduce((best, w) => (Math.abs(w.q.z - v) < Math.abs(best.q.z - v) ? w : best));
    };
  for (let x = -1; x <= 1; x += 0.1)
    for (const y of [-1, -0.5, 0, 0.5, 1]) {
      const {y: along, theta, q} = wallAt(name.a + x * half, name.v + (y * name.size) / 2);
      assert.ok(Math.abs(q.z - name.v - (y * name.size) / 2) < 0.01, 'there is a wall at that height');
      assert.ok(Math.abs(along) < trunk.shape.length / 2 - 0.2);
      assert.ok(Math.abs(skin.normal(along, theta).transformDirection(m).y) > 0.8, 'read from the side');
      colours.add(hull.colourAt(q));
    }
  assert.equal(colours.size, 1);
});
