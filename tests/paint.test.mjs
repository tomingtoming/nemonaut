import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Group, Mesh, Object3D, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {validateCraft, Flight} from '../dist/core.js';
import {preset, spec} from '../dist/catalog.js';
import {saveCraft, loadCraft} from '../dist/craft-save.js';
import '../dist/examples.js';
import {isPaintId, paintCraft, paintParts} from '../dist/paint.js';
import {
  FAMILY,
  cleanLettering,
  lettersOf,
  linearColor,
  liveryCode,
  readLivery,
  slotAt
} from '../dist/livery-plan.js';
import {
  LIVERY_SCHEMES,
  defaultScheme,
  liveryPlan,
  liveryScheme,
  schemeLivery
} from '../dist/livery-schemes.js';
import {craftKind, craftLivery, measureFrame, paintMatrix, partFamily} from '../dist/livery-frame.js';
import {craftDress, frozenLivery} from '../dist/craft-livery.js';
import {MAX_MARKS, MAX_ZONES, liveryLook} from '../dist/livery-look.js';
import {tunePartModel} from '../dist/part-materials.js';
import {LiveryPartMaterial} from '../dist/livery-part-material.js';
import {SkinMaterial} from '../dist/skin-material.js';
import {craftDresser, dressCover, dressPart, skinMaterial, undress} from '../dist/dress.js';
import {buildSkin} from '../dist/shape-mesh.js';
import {bodyDetails, detailGeometry} from '../dist/skin-details.js';
import {shapedJet, taperedRocket} from './fixtures/shaped-craft.mjs';

async function model(file) {
  const data = await readFile(new URL(`../dist/assets/parts/${file}.glb`, import.meta.url));
  const {scene} = await new GLTFLoader().parseAsync(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    ''
  );
  tunePartModel(scene, true);
  return scene;
}
const meshes = root => {
    const found = [];
    root.traverse(o => o instanceof Mesh && found.push(o));
    return found;
  },
  materials = root => meshes(root).map(o => o.material),
  worn = parts => parts.map(p => p.paint ?? null),
  kestrel = {...schemeLivery(LIVERY_SCHEMES.find(s => s.id === 'kestrel')), name: 'Test 7'};

test('a livery survives its code; what is not one is refused', () => {
  const frame = measureFrame(preset('plane'));
  for (const s of LIVERY_SCHEMES) {
    const livery = {
      ...schemeLivery(s, 'ジェット 7'),
      places: [0, 0.37, 1],
      shows: {name: true, number: false, emblem: true}
    };
    for (const own of [false, true]) {
      const code = liveryCode(livery, own, frame);
      assert.ok(isPaintId(code), code);
      assert.ok(code.length < 160, code);
      const back = readLivery(code);
      assert.deepEqual(back.livery, livery);
      assert.equal(back.own, own);
      assert.equal(liveryCode(back.livery, own, back.frame), code);
    }
    assert.equal(readLivery(liveryCode(livery)).frame, null);
  }
  const good = liveryCode(kestrel);
  for (const bad of [
    3,
    null,
    '',
    'Bad Id',
    'x'.repeat(40),
    good.replace('L1', 'L9'),
    good + '|',
    good + '|0.1.2',
    good.replace('kestrel', 'kes trel'),
    good.replace('Test 7', 'a|b'),
    good.replace('Test 7', 'x'.repeat(60))
  ])
    assert.equal(isPaintId(bad), false, String(bad));
  // Measures of no craft: painted, and measured again.
  assert.equal(readLivery(good + '|0' + '.0'.repeat(18)).frame, null);
  // The colour schemes of earlier builds load and mean nothing any more.
  assert.ok(isPaintId('submarine'));
  assert.equal(readLivery('submarine'), null);
});

test('lettering: a craft wears its name without the number behind the stroke; no separators, no control characters', () => {
  assert.equal(lettersOf('Atlas / 29'), 'Atlas');
  assert.equal(lettersOf('Untitled / 01'), '');
  assert.equal(cleanLettering('a|b\n' + 'c'.repeat(40), 18), 'a b ' + 'c'.repeat(14));
});

test('every design suits any craft of its kind: finite, within the shader’s limits, no brighter than paint', () => {
  const crafts = [
    'atlas',
    'launcher',
    'rocket',
    'plane',
    'transport-cargo',
    'boat-large',
    'sub-large',
    'rover',
    'lander'
  ].map(k => measureFrame(preset(k)));
  assert.ok(LIVERY_SCHEMES.length >= 12 && LIVERY_SCHEMES.length <= 18);
  for (const s of LIVERY_SCHEMES) {
    for (const c of s.colors) {
      const [r, g, b] = linearColor(c);
      assert.ok(Math.max(r, g, b) <= 0.8);
      // Nor darker than black paint: form is lost on it.
      assert.ok(0.2126 * r + 0.7152 * g + 0.0722 * b > 0.044, s.id);
    }
    assert.ok(s.lines.length <= 3);
    for (const frame of crafts)
      for (const k of [0, 0.5, 1]) {
        const {zones, marks} = liveryPlan({...schemeLivery(s, 'NAME'), places: [k, k, k]}, frame);
        assert.ok(zones.length <= MAX_ZONES && marks.length <= MAX_MARKS, s.id);
        for (const n of [
          ...zones.flatMap(z => [...z.field, z.at, z.half, z.bend?.by ?? 0, z.bend?.from ?? 0]),
          ...marks.flatMap(m => [m.a, m.v, m.size, m.fit])
        ])
          assert.ok(Number.isFinite(n), s.id);
        for (const m of marks) assert.ok(m.size > 0 && m.fit > 0, `${s.id} ${m.what}`);
      }
  }
});

test('a craft is measured in its own direction, and gets a design for its kind', () => {
  const kinds = {
    atlas: 'rocket',
    launcher: 'rocket',
    plane: 'jet',
    'transport-cargo': 'transport',
    'boat-large': 'ship',
    'sub-large': 'submarine',
    rover: 'rover',
    lander: 'lander'
  };
  for (const [key, kind] of Object.entries(kinds)) {
    const parts = preset(key),
      f = measureFrame(parts),
      toPaint = paintMatrix(f);
    assert.equal(craftKind(parts), kind, key);
    assert.equal(craftDress(parts, true).livery.scheme, defaultScheme(kind).id);
    for (const p of parts) {
      const at = new Vector3(...p.p).applyMatrix4(toPaint);
      assert.ok(at.x > -3 && at.x < f.length + 3, `${key} ${p.type} ${at.x}`);
    }
  }
  const plane = preset('plane'),
    axis = measureFrame(plane).axis,
    family = type =>
      partFamily(
        plane.find(p => p.type === type),
        axis
      );
  assert.equal(family('rudder'), 'fin');
  assert.equal(family('aileron'), 'wing');
  assert.equal(family('cockpit'), 'body');
  assert.equal(family('jet'), 'pod');
});

test('an aircraft whose only command is a core built in nose up still points along its body', () => {
  const plane = preset('plane'),
    cockpit = plane.find(p => p.type === 'cockpit'),
    nose = cockpit.p[2];
  for (const p of plane) if (p.type === 'cockpit') Object.assign(p, {type: 'probe'});
  const f = measureFrame(plane);
  assert.equal(f.axis, '+z');
  assert.ok(Math.abs(f.origin[2] - nose) < 1.5);
});

test('one design crosses the joint of two parts', () => {
  const parts = taperedRocket(),
    frame = measureFrame(parts),
    {zones} = liveryPlan(schemeLivery(defaultScheme('rocket')), frame),
    [, upper, lower] = parts,
    joint = (upper.p[1] - spec(upper).size[1] / 2 + lower.p[1] + spec(lower).size[1] / 2) / 2,
    slot = y => {
      const v = new Vector3(0.7, y, 0.1).applyMatrix4(paintMatrix(frame));
      return slotAt(zones, FAMILY.body, v.x, v.y, v.z);
    };
  assert.equal(slot(joint + 0.01), slot(joint - 0.01));
});

test('painting the craft leaves parts with paint of their own; giving a part back takes the craft’s', () => {
  const plain = preset('rocket'),
    all = paintCraft(plain, kestrel),
    own = {...kestrel, base: 0x112233},
    one = paintParts(all, new Set([all[1].id]), own);
  assert.equal(plain[0].paint, undefined);
  assert.equal(new Set(worn(all)).size, 1);
  assert.ok(one[1].paint.startsWith('!'));
  assert.equal(one[0], all[0]);
  const repainted = paintCraft(one, {...kestrel, accent: 0x00ff00});
  assert.equal(repainted[1].paint, one[1].paint);
  assert.equal(paintParts(repainted, new Set([all[1].id]), null)[1].paint, repainted[0].paint);
  assert.equal(craftLivery(one).livery.base, kestrel.base);
  const dress = craftDress(one, true);
  assert.equal(dress.of(one[1]).livery.base, 0x112233);
  assert.equal(dress.of(one[0]).livery.base, kestrel.base);
  // A part placed later wears what the craft wears.
  assert.equal(dress.of({}).livery.base, kestrel.base);
});

test('how worn a craft is travels with its livery; codes from before are worn as usual', () => {
  for (const wear of [0, 0.07, 0.5, 1])
    assert.equal(readLivery(liveryCode({...kestrel, wear})).livery.wear, wear);
  const usual = liveryCode({...kestrel, wear: 0.5});
  assert.ok(!/w\d/.test(usual.split('|')[3]));
  assert.equal(readLivery(usual.replace(/^(L1\|[^|]+\|[^|]+\|[^|]+)/, '$1w999')).livery.wear, 1);
  assert.equal(readLivery(usual.replace(/^(L1\|[^|]+\|[^|]+\|[^|]+)/, '$1w-1')), null);
  // Wear changes nothing about where the marks are.
  const parts = preset('rocket'),
    marks = wear => craftDress(paintCraft(parts, {...kestrel, wear}), true, 'x').frame.marks;
  assert.deepEqual(marks(0), marks(1));
});
test('what the first colour is made of travels with a livery, and the build before never sees it', async () => {
  const {LIVERY_STUFFS} = await import('../dist/livery-plan.js'),
    {dividePaint, joinPaint} = await import('../dist/paint-save.js'),
    {STUFF, stuffIn} = await import('../dist/skin-stuff.js');
  for (const stuff of LIVERY_STUFFS)
    for (const wear of [0.5, 0.9]) {
      const code = liveryCode({...kestrel, stuff, wear}),
        {paint, more} = dividePaint(code);
      assert.equal(readLivery(code).livery.stuff, stuff);
      assert.equal(paint, liveryCode(kestrel));
      assert.equal(joinPaint(paint, more), code);
    }
  assert.equal(readLivery(liveryCode(kestrel)).livery.stuff, undefined);
  assert.equal(readLivery(liveryCode({...kestrel, stuff: 'foam'}).replace(/s3\|/, 'sz|')), null);
  // A rocket of the player's own shows its materials by itself, and paint alone where that is chosen.
  const launcher = preset('crew-launcher'),
    livery = schemeLivery(liveryScheme('meridian')),
    tanks = launcher.filter(p => p.shape?.use === 'tank'),
    of = (l, upper) => tanks.map(p => stuffIn(l, p, 'body', {upper}));
  assert.ok(
    of(livery, true).every(s => s === STUFF.foam) && of(livery, false).every(s => s === STUFF.topcoat)
  );
  assert.ok(of({...livery, stuff: 'paint'}, true).every(s => s === STUFF.none));
  assert.ok(of({...livery, stuff: 'carbon'}, true).every(s => s === STUFF.carbon));
});
test('rockets are built in ways of their own, by their measures or their design, and stay so when stages are gone', async () => {
  const {STUFF, stuffIn, wayOf} = await import('../dist/skin-stuff.js'),
    ways = Object.fromEntries(
      ['crew-launcher', 'booster-launcher', 'fairing-launcher', 'moon-expedition'].map(key => [
        key,
        craftDress(preset(key), true, 'X').livery.stuff
      ])
    );
  assert.deepEqual(ways, {
    'crew-launcher': 'kerosene',
    'booster-launcher': 'balloon',
    'fairing-launcher': 'wound',
    'moon-expedition': 'moon'
  });
  // Its boosters gone, what is left of Triton would be built otherwise if it were asked anew.
  const flying = frozenLivery(preset('booster-launcher'), 'TRITON'),
    root = flying[0],
    left = flying.filter(p => Math.hypot(p.p[0] - root.p[0], p.p[2] - root.p[2]) < 0.6);
  assert.equal(wayOf(left), 'kerosene');
  const dress = craftDress(left, false);
  for (const p of left)
    if (p.shape?.kind === 'body' && p.shape.use === 'tank')
      assert.equal(stuffIn(dress.of(p).livery, p, 'body', {}), STUFF.steel);
});
test('a craft keeps its paint through validation and the design save, and bad codes are rejected', () => {
  const parts = paintCraft(preset('rocket'), kestrel);
  assert.deepEqual(worn(validateCraft({version: 1, parts})), worn(parts));
  assert.deepEqual(worn(loadCraft(JSON.parse(JSON.stringify(saveCraft(parts, 'painted'))))), worn(parts));
  for (const paint of [3, '', 'Bad Id', 'x'.repeat(300), null])
    assert.throws(() => validateCraft({version: 1, parts: [{...parts[0], paint}]}));
});

test('what takes off carries livery and measures on every part, through staging and every save', async () => {
  const {saveFlight, loadFlight} = await import('../dist/flight-save.js');
  const {worldFromFlight, validateWorld, flightFromWorld} = await import('../dist/world-save.js');
  const {gameRecord, validateGame, editingParts} = await import('../dist/game-save.js');
  const design = preset('launcher'),
    parts = frozenLivery(design, 'Pioneer / 07'),
    frame = measureFrame(design),
    f = new Flight(parts, 'orbit');
  try {
    for (const p of f.parts) {
      const known = readLivery(p.paint);
      assert.equal(known.livery.name, 'Pioneer');
      assert.ok(Math.abs(known.frame.length - frame.length) < 0.01);
    }
    // What is left of it later is dressed by the measures it took off with.
    const rest = f.parts.slice(-3),
      dress = craftDress(rest, false);
    assert.ok(Math.abs(dress.of(rest[0]).frame.length - frame.length) < 0.01);
    const saved = JSON.parse(JSON.stringify(saveFlight(f))),
      loaded = loadFlight(saved);
    assert.deepEqual(worn(loaded.parts), worn(parts));
    loaded.dispose();
    const world = validateWorld(JSON.parse(JSON.stringify(worldFromFlight(saved)))),
      again = loadFlight(flightFromWorld(world, world.vessels[0].vesselId));
    assert.deepEqual(worn(again.parts), worn(parts));
    again.dispose();
    const draft = {parts: paintCraft(design, kestrel), name: 'Painted', bay: 'vab', environment: 'land'},
      game = validateGame(JSON.parse(JSON.stringify(gameRecord({world, draft}))));
    assert.deepEqual(worn(editingParts(game)), worn(draft.parts));
  } finally {
    f.dispose();
  }
});

test('dressing shares the buffers of equal parts, hangs them in paint space and gives back only its own', async () => {
  const parts = frozenLivery(preset('launcher'), 'Pioneer'),
    craft = craftDresser(parts, craftDress(parts, false), 'high'),
    tanks = parts.filter(p => p.type === 'tank'),
    source = await model('tank'),
    [a, b] = tanks.map(p => {
      const visual = source.clone(true);
      dressPart(visual, p, craft);
      return visual;
    }),
    body = root => meshes(root).find(m => m.material instanceof LiveryPartMaterial);
  assert.ok(body(a) && body(b));
  assert.equal(body(a).material, body(b).material, 'one material per craft and recipe');
  assert.notEqual(body(a).geometry, body(b).geometry);
  assert.equal(body(a).geometry.getAttribute('position'), body(b).geometry.getAttribute('position'));
  const rowA = body(a).geometry.getAttribute('paintX').array,
    rowB = body(b).geometry.getAttribute('paintX').array,
    apart = tanks[1].p[1] - tanks[0].p[1];
  assert.ok(Math.abs(rowA[3] - rowB[3] - apart) < 1e-3, 'their stations differ as the parts do');
  const shared = meshes(source)[0].geometry;
  let disposed = 0;
  shared.addEventListener('dispose', () => disposed++);
  undress(a);
  assert.equal(disposed, 0);
  assert.ok(shared.getAttribute('position') && shared.index);
  // Bare metal, glass and rubber stay as they are.
  const before = materials(source),
    after = materials(b);
  after.forEach((m, i) => {
    if (!before[i].role) assert.equal(m, before[i], before[i].name);
  });
});

test('a skin of its own shape wears the craft’s one material, with seams and girth on every vertex', () => {
  for (const parts of [taperedRocket(), shapedJet()]) {
    const craft = craftDresser(parts, craftDress(parts, true), 'high'),
      plain = skinMaterial(liveryLook(craft.dress.livery, craft.dress.frame), 'high'),
      found = new Set();
    for (const p of parts) {
      const {shape} = spec(p);
      if (!shape) continue;
      const visual = new Group();
      for (const piece of buildSkin(shape)) visual.add(new Mesh(piece.geometry, plain));
      dressPart(visual, p, craft);
      for (const mesh of meshes(visual)) {
        assert.ok(mesh.material instanceof SkinMaterial);
        found.add(mesh.material);
        for (const name of ['seam', 'girth', 'skin'])
          assert.equal(
            mesh.geometry.getAttribute(name).count,
            mesh.geometry.getAttribute('position').count,
            `${shape.kind} ${mesh.name} ${name}`
          );
        assert.ok(mesh.geometry.getAttribute('girth').array.every(v => v >= 0));
      }
    }
    assert.equal(found.size, 1);
  }
});

test('the middle of the wear slider is a craft that is well kept', () => {
  const at = wear => liveryLook({...kestrel, wear}, measureFrame(preset('rocket'))).uniforms.liveryWear.value;
  assert.equal(at(0), 0);
  assert.ok(at(0.5) < 0.2 && at(0.5) > 0.1);
  assert.equal(at(1), 1);
});
test('fittings stay on their body, differ from part to part and are the same for the same seed', () => {
  const shape = {
      kind: 'body',
      length: 5,
      front: {w: 2.5, h: 2.5, n: 2},
      rear: {w: 2.5, h: 2.5, n: 2},
      use: 'tank'
    },
    of = (seed, style) => bodyDetails(shape, {style, seed}),
    seeds = [3, 10, 17, 24, 31];
  // Nothing is lettered on a lander's blankets.
  for (const seed of seeds) assert.deepEqual(of(seed, 'lander'), []);
  for (const style of ['rocket', 'ship', 'submarine', 'rover']) {
    assert.deepEqual(of(3, style), of(3, style));
    assert.ok(new Set(seeds.map(seed => JSON.stringify(of(seed, style)))).size >= 2, style);
    for (const seed of seeds) {
      const list = of(seed, style);
      for (const d of list) assert.ok(Math.abs(d.y) + d.half[1] < 2.5);
      // The couplings a tank is filled through stand on it, and what a kit is made of; all else lies flat.
      for (const [some, most] of [
        [list.filter(d => !d.couplings && !d.kit), 0.003],
        [list.filter(d => d.couplings || d.kit), 0.1]
      ]) {
        const p = detailGeometry(shape, some)?.getAttribute('position');
        for (let i = 0; i < (p?.count ?? 0); i++) {
          const off = Math.hypot(p.getX(i), p.getZ(i)) - 1.25;
          assert.ok(off > -0.0062 && off < most, `${off} m off the skin`);
        }
      }
    }
  }
});

test('the engine cover wears the livery of the craft its engine was dressed with', async () => {
  const {engineShrouds, syncEngineShrouds} = await import('../dist/engine-shrouds.js');
  const source = await model('engine-shroud'),
    parts = preset('launcher'),
    cover = engineShrouds(parts)[0],
    dresser = craftDresser(parts, craftDress(parts, true), 'high'),
    objects = new Map(parts.map(p => [p.id, new Object3D()]));
  assert.ok(cover, 'the launcher has a covered engine');
  syncEngineShrouds(parts, objects, source);
  assert.deepEqual(materials(objects.get(cover.engineId).userData.engineShroud), materials(source));
  const dressed = new Map(parts.map(p => [p.id, new Object3D()]));
  for (const o of dressed.values()) o.userData.dressCover = (c, engine) => dressCover(c, engine, dresser);
  syncEngineShrouds(parts, dressed, source);
  assert.ok(
    materials(dressed.get(cover.engineId).userData.engineShroud).some(m => m instanceof LiveryPartMaterial)
  );
});

test('radiator panels and dish reflectors are not painted; a floodlight lens is lit', async () => {
  const tune = async (file, variant) => {
    const data = await readFile(new URL(`../dist/assets/parts/${file}.glb`, import.meta.url));
    const {scene} = await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    );
    tunePartModel(scene, true, variant);
    return scene;
  };
  for (const file of ['radiator', 'dishLarge']) {
    const fixed = materials(await tune(file, 'unpainted'));
    assert.ok(
      fixed.every(m => m.role !== 'body'),
      file
    );
    assert.ok(
      fixed.some(m => m.role === 'trim'),
      file + ' keeps a paintable frame'
    );
  }
  const lens = materials(await tune('floodlight', 'lamp')).find(m => /Optical/.test(m.name));
  assert.ok(lens.emissiveIntensity * Math.max(...lens.emissive.toArray()) > 4);
  // The same names in an ordinary model keep their recipes.
  const window_ = materials(await tune('cockpit')).find(m => /Optical/.test(m.name));
  assert.equal(window_.emissiveIntensity * Math.max(...window_.emissive.toArray()), 0);
});
