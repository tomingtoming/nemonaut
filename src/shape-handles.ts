// Shaping by hand in the hall: the handles of the selected shaped part, what a pull on each does, and the figures
// beside the pointer. shape-edit.ts makes the change and keeps it as one undo step; handle-layer.ts draws and
// picks. app.ts calls wireShapeHandles once, frame-loop.ts updateShapeHandles every frame.
//  Body, at each end: the arrow is the length (of the rounded tip where the end is closed), the ring the size, the
//  dots on it width, height and how square the section is, the knob in its middle where it stands.
//  Wing: the knob at the tip is span with sweep (seen from above) or dihedral (seen along the flight), the dots are
//  the chords, the strip along the trailing edge draws control surfaces and its dots move their edges.
import * as T from 'three';
import {caughtSize, timesWords} from './size-steps.js';
import {stabilityFigure} from './aero-panel.js';
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import {
  drawHandles,
  handleAt,
  hoverHandle,
  hoveredHandle,
  quiet,
  quietHandles,
  toScreen,
  type Handle,
  type Pull
} from './handle-layer.js';
import {partPointToVessel, partRotation, vesselPointToPart} from './part-frame.js';
import {hideGuides, showGuides} from './placement-guide.js';
import {stagePerformance} from './resources.js';
import {editorMarkers, objects, sceneCore, selectionOverlays} from './scene.js';
import {
  applyShape,
  joinEnd,
  cancelShape,
  commitShape,
  editBase,
  editingShape,
  onShapeEdit,
  previewShape,
  previewTurn
} from './shape-edit.js';
import {
  STANDARD_DIAMETERS,
  limitCover,
  limitCut,
  limitWing,
  roomForSection,
  withEnd,
  withSection,
  type StackShape
} from './shape-fit.js';
import {girthFollowers, girthMarks, withGirth} from './girth.js';
import {offerSteps} from './step-offer.js';
import {weldRadius} from './skin-weld.js';
import {ROLE_NAMES} from './shape-names.js';
import {jointOf, neighbourAt, sameSection} from './shape-neighbours.js';
import {leadOf, newCut} from './shape-panel.js';
import {wingAngles} from './wing-angles.js';
import {
  SHAPE_LIMITS,
  squareness,
  withStation,
  withoutStation,
  type BodyEnd,
  type BodyShape,
  type CoverShape,
  type Cut,
  type PartShape,
  type Section,
  type WingShape
} from './shape.js';
import {bodySkin, shellAxis, shellSkin, stationAt, wingSkin} from './shape-skin.js';
import type {SnapMark} from './smart-snap.js';
import {storageKey} from './app-id.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {freeView} from './workshop-free-view.js';
import type {Room} from './grip-layout.js';
import {painting} from './workshop-paint.js';
import {sliding} from './workshop-slide.js';
import {
  dropKnot,
  inRow,
  outlineHandles,
  outlineMode,
  outlining,
  pullDone,
  widenPull
} from './outline-handles.js';

/** Pixels within which a size or a line attracts. */
const ATTRACT = 9;
/** Pixels a finger may move and still have tapped. */
const SLOP = 7;
/** Steps of a pull, and with Shift (m; rad). */
const LENGTH = [0.1, 0.01] as const,
  WIDTH = [0.05, 0.005] as const,
  /** Of a cover, which is small. */
  FINE = [0.01, 0.005] as const,
  ANGLE = [Math.PI / 180, Math.PI / 1800] as const;
const round = (v: number, [coarse, fine]: readonly [number, number], pull: Pull) => {
  const step = pull.fine || pull.free ? fine : coarse;
  return Math.round(v / step) * step;
};
/** A pulled length: by even steps, and drawn to the one it had and to twice that. */
const pulledLength = (v: number, was: number, at: T.Vector3, pull: Pull): number =>
  pull.free ? round(v, LENGTH, pull) : caughtSize(round(v, LENGTH, pull), was, ATTRACT * pixel(at));
const metres = (v: number) => v.toFixed(2) + ' m',
  degrees = (v: number) => Math.round((v * 180) / Math.PI) + '°';
/** Metres of the scene one pixel covers at a point. */
function pixel(at: T.Vector3): number {
  const {camera, canvas} = sceneCore();
  return (
    (2 * Math.tan(T.MathUtils.degToRad(camera.fov) / 2) * camera.position.distanceTo(at)) /
    Math.max(1, canvas.clientHeight)
  );
}
/** How far along a line of the scene the pointer is: where its ray passes nearest. */
function along(ray: T.Ray, from: T.Vector3, direction: T.Vector3): number {
  const w = from.clone().sub(ray.origin),
    b = direction.dot(ray.direction),
    d = direction.dot(w),
    e = ray.direction.dot(w),
    denominator = 1 - b * b;
  // Looked at along itself a line has no "along": leave it where it is.
  return denominator < 0.01 ? 0 : (b * e - d) / denominator;
}
function onPlane(ray: T.Ray, at: T.Vector3, normal: T.Vector3): T.Vector3 | null {
  return ray.intersectPlane(new T.Plane().setFromNormalAndCoplanarPoint(normal, at), new T.Vector3());
}

/** What the pull under way has reached, for the line beside the pointer, and the lines it is drawn to. */
let words = '',
  marks: SnapMark[] = [];
const say = (text: string, lines: SnapMark[] = []) => {
  words = text;
  marks = lines;
};

// ── Bodies ───────────────────────────────────────────────────────────────────────────────────────
/** The shape a pull has really given the part: its limits may have held it back. */
const reached = (id: string): PartShape | undefined => state.parts.find(q => q.id === id)?.shape;
/** A section of a body that can be pulled into another: an end of it, or one between the ends. */
interface Pulled {
  /** What its handles' names begin with. */
  key: string;
  own: Section;
  middle: T.Vector3;
  edge(theta: number): T.Vector3;
  /** Sizes that attract it, beside the catalogue's. */
  near: readonly {section: Section; line: string; first: number}[];
  /** Gives it a section, and tells the one it has taken. */
  give(section: Section, pull: Pull): Section;
}
/** The ring and the three dots of a section: size, width, height, squareness. */
function sectionHandles({key, own, middle, edge, near, give}: Pulled): Handle[] {
  /** Every handle of the section works by how much farther from its middle the pointer is than it was. */
  const sized = (
    from: Pull,
    size: (k: number, pull: Pull) => {section: Section; text: (made: Section) => string; line?: string}
  ): ((pull: Pull) => void) => {
    const c = toScreen(middle),
      reach = Math.max(14, Math.hypot(from.x - c.x, from.y - c.y)),
      // From nearer than that the pull counts from there on, not by the share.
      lead = Math.hypot(from.x - c.x, from.y - c.y) - reach;
    return pull => {
      const k = Math.max(0.05, (Math.hypot(pull.x - c.x, pull.y - c.y) - lead) / reach),
        {section, text, line} = size(k, pull);
      say(
        text(give(section, pull)),
        line
          ? [
              {
                label: line,
                from: edge(Math.PI / 2).clone(),
                to: edge(-Math.PI / 2).clone()
              }
            ]
          : []
      );
    };
  };
  const attracted = (w: number, pull: Pull): {section: Section; line: string} | null => {
    if (pull.free) return null;
    const reach = ATTRACT * pixel(middle) * 2,
      options: {section: Section; line: string; first: number}[] = [
        ...near,
        ...STANDARD_DIAMETERS.map(d => ({
          section: {w: d, h: (d * own.h) / own.w, n: own.n},
          line: 'Ø' + d,
          first: 0.6
        }))
      ];
    let best: (typeof options)[number] | null = null,
      least = reach;
    for (const o of options) {
      const off = Math.abs(o.section.w - w) + o.first * reach * 0.5;
      if (Math.abs(o.section.w - w) < reach && off < least) {
        least = off;
        best = o;
      }
    }
    return best;
  };
  return [
    {
      key: key + ' ring',
      mark: 'ring',
      label: 'この輪の太さ',
      at: middle,
      path: Array.from({length: 40}, (_, i) => edge((i / 40) * 2 * Math.PI)),
      grab: from =>
        sized(from, (k, pull) => {
          const w = round(own.w * k, WIDTH, pull),
            drawn = attracted(w, pull),
            section = drawn?.section ?? {...own, w, h: (w * own.h) / own.w};
          return {
            section,
            text: ({w, h}) => (Math.abs(w - h) < 1e-3 ? 'Ø' + metres(w) : metres(w) + ' × ' + metres(h)),
            ...(drawn && {line: drawn.line})
          };
        })
    },
    {
      key: key + ' width',
      mark: 'dot',
      glyph: 'across',
      label: '幅',
      at: edge(Math.PI / 2),
      grab: from =>
        sized(from, (k, pull) => {
          const w = round(own.w * k, WIDTH, pull);
          return {section: {...own, w}, text: made => '幅 ' + metres(made.w)};
        })
    },
    {
      key: key + ' height',
      mark: 'dot',
      glyph: 'upright',
      label: '高さ',
      at: edge(0),
      grab: from =>
        sized(from, (k, pull) => {
          const h = round(own.h * k, WIDTH, pull);
          return {section: {...own, h}, text: made => '高さ ' + metres(made.h)};
        })
    },
    {
      key: key + ' square',
      mark: 'dot',
      glyph: 'corner',
      label: '角ばり',
      at: edge(Math.atan2(own.w, own.h)),
      grab: from => {
        // Where the skin passes the diagonal: a share of the way from the middle to the box's corner.
        const share = Math.pow(2, -1 / own.n);
        return sized(from, k => {
          const n = T.MathUtils.clamp(
              -1 / Math.log2(T.MathUtils.clamp(share * k, 0.3, 0.98)),
              ...SHAPE_LIMITS.section.round
            ),
            even = Math.round(n * 10) / 10;
          return {
            section: {...own, n: even},
            text: () => (even <= 2 ? '丸' : '角ばり ' + Math.round(squareness(even) * 100) + '%')
          };
        });
      }
    }
  ];
}
/** Where the ring for the whole girth stands: in the middle, or beside a section that stands there. */
function girthPlace(shape: StackShape): number {
  const taken = shape.kind === 'body' ? (shape.sections ?? []).map(s => s.at) : [];
  return [0.5, 0.42, 0.58, 0.34, 0.66].find(at => taken.every(t => Math.abs(t - at) > 0.06)) ?? 0.5;
}
/** One ring for the thickness of the whole body: both ends go together, wherever on it one pulls. */
function girthHandle(p: FlightPart, shape: StackShape): Handle {
  const shell = shape.kind === 'shell',
    skin = shell ? shellSkin(shape) : bodySkin(shape),
    y = skin.y0 + girthPlace(shape) * (skin.y1 - skin.y0),
    {x, z, w} = skin.at(y),
    middle = partPointToVessel(p, [x, y, z]);
  return {
    key: 'girth ring',
    mark: 'ring',
    label: '全体の太さ（両端とも）',
    at: middle,
    path: Array.from({length: 40}, (_, i) =>
      partPointToVessel(p, skin.point(y, (i / 40) * 2 * Math.PI).toArray())
    ),
    kept: before => offerSteps(before, p.id),
    grab: from => {
      const c = toScreen(middle),
        start = Math.hypot(from.x - c.x, from.y - c.y),
        reach = Math.max(14, start),
        marks = girthMarks(editBase(), p, shape);
      return pull => {
        const far = Math.hypot(pull.x - c.x, pull.y - c.y),
          raw = Math.max(0.05, (far - start + reach) / reach),
          near = pull.free
            ? undefined
            : marks
                .filter(m => Math.abs(m.k - raw) * w < ATTRACT * pixel(middle) * 2)
                .sort((a, b) => Math.abs(a.k - raw) - Math.abs(b.k - raw))[0],
          k = near?.k ?? round(shape.rear.w * raw, WIDTH, pull) / shape.rear.w,
          made = withGirth(shape, k);
        previewShape(p.id, made, {
          also: pull.free ? [] : girthFollowers(editBase(), p.id, made)
        });
        const now = reached(p.id),
          size = (s: Section) =>
            Math.abs(s.w - s.h) < 1e-3 ? 'Ø' + metres(s.w) : metres(s.w) + ' × ' + metres(s.h);
        if (now?.kind !== 'body' && now?.kind !== 'shell') return;
        say(
          '全体の太さ ' +
            (Math.abs(now.front.w - now.rear.w) < 1e-3
              ? size(now.rear)
              : size(now.front) + ' ～ ' + size(now.rear)) +
            (near?.label === '隣と同じ' ? ' · 隣と同じ' : ''),
          near
            ? [
                {
                  // (The figure beside the pointer says it.)
                  label: '',
                  from: partPointToVessel(p, skin.point(y, Math.PI / 2).toArray()),
                  to: partPointToVessel(p, skin.point(y, -Math.PI / 2).toArray())
                }
              ]
            : []
        );
      };
    }
  };
}
function stackHandles(p: FlightPart, shape: StackShape): Handle[] {
  const shell = shape.kind === 'shell',
    skin = shell ? shellSkin(shape) : bodySkin(shape),
    // Half a fairing has its middle beside the stack's axis.
    beside = shell ? shellAxis(shape) : 0,
    halved = shell && shape.form === 'fairing',
    world = (v: T.Vector3) => partPointToVessel(p, [v.x + beside, v.y, v.z]),
    turn = partRotation(p),
    axis = new T.Vector3(0, 1, 0).applyQuaternion(turn),
    right = new T.Vector3(1, 0, 0).applyQuaternion(turn),
    up = new T.Vector3(0, 0, 1).applyQuaternion(turn),
    handles: Handle[] = [];
  if (!halved) handles.push(girthHandle(p, shape));
  for (const end of ['front', 'rear'] as const) {
    const sign = end === 'front' ? 1 : -1,
      cap = shell ? undefined : shape.caps?.[end],
      half = shape.length / 2,
      base = end === 'front' ? skin.y1 : skin.y0,
      s = skin.end(end),
      middle = world(new T.Vector3(s.x, base, s.z)),
      tip = world(
        skin
          .point(sign * half, 0)
          .setX(skin.at(sign * half).x)
          .setZ(skin.at(sign * half).z)
      ),
      out = axis.clone().multiplyScalar(sign),
      edge = (theta: number) => world(skin.point(base, theta)),
      far: BodyEnd = end === 'front' ? 'rear' : 'front';
    // (A fairing stands on its foot: it grows at the tip alone.)
    if (!halved || end === 'front')
      handles.push({
        key: end + ' arrow',
        mark: 'arrow',
        label: cap ? '先の長さ' : '長さ',
        at: tip,
        toward: out,
        grab: from => {
          const start = along(from.ray, tip, out);
          return pull => {
            const by = along(pull.ray, tip, out) - start,
              length = Math.max(0.1, pulledLength(shape.length + by, shape.length, tip, pull)),
              grown = !shell && cap && {...cap, length: Math.max(0.05, cap.length + length - shape.length)};
            previewShape(
              p.id,
              grown
                ? {
                    ...shape,
                    length: shape.length + grown.length - cap.length,
                    caps: {...shape.caps, [end]: grown}
                  }
                : {...shape, length},
              halved ? {} : {hold: far}
            );
            say(
              grown && cap
                ? metres(grown.length) + timesWords(grown.length, cap.length)
                : metres(length) + timesWords(length, shape.length)
            );
          };
        }
      });
    const own = shape[end],
      next = neighbourAt(editBase(), p, end),
      flush = sameSection(next?.section ?? null, own);
    handles.push(
      ...sectionHandles({
        key: end,
        own,
        middle,
        edge,
        // The neighbour's size when it does not come along, and the far end's.
        near: [
          ...(next?.section && !flush ? [{section: next.section, line: '隣と同じ', first: 0}] : []),
          {section: shape[far], line: 'まっすぐ', first: 0.3}
        ],
        give: (section, pull) => {
          previewShape(p.id, withEnd(shape, end, section), {follow: !pull.free});
          const now = reached(p.id);
          return now?.kind === 'body' || now?.kind === 'shell' ? now[end] : section;
        }
      })
    );
    if (!shell)
      handles.push({
        key: end + ' knob',
        mark: 'knob',
        label: cap ? '先の垂れ' : 'ずらす',
        at: cap ? tip : middle,
        grab: from => {
          const at = cap ? tip : middle,
            facing = sceneCore().camera.getWorldDirection(new T.Vector3()),
            start = onPlane(from.ray, at, facing);
          if (!start) return null;
          return pull => {
            const to = onPlane(pull.ray, at, facing);
            if (!to) return;
            const by = to.sub(start),
              x = by.dot(right),
              z = by.dot(up);
            if (cap) {
              const droop = round(cap.droop - z, WIDTH, pull);
              previewShape(p.id, {...shape, caps: {...shape.caps, [end]: {...cap, droop}}});
              say('垂れ ' + metres(droop));
              return;
            }
            const [sx, sz] = shape.shift ?? [0, 0],
              limit = ATTRACT * pixel(at),
              // The front stands off the rear: pulled at the rear, the other way.
              place = (v: number) => (!pull.free && Math.abs(v) < limit ? 0 : round(v, WIDTH, pull)),
              shift = [place(sx + sign * x), place(sz + sign * z)] as const;
            previewShape(p.id, {...shape, shift}, {hold: far});
            say(
              (shift[1] ? (shift[1] * sign > 0 ? '上へ ' : '下へ ') + metres(Math.abs(shift[1])) : '') +
                (shift[1] && shift[0] ? ' · ' : '') +
                (shift[0] ? '横へ ' + metres(Math.abs(shift[0])) : '') || 'まっすぐ'
            );
          };
        }
      });
  }
  if (!shell)
    handles.push(
      ...stationHandles(p, shape),
      ...weldHandles(p, shape),
      ...plusHandles(p, shape),
      ...jointHandles(p, shape)
    );
  if (shell && shape.form !== 'fairing') {
    // How deep the plate that carries the engine lies inside: a knob on the wall beside it.
    const own = shape,
      up1 = own.form === 'interstage',
      y = up1 ? own.length / 2 - own.inset : -own.length / 2 + own.inset,
      at = world(skin.point(y, -Math.PI / 2));
    handles.push({
      key: 'inset',
      mark: 'knob',
      label: up1 ? 'エンジンを囲む高さ' : '底板までの奥行き',
      at,
      grab: from => {
        const start = along(from.ray, at, axis);
        return pull => {
          const by = along(pull.ray, at, axis) - start,
            inset = Math.max(0, round(own.inset + (up1 ? -by : by), LENGTH, pull));
          previewShape(p.id, {...own, inset});
          const now = reached(p.id);
          say((up1 ? '囲む高さ ' : '奥行き ') + metres(now?.kind === 'shell' ? now.inset : inset));
        };
      }
    });
  }
  return handles;
}

/** A cover (lane E): arrows at its ends, each leaving the other where it is; dots for its width and height. */
function coverHandles(p: FlightPart, shape: CoverShape): Handle[] {
  const turn = partRotation(p),
    way = (x: number, y: number, z: number) => new T.Vector3(x, y, z).applyQuaternion(turn),
    foot = -shape.height / 2,
    // The middle of its full stretch between the tapers.
    y = (shape.rear - shape.front) / 2,
    pull = (
      key: string,
      label: string,
      at: T.Vector3,
      toward: T.Vector3,
      mark: 'arrow' | 'dot',
      give: (by: number, pull: Pull) => void
    ): Handle => ({
      key,
      mark,
      label,
      at,
      ...(mark === 'arrow' ? {toward} : {glyph: key === 'width' ? 'across' : 'upright'}),
      grab: from => {
        const start = along(from.ray, at, toward);
        return pull => give(along(pull.ray, at, toward) - start, pull);
      }
    }),
    now = (): CoverShape => {
      const s = reached(p.id);
      return s?.kind === 'cover' ? s : shape;
    };
  return [
    ...[1, -1].map(sign =>
      pull(
        (sign > 0 ? 'front' : 'rear') + ' arrow',
        '長さ',
        partPointToVessel(p, [0, (sign * shape.length) / 2, foot]),
        way(0, sign, 0),
        'arrow',
        (by, pull) => {
          const at = partPointToVessel(p, [0, 0, foot]),
            next = limitCover({...shape, length: pulledLength(shape.length + by, shape.length, at, pull)});
          previewShape(p.id, next, {slide: (sign * (next.length - shape.length)) / 2});
          say(metres(now().length) + timesWords(now().length, shape.length));
        }
      )
    ),
    pull('width', '幅', partPointToVessel(p, [shape.width / 2, y, foot]), way(1, 0, 0), 'dot', (by, pull) => {
      previewShape(p.id, {...shape, width: round(shape.width + 2 * by, FINE, pull)});
      say('幅 ' + metres(now().width));
    }),
    pull('height', '高さ', partPointToVessel(p, [0, y, -foot]), way(0, 0, 1), 'dot', (by, pull) => {
      previewShape(p.id, {...shape, height: round(shape.height + by, FINE, pull)});
      say('高さ ' + metres(now().height));
    })
  ];
}
const JOINT_WORDS = {flow: 'つなぎ：流れるように', size: 'つなぎ：太さだけ', free: 'つなぎ：自由'} as const,
  NEXT_JOINT = {flow: 'size', size: 'free', free: 'flow'} as const;
/** On each joint a sign that says how the two go together; a click takes the next way. */
function jointHandles(p: FlightPart, shape: BodyShape): Handle[] {
  const skin = bodySkin(shape);
  return (['front', 'rear'] as const).flatMap((end): Handle[] => {
    const joint = jointOf(state.parts, p, end);
    if (!joint) return [];
    const y = end === 'front' ? skin.y1 : skin.y0,
      ring = Array.from({length: 24}, (_, i) =>
        partPointToVessel(p, skin.point(y, (i / 24) * 2 * Math.PI).toArray())
      ),
      {camera} = sceneCore(),
      aside = new T.Vector3(-1, 0, 0).applyQuaternion(camera.quaternion),
      // Beside the outline, on the side where the "+" is not.
      side = ring.reduce((a, b) => (toScreen(b).x < toScreen(a).x ? b : a)),
      tap = () => {
        joinEnd(p.id, end, NEXT_JOINT[joint]);
        say(JOINT_WORDS[NEXT_JOINT[joint]]);
        shown = null;
      };
    return [
      {
        key: end + ' joint',
        mark: 'link',
        glyph: joint,
        label: JOINT_WORDS[joint] + ' · クリックで切り替え',
        at: side.clone().addScaledVector(aside, 20 * pixel(side)),
        tap,
        grab: () => () => {}
      }
    ];
  });
}
/** Where the pointer offers to put another section into the selected body, as a share of its barrel. */
let offered: {id: string; at: number} | null = null;
const addSection = (p: FlightPart, shape: BodyShape, at: number) => {
  applyShape(p.id, withStation(shape, stationAt(shape, at)));
  offered = null;
  shown = null;
};
/** The thin ring under the pointer with its "+": a click there makes a section of it. */
function plusHandles(p: FlightPart, shape: BodyShape): Handle[] {
  const at = touchUi() ? roomForSection(shape) : offered?.id === p.id ? offered.at : null;
  if (at === null) return [];
  const skin = bodySkin(shape),
    y = skin.y0 + at * (skin.y1 - skin.y0),
    ring = Array.from({length: 40}, (_, i) =>
      partPointToVessel(p, skin.point(y, (i / 40) * 2 * Math.PI).toArray())
    ),
    // On the outline of the body, where it does not cover the skin.
    side = ring.reduce((a, b) => (toScreen(b).x > toScreen(a).x ? b : a));
  return [
    // Drawn when the "+" is pointed at: under the pointer all over the body it looked like something to take hold of.
    ...(touchUi() || hoveredHandle() === 'plus'
      ? [
          {
            key: 'plus ring',
            mark: 'ring',
            idle: true,
            label: '',
            at: ring[0],
            path: ring,
            grab: () => null
          } as const
        ]
      : []),
    {
      key: 'plus',
      mark: 'plus',
      label: 'ここに断面を足す',
      at: side,
      tap: () => addSection(p, shape, at),
      grab: () => () => {}
    }
  ];
}
/** In the outline of a row any of its bodies is offered another section. */
function rowPlus(p: FlightPart): Handle[] {
  const q = state.parts.find(b => b.id === offered?.id) ?? p;
  return q.shape?.kind === 'body' ? plusHandles(q, q.shape) : [];
}
function bodyUnder(e: PointerEvent): FlightPart | null {
  const p = shapedSelection();
  raycaster.set(pullOf(e).ray.origin, pullOf(e).ray.direction);
  for (const q of state.parts) {
    const object = q.shape?.kind === 'body' && objects.get(q.id);
    if (p && object && inRow(p, q.id) && raycaster.intersectObject(object, true).length) return q;
  }
  return null;
}
/** Follows the pointer over the selected body; false: there is nothing to offer here. */
function offerSection(e: PointerEvent) {
  const p = outlining() ? (bodyUnder(e) ?? shapedSelection()) : shapedSelection(),
    shape = p?.shape,
    before = offered;
  if (!p || shape?.kind !== 'body' || (shape.sections?.length ?? 0) >= SHAPE_LIMITS.station.count)
    offered = null;
  else {
    const object = objects.get(p.id),
      skin = bodySkin(shape);
    raycaster.set(pullOf(e).ray.origin, pullOf(e).ray.direction);
    const hit = object && raycaster.intersectObject(object, true)[0];
    if (hit) {
      const at = (vesselPointToPart(p, hit.point).y - skin.y0) / (skin.y1 - skin.y0),
        free = [0, ...(shape.sections ?? []).map(s => s.at), 1].every(v => Math.abs(v - at) > 0.06);
      offered = at > 0 && at < 1 && free ? {id: p.id, at} : null;
    }
    // Beside the body the offer stays as long as the pointer is on its way to the "+".
    else if (offered) {
      const [plus] = current.filter(h => h.key === 'plus'),
        r = sceneCore().canvas.getBoundingClientRect(),
        s = plus && toScreen(plus.at);
      if (!s || Math.hypot(e.clientX - r.left - s.x, e.clientY - r.top - s.y) > 46) offered = null;
    }
  }
  if (before?.at !== offered?.at || before?.id !== offered?.id) shown = null;
}
/** Delete with the pointer on a section between the ends, or with its handles open: the section goes, not the part. */
export function deleteSection(): boolean {
  if (outlining() && dropKnot(hoveredHandle())) {
    hoverHandle('');
    shown = null;
    return true;
  }
  const p = shapedSelection(),
    key = /^s\d+/.exec(hoveredHandle())?.[0] ?? (opened && /^s\d+$/.exec(opened)?.[0]);
  if (!key || p?.shape?.kind !== 'body') return false;
  opened = null;
  hoverHandle('');
  applyShape(p.id, withoutStation(p.shape, Number(key.slice(1))));
  shown = null;
  return true;
}
/** The sections between the ends: each like an end, and a knob that also slides it along the body. */
function stationHandles(p: FlightPart, shape: BodyShape): Handle[] {
  const skin = bodySkin(shape),
    turn = partRotation(p),
    [right, axis, up] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1]
    ].map(v => new T.Vector3().fromArray(v).applyQuaternion(turn)),
    world = (v: T.Vector3) => partPointToVessel(p, v.toArray()),
    barrel = skin.y1 - skin.y0;
  return (shape.sections ?? []).flatMap((s, i): Handle[] => {
    const {y, section} = skin.knots[i + 1],
      middle = world(new T.Vector3(section.x, y, section.z)),
      key = 's' + i,
      now = () => {
        const shown = reached(p.id);
        return (shown?.kind === 'body' && shown.sections?.[i]) || s;
      },
      edgeOff = () => {
        const {crease: _, ...plain} = s;
        applyShape(p.id, {
          ...shape,
          sections: (shape.sections ?? []).map((q, k) =>
            k === i ? (s.crease ? plain : {...s, crease: true}) : q
          )
        });
        shown = null;
      };
    return [
      ...sectionHandles({
        key,
        own: {w: s.w, h: s.h, n: s.n},
        middle,
        edge: theta => world(skin.point(y, theta)),
        near: [
          {section: shape.front, line: '前と同じ', first: 0.2},
          {section: shape.rear, line: 'うしろと同じ', first: 0.2}
        ],
        give: section => {
          previewShape(p.id, withSection(shape, i, section));
          const {w, h, n} = now();
          return {w, h, n};
        }
      }).map(h => (h.mark === 'ring' ? {...h, shiftTap: edgeOff} : h)),
      {
        key: key + ' knob',
        mark: 'knob',
        label: '断面をずらす',
        at: middle,
        grab: from => {
          const facing = sceneCore().camera.getWorldDirection(new T.Vector3()),
            start = onPlane(from.ray, middle, facing);
          if (!start) return null;
          return pull => {
            const by = onPlane(pull.ray, middle, facing)?.sub(start);
            if (!by) return;
            const limit = ATTRACT * pixel(middle),
              [sx, sz] = s.shift ?? [0, 0],
              // On the straight line between the two ends it is drawn to the middle.
              [ex, ez] = (shape.shift ?? [0, 0]).map(v => v * s.at),
              place = (v: number, line: number) =>
                !pull.free && Math.abs(v - line) < limit ? line : round(v, WIDTH, pull);
            previewShape(
              p.id,
              withSection(shape, i, {
                at: s.at + round(by.dot(axis), LENGTH, pull) / barrel,
                shift: [place(sx + by.dot(right), ex), place(sz + by.dot(up), ez)]
              })
            );
            const {at, shift = [0, 0]} = now();
            say(
              'うしろから ' +
                metres(at * barrel) +
                (Math.abs(shift[1] - ez) > 1e-3
                  ? (shift[1] > ez ? ' · 上へ ' : ' · 下へ ') + metres(Math.abs(shift[1] - ez))
                  : '')
            );
          };
        }
      }
    ];
  });
}
/** Where a body mounted on another's side leaves its skin: the radius of the fillet between the two. */
function weldHandles(p: FlightPart, shape: BodyShape): Handle[] {
  const parent = state.parts.find(q => q.id === p.parent);
  if (p.attachment?.mode !== 'surface' || parent?.shape?.kind !== 'body') return [];
  const skin = bodySkin(shape),
    hull = bodySkin(parent.shape),
    turn = partRotation(p),
    {camera} = sceneCore(),
    out = (y: number, a: number) => {
      const v = skin.point(y, a);
      return {v, off: hull.implicit(vesselPointToPart(parent, partPointToVessel(p, v.toArray())))};
    };
  // The crossing that faces the viewer, as near to the middle as the two meet.
  let best: {at: T.Vector3; away: T.Vector3; toward: number} | null = null;
  for (const share of [0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3]) {
    const y = share * shape.length;
    let before = out(y, -Math.PI);
    for (let i = 1; i <= 48; i++) {
      const a = -Math.PI + (i * Math.PI) / 24,
        here = out(y, a);
      if (before.off < 0 !== here.off < 0) {
        const at = partPointToVessel(p, here.v.toArray()),
          own = skin.normal(y, a).applyQuaternion(turn),
          local = vesselPointToPart(parent, at),
          theirs = hull.normal(local.y, hull.theta(local)).applyQuaternion(partRotation(parent)),
          away = own.add(theirs).normalize(),
          toward = away.dot(camera.position.clone().sub(at).normalize());
        if (!best || toward > best.toward) best = {at, away, toward};
      }
      before = here;
    }
    if (best) break;
  }
  if (!best) return [];
  const {at, away} = best,
    radius = weldRadius(shape),
    [, most] = SHAPE_LIMITS.wing.fillet,
    top = Math.min(most, 0.5 * Math.min(shape.front.w, shape.front.h, shape.rear.w, shape.rear.h));
  return [
    {
      key: 'weld',
      mark: 'dot',
      glyph: 'corner',
      label: 'つなぎ目の丸み',
      at: at.clone().addScaledVector(away, 0.6 * radius + 9 * pixel(at)),
      grab: from => {
        const start = along(from.ray, at, away);
        return pull => {
          const by = along(pull.ray, at, away) - start,
            fillet = T.MathUtils.clamp(round(radius + 1.6 * by, WIDTH, pull), 0, top);
          previewShape(p.id, {...shape, fillet});
          say(fillet ? 'つなぎ目の丸み ' + metres(fillet) : '丸みなし');
        };
      },
      doubleTap: () => {
        const {fillet, ...rest} = shape;
        applyShape(p.id, fillet === undefined ? {...rest, fillet: 0} : rest);
        shown = null;
      }
    }
  ];
}

// ── Wings ────────────────────────────────────────────────────────────────────────────────────────
function wingHandles(p: FlightPart, shape: WingShape): Handle[] {
  const skin = wingSkin(shape),
    world = (s: number, x: number) => partPointToVessel(p, skin.point(s, x).toArray()),
    turn = partRotation(p),
    spanwise = new T.Vector3(1, 0, 0).applyQuaternion(turn),
    ahead = new T.Vector3(0, 1, 0).applyQuaternion(turn),
    normal = new T.Vector3(0, 0, 1).applyQuaternion(turn),
    top = new T.Vector3(0, 1, 0),
    root = world(0, 0.5),
    tip = world(1, 0.5),
    {lying} = wingAngles(p),
    handles: Handle[] = [];
  /** Height along the chord direction of a place, from the root's quarter chord. */
  const quarter = world(0, 0.25);
  handles.push({
    key: 'tip',
    mark: 'knob',
    label: '翼を伸ばす・うしろへ流す',
    at: tip,
    grab: from => {
      const {camera} = sceneCore(),
        look = camera.getWorldDirection(new T.Vector3()),
        // Seen edge-on the plane of the wing gives no hold: then the pull is span and dihedral.
        edgeOn = Math.abs(look.dot(normal)) < 0.3 && lying,
        plane = edgeOn ? ahead : normal,
        start = onPlane(from.ray, tip, plane);
      if (!start) return null;
      const off = tip.clone().sub(start);
      return pull => {
        const at = onPlane(pull.ray, tip, plane)?.add(off);
        if (!at) return;
        if (edgeOn) {
          const by = at.sub(root),
            flat = new T.Vector3().crossVectors(top, ahead).normalize(),
            out = Math.sign(spanwise.dot(flat)) || 1,
            angle = round(Math.atan2(by.dot(top), by.dot(flat) * out), ANGLE, pull),
            span = Math.max(0.2, pulledLength(by.length(), shape.span, tip, pull)),
            now = wingAngles(p).dihedral,
            level = Math.abs(angle) < 1.2 * ANGLE[0] && !pull.free ? 0 : angle;
          previewShape(p.id, {...shape, span}, {turn: {dihedral: level - now}});
          say(metres(span) + timesWords(span, shape.span) + ' · 上反角 ' + degrees(level));
          return;
        }
        const by = at.clone().sub(quarter),
          span = Math.max(0.2, pulledLength(at.clone().sub(root).dot(spanwise), shape.span, tip, pull)),
          // The knob stands at the middle of the tip chord, a quarter chord behind the line that is swept.
          back = -(by.dot(ahead) + 0.25 * shape.tip),
          free: WingShape = {...shape, span, sweep: Math.atan2(back, span)},
          lead = leadOf(free),
          even = round(lead, ANGLE, pull),
          // Level edges attract: the leading or the trailing edge square to the flight.
          trailing = Math.atan(Math.tan(free.sweep) - (0.75 * (shape.root - shape.tip)) / span),
          square = !pull.free && (Math.abs(lead) < 0.04 || Math.abs(trailing) < 0.04),
          sweep = square
            ? Math.abs(lead) < Math.abs(trailing)
              ? free.sweep - lead
              : Math.atan((0.75 * (shape.root - shape.tip)) / span)
            : Math.atan(Math.tan(even) - (shape.root - shape.tip) / (4 * span)),
          next = limitWing({...free, sweep});
        previewShape(p.id, next);
        say(
          metres(next.span) + timesWords(next.span, shape.span) + ' · 後退角 ' + degrees(leadOf(next)),
          square
            ? [
                {
                  label: Math.abs(lead) < Math.abs(trailing) ? '前縁がまっすぐ' : '後縁がまっすぐ',
                  from: root,
                  to: at
                }
              ]
            : []
        );
      };
    }
  });
  if (lying)
    handles.push({
      key: 'dihedral',
      mark: 'arrow',
      label: '翼を上へ傾ける（大きさは変わらない）',
      at: tip,
      toward: normal.clone().multiplyScalar(Math.sign(normal.dot(top)) || 1),
      grab: from => {
        const up = normal.clone().multiplyScalar(Math.sign(normal.dot(top)) || 1),
          start = along(from.ray, tip, up),
          now = wingAngles(p).dihedral;
        return pull => {
          const by = Math.atan2(along(pull.ray, tip, up) - start, shape.span),
            angle = round(now + by, ANGLE, pull),
            level = Math.abs(angle) < 1.2 * ANGLE[0] && !pull.free ? 0 : angle;
          previewTurn(p.id, {dihedral: level - now});
          say('上反角 ' + degrees(level));
        };
      }
    });
  // The chords: the edge that is pulled moves, the one opposite stays.
  for (const [key, s, x, label] of [
    ['root front', 0, 0, '付け根の前縁'],
    ['root rear', 0, 1, '付け根の後縁'],
    ['tip front', 1, 0, '先の前縁'],
    ['tip rear', 1, 1, '先の後縁']
  ] as const) {
    const at = world(s, x),
      tang = Math.tan(shape.sweep) * shape.span;
    handles.push({
      key,
      mark: 'dot',
      glyph: x ? 'tail' : 'nose',
      label,
      at,
      grab: from => {
        const start = along(from.ray, at, ahead);
        return pull => {
          const by = along(pull.ray, at, ahead) - start,
            old = s ? shape.tip : shape.root,
            [least, most] = SHAPE_LIMITS.wing.chord,
            chord = T.MathUtils.clamp(round(old + (x ? -by : by), LENGTH, pull), least, most),
            grown = chord - old,
            // How far the quarter chord moves forward when only one edge does.
            shift = x ? -0.25 * grown : 0.75 * grown,
            next = limitWing({
              ...shape,
              ...(s ? {tip: chord} : {root: chord}),
              sweep: Math.atan((tang + (s ? -shift : shift)) / shape.span)
            });
          previewShape(p.id, next, {slide: s ? 0 : (x ? -0.5 : 0.5) * (next.root - shape.root)});
          say((s ? '先の幅 ' : '付け根の幅 ') + metres(s ? next.tip : next.root));
        };
      }
    });
  }
  // The control surfaces, each by the two ends of its hinge.
  for (const cut of shape.cuts)
    for (const side of ['from', 'to'] as const) {
      const at = world(cut[side], 1 - cut.chord);
      handles.push({
        key: cut.key + side,
        mark: 'dot',
        label: ROLE_NAMES[cut.role] + (side === 'from' ? 'の内側' : 'の外側'),
        at,
        grab: from => {
          const start = onPlane(from.ray, at, normal);
          if (!start) return null;
          const off = at.clone().sub(start);
          return pull => {
            const to = onPlane(pull.ray, at, normal)?.add(off);
            if (!to) return;
            const place = wingSkin(shape).locate(
                to.sub(new T.Vector3(...p.p)).applyQuaternion(turn.clone().invert())
              ),
              step = pull.fine || pull.free ? 200 : 50,
              chord = Math.round((1 - place.x) * 100) / 100,
              next = limitCut(shape, {...cut, [side]: Math.round(place.s * step) / step, chord});
            previewShape(p.id, {...shape, cuts: shape.cuts.map(c => (c.key === cut.key ? next : c))});
            say(
              ROLE_NAMES[next.role] +
                ' ' +
                metres((next.to - next.from) * shape.span) +
                ' × ' +
                Math.round(next.chord * 100) +
                '%'
            );
          };
        }
      });
    }
  // The free stretches of the trailing edge: a pull along one draws a new control surface.
  if (shape.cuts.length < SHAPE_LIMITS.cut.count) {
    const edges = [0.02, ...shape.cuts.flatMap(c => [c.from - 0.015, c.to + 0.015]), 0.97];
    for (let i = 0; i < edges.length; i += 2) {
      const [low, high] = [edges[i], edges[i + 1]];
      if (high - low < 0.08) continue;
      handles.push({
        key: 'strip' + i,
        mark: 'strip',
        label: '引いて動翼を描く',
        at: world((low + high) / 2, 1),
        path: [low, (low + high) / 2, high].map(s => world(s, 0.985)),
        grab: from => {
          const place = (pull: Pull) => {
              const on = onPlane(pull.ray, world(0.5, 1), normal);
              return on
                ? T.MathUtils.clamp(
                    wingSkin(shape).locate(
                      on.sub(new T.Vector3(...p.p)).applyQuaternion(turn.clone().invert())
                    ).s,
                    low,
                    high
                  )
                : null;
            },
            start = place(from);
          if (start === null) return null;
          return pull => {
            const now = place(pull);
            if (now === null || Math.abs(now - start) < SHAPE_LIMITS.cut.width) return;
            const cut: Cut = newCut(p, shape, Math.min(start, now), Math.max(start, now));
            previewShape(p.id, {...shape, cuts: [...shape.cuts, cut]});
            say(ROLE_NAMES[cut.role] + ' ' + metres((cut.to - cut.from) * shape.span));
          };
        }
      });
    }
  }
  return handles;
}

// ── The selected part, the pointer and the read-out ─────────────────────────────────────────────────
function shapedSelection(): FlightPart | null {
  if (state.flight || state.atCenter || state.placing || state.mode !== 'select' || painting() || sliding())
    return null;
  const p = state.parts.find(q => q.id === state.selected);
  if (!p?.shape) return null;
  // A control surface is shaped in its wing.
  return p.shape.kind === 'cut'
    ? (state.parts.find(q => q.id === p.parent && q.shape?.kind === 'wing') ?? null)
    : p;
}
/** What a tap has brought out on a touch screen: the finer handles of a body's end, or of a wing's tip. */
let opened: string | null = null;
const touchUi = () => document.body.classList.contains('touch');
/** A handle whose grip, tapped, brings out the finer ones of its end, or puts them away. */
const opens = (h: Handle, what: string): Handle => ({
  ...h,
  tap: () => {
    opened = opened === what ? null : what;
    shown = null;
  }
});
/** The handles of a wing for a finger: its plan, the chord of a tapped tip, or the control surface that is selected. */
function wingGrips(shape: WingShape, all: Handle[]): Handle[] {
  const picked = state.parts.find(q => q.id === state.selected)?.shape,
    ends = (key: string) => [key + 'from', key + 'to'];
  if (picked?.kind === 'cut') return all.filter(h => ends(picked.key).includes(h.key));
  const cuts = shape.cuts.flatMap(c => ends(c.key)),
    plan = all.filter(h => !cuts.includes(h.key));
  return opened === 'tip'
    ? plan.filter(h => !h.key.startsWith('root')).map(h => (h.key === 'tip' ? opens(h, 'tip') : h))
    : plan.filter(h => !h.key.startsWith('tip ')).map(h => (h.key === 'tip' ? opens(h, 'tip') : h));
}
/** Of a body its lengths and sizes; a section whose size was tapped has the picture to itself, with all it can do. */
function stackGrips(all: Handle[]): Handle[] {
  const end = opened && all.some(h => h.key === opened + ' ring') ? opened : null,
    few = end
      ? all.filter(h => h.key.startsWith(end + ' '))
      : all.filter(h => /arrow|ring|inset|weld|plus/.test(h.key));
  return few.map(h => (h.mark === 'ring' && !h.idle ? opens(h, h.key.split(' ')[0]) : h));
}
/** What a finger gets of a part's handles: few enough to be told apart, and the way to its window. */
function forFingers(p: FlightPart, all: Handle[]): Handle[] {
  const few =
    p.shape?.kind === 'wing' ? wingGrips(p.shape, all) : p.shape?.kind === 'cover' ? all : stackGrips(all);
  if (!few.length) return few;
  const foot = few.reduce((low, h) => (toScreen(h.at).y > toScreen(low.at).y ? h : low));
  return [
    ...few,
    {
      key: 'window',
      mark: 'more',
      label: '数値と設定',
      at: foot.at,
      tap: () => hooks.partWindow(p.id),
      grab: () => () => {}
    }
  ];
}
let pulling: {
    handle: Handle;
    pointer: number;
    move: (pull: Pull) => void;
    last: PointerEvent;
    /** Where it was pressed; null once the pointer has gone from there. */
    pressed: {x: number; y: number} | null;
    /** Where a finger began to pull, and what share of its way counts. */
    grabbed?: {x: number; y: number; gain: number};
  } | null = null,
  /** The part that `opened` is about. */
  openedOn = '',
  shown: {parts: readonly FlightPart[]; id: string; view: string} | null = null,
  current: Handle[] = [],
  tag: HTMLElement | null = null;
/** Draws the handles where the part and the view have them this frame. */
export function updateShapeHandles(): void {
  const p = shapedSelection();
  if (!p?.shape) {
    // (Whether anything is drawn is asked of the drawing itself: `shown` is also empty when the marks are only to be drawn anew,
    // and a part put away in that very moment left its marks standing in the hall, and in the flight after it.)
    shown = null;
    offered = null;
    current = [];
    drawHandles(current);
    hoverHandle('');
    hideReadout();
    // Without a body there is no outline: the mode ends, and does not stay lit with nothing to pull.
    if (outlining() && !pulling) outlineMode(true);
    showHint(null);
    return;
  }
  const {camera, canvas} = sceneCore(),
    view =
      document.body.className +
      camera.matrixWorld.elements.join() +
      camera.projectionMatrix.elements.join() +
      canvas.clientWidth +
      'x' +
      canvas.clientHeight;
  if (shown && shown.parts === state.parts && shown.id === p.id && shown.view === view) return;
  if (p.id !== openedOn) {
    openedOn = p.id;
    opened = null;
  }
  // (With the view too: the fillet's and the "+" stand where they face the viewer.)
  if (outlining() && p.shape.kind !== 'body') outlineMode(true);
  current = outlining()
    ? [
        ...outlineHandles(p, {pixel, along, say}),
        ...rowPlus(p),
        // (Its length as well: one looks for it here.)
        ...(p.shape.kind === 'body' ? stackHandles(p, p.shape).filter(h => h.key.endsWith(' arrow')) : [])
      ]
    : p.shape.kind === 'body' || p.shape.kind === 'shell'
      ? stackHandles(p, p.shape)
      : p.shape.kind === 'wing'
        ? wingHandles(p, p.shape)
        : p.shape.kind === 'cover'
          ? coverHandles(p, p.shape)
          : [];
  shown = {parts: state.parts, id: p.id, view};
  // While one is pulled the others stand aside.
  if (pulling) {
    const {key} = pulling.handle;
    drawHandles(current.filter(h => h.key === key || h.mark === 'ring' || h.key.startsWith('line ')));
  } else if (touchUi())
    // With its window open the sliders do it all, and the picture shows the part.
    drawHandles(document.body.classList.contains('sheet-open') ? [] : forFingers(p, current), gripRoom());
  else drawHandles(current);
  // Choosing a part is not yet wanting another shape of it: the marks stand back until one is reached for.
  quietHandles(state.mode === 'select' && !outlining() && !pulling);
  showHint(quiet() ? null : p);
}
/** The free part of the picture, in its own pixels. */
function gripRoom(): Room {
  const {canvas, viewport} = sceneCore(),
    // (With a window open the whole picture is pushed aside.)
    r = canvas.getBoundingClientRect(),
    v = viewport.getBoundingClientRect(),
    {left, right, top, bottom} = freeView(),
    // What stands over the picture on the right: the stages, and a window that slides in.
    over = [
      ...document.querySelectorAll('#stageDock, body.touch .floatingWindow, body.touch .stepOffer')
    ].map(e => ({box: e.getBoundingClientRect(), row: e.classList.contains('stepOffer')})),
    room = {
      left: v.left + left - r.left,
      top: v.top + top - r.top,
      right: v.right - right - r.left,
      bottom: v.bottom - bottom - r.top
    };
  for (const {box: o, row} of over) {
    if (!o.width || !o.height) continue;
    if (!row && o.width < 0.6 * innerWidth) room.right = Math.min(room.right, o.left - r.left);
    else room.bottom = Math.min(room.bottom, o.top - r.top);
  }
  return room;
}
const raycaster = new T.Raycaster();
/** Metres of the scene a finger may move by a pixel: seen from farther off, a pull is slowed down to that. */
const FINGER_PIXEL = 0.02;
function pullOf(e: PointerEvent): Pull {
  const {canvas, camera} = sceneCore(),
    r = canvas.getBoundingClientRect(),
    from = pulling?.grabbed,
    slow = (v: number, start: number | undefined) =>
      from && start !== undefined ? start + (v - start) * from.gain : v,
    x = slow(e.clientX, from?.x) - r.left,
    y = slow(e.clientY, from?.y) - r.top;
  raycaster.setFromCamera(new T.Vector2((x / r.width) * 2 - 1, 1 - (y / r.height) * 2), camera);
  return {x, y, free: e.altKey, fine: e.shiftKey, wide: e.ctrlKey || e.metaKey, ray: raycaster.ray.clone()};
}
const tonnes = (kg: number) => (kg >= 1000 ? (kg / 1000).toFixed(2) + ' t' : Math.round(kg) + ' kg'),
  deltaV = (parts: readonly FlightPart[]) =>
    stagePerformance(parts, undefined, null, {rocketOnly: true}).reduce((sum, s) => sum + s.dv, 0);
let baseDeltaV: number | null = null,
  baseStability = '',
  /** Puts the marks of the centres back as they were before a wing was pulled. */
  hideCentres: (() => void) | null = null;
/** While a wing is pulled the centre of mass and the centre of the air's push show, and move with it. */
function showCentres() {
  const {comMarker, aeroMarker} = editorMarkers(),
    was = [comMarker.visible, aeroMarker.visible];
  baseStability = stabilityFigure()?.value ?? '';
  if (!baseStability) return;
  comMarker.visible = aeroMarker.visible = true;
  hideCentres = () => {
    [comMarker.visible, aeroMarker.visible] = was;
    hideCentres = null;
  };
}
const HINTED = storageKey('shape-hint');
/** Until the first pull a line beside the marks says what they are for; then never again. */
let hint: HTMLElement | null | undefined;
function showHint(p: FlightPart | null) {
  if (hint === undefined) {
    hint = null;
    try {
      if (!localStorage.getItem(HINTED)) {
        hint = document.createElement('div');
        hint.id = 'shapeHint';
        hint.setAttribute('role', 'status');
        sceneCore().viewport.append(hint);
      }
    } catch {
      // Without a store it would come back at every visit: better not at all.
    }
  }
  if (!hint) return;
  const mark = p && !pulling && current.find(h => /arrow$|^tip$/.test(h.key)),
    s = mark && toScreen(mark.at);
  hint.hidden = !s || document.body.classList.contains('sheet-open');
  if (!s) return;
  hint.textContent = touchUi() ? 'この印を指で引くと、形が変わります' : 'この印を引くと、形が変わります';
  const {left, right} = gripRoom(),
    x = T.MathUtils.clamp(
      s.x - hint.offsetWidth / 2,
      left + 6,
      Math.max(left + 6, right - hint.offsetWidth - 6)
    );
  hint.style.transform = `translate(${Math.round(x)}px,${Math.round(s.y - (touchUi() ? 96 : 64))}px)`;
}
function hintDone() {
  if (!hint) return;
  hint.remove();
  hint = null;
  try {
    localStorage.setItem(HINTED, '1');
  } catch {
    // Kept for this visit.
  }
}
/** What the pull has reached: the measure, the part's mass and fuel, and what it does to the craft's Δv. */
function readout(e: PointerEvent, extra = words) {
  if (!tag) {
    tag = document.createElement('div');
    tag.id = 'shapeReadout';
    sceneCore().viewport.append(tag);
  }
  const p = shapedSelection(),
    r = sceneCore().viewport.getBoundingClientRect();
  let text = extra;
  if (p && pulling) {
    const d = spec(p),
      now = deltaV(state.parts);
    baseDeltaV ??= deltaV(editBase());
    text += '\n' + tonnes(d.mass + (d.fuel ?? 0)) + (d.fuel ? ' · 燃料 ' + tonnes(d.fuel) : '');
    if (Math.abs(now - baseDeltaV) >= 1)
      text += ' · Δv ' + (now > baseDeltaV ? '+' : '−') + Math.round(Math.abs(now - baseDeltaV)) + ' m/s';
    const figure = hideCentres && stabilityFigure();
    if (figure)
      text +=
        '\n' +
        figure.name +
        ' ' +
        (figure.value === baseStability ? '' : baseStability + ' → ') +
        figure.value;
  }
  tag.textContent = text;
  tag.hidden = !text;
  // Beside a mouse pointer; over a finger, which hides what is under it, or beside it where there is no room above.
  const over = e.pointerType === 'touch',
    above = e.clientY - r.top - tag.offsetHeight - 56,
    high = over ? freeView().top + 4 : 4,
    side = over ? sceneCore().canvas.getBoundingClientRect().left - r.left + gripRoom().right : r.width,
    aside = over && above < high,
    px = e.clientX - r.left,
    away = px > r.width / 2 ? -tag.offsetWidth - 48 : 48,
    x = T.MathUtils.clamp(
      px + (aside ? away : over ? -tag.offsetWidth / 2 : 20),
      4,
      side - tag.offsetWidth - 4
    ),
    y = Math.max(high, over ? above : e.clientY - r.top + 20);
  tag.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
}
const hideReadout = () => {
  if (tag) tag.hidden = true;
};
function letGo() {
  pullDone();
  pulling = null;
  baseDeltaV = null;
  hideCentres?.();
  words = '';
  marks = [];
  shown = null;
  hideGuides();
  hideReadout();
  sceneCore().canvas.classList.remove('shaping');
}
/** The outline of the whole row (key O): in, to its other side; Escape leaves it. */
export function toggleOutline(off = false): boolean {
  const was = outlining();
  outlineMode(off);
  shown = null;
  return was;
}
/** Escape in the middle of a pull puts the part back. */
export function cancelPull(): boolean {
  if (!pulling && !editingShape()) return false;
  letGo();
  return cancelShape();
}
/** Whether the pointer is on a handle: the press is the handle's, not the view's or the part's. */
export const onShapeHandle = (e: PointerEvent): boolean => !!shapedSelection() && !!handleAt(e);
export function wireShapeHandles(): void {
  const {canvas} = sceneCore();
  // Before the view's controls, the gizmo and the placement, which would take the press for themselves.
  canvas.addEventListener(
    'pointerdown',
    e => {
      if (e.button !== 0 || pulling || !shapedSelection()) return;
      const handle = handleAt(e),
        move = handle?.grab(pullOf(e));
      if (!handle || !move) return;
      e.stopImmediatePropagation();
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('shaping');
      pulling = {handle, pointer: e.pointerId, move, last: e, pressed: {x: e.clientX, y: e.clientY}};
      if (e.pointerType === 'touch') readout(e, handle.label);
      if (shapedSelection()?.shape?.kind === 'wing') showCentres();
      hoverHandle(handle.key);
    },
    true
  );
  /** So far (px) from a knob its name is said. */
  const NEAR = 28;
  /** Two taps on one handle within this time (ms) are a double one. */
  const DOUBLE = 380;
  let lastTap = {key: '', at: -Infinity};
  let due = 0;
  const step = () => {
    due = 0;
    if (!pulling) return;
    pulling.move(pullOf(pulling.last));
    showGuides(marks, pulling.last);
    readout(pulling.last);
  };
  canvas.addEventListener(
    'pointermove',
    e => {
      if (!pulling) {
        if (e.buttons || e.pointerType === 'touch' || !shapedSelection()) return;
        const handle = handleAt(e);
        if (handle?.key !== 'plus') offerSection(e);
        if ((handle?.key === 'plus') !== (hoveredHandle() === 'plus')) shown = null;
        hoverHandle(handle?.key ?? '');
        canvas.style.cursor = handle ? 'grab' : '';
        // (Beside one its name is said already: there are several, and they do different things.)
        const word = (handle ?? handleAt(e, NEAR))?.label;
        if (word) readout(e, word);
        else hideReadout();
        return;
      }
      if (e.pointerId !== pulling.pointer) return;
      e.stopImmediatePropagation();
      pulling.last = e;
      // A finger trembles before it pulls.
      if (pulling.pressed && e.pointerType === 'touch') {
        if (Math.hypot(e.clientX - pulling.pressed.x, e.clientY - pulling.pressed.y) < SLOP) return;
        // From here on it pulls, without a jump over the way it has come.
        const move = pulling.handle.grab(pullOf(e));
        if (move) pulling.move = move;
        const gain = T.MathUtils.clamp(FINGER_PIXEL / pixel(pulling.handle.at), 0.35, 1);
        pulling.grabbed = {x: e.clientX, y: e.clientY, gain};
      }
      pulling.pressed = null;
      // At most one step a frame, whatever the mouse reports.
      due ||= requestAnimationFrame(step);
    },
    true
  );
  // With Ctrl held the wheel says how far a pull on the outline takes the rest along; the view stays where it is.
  canvas.addEventListener(
    'wheel',
    e => {
      if (!pulling || !outlining()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.ctrlKey && !e.metaKey) return;
      widenPull(-Math.sign(e.deltaY));
      due ||= requestAnimationFrame(step);
    },
    {capture: true, passive: false}
  );
  for (const type of ['pointerup', 'pointercancel'] as const)
    canvas.addEventListener(
      type,
      e => {
        if (!pulling || e.pointerId !== pulling.pointer) return;
        e.stopImmediatePropagation();
        cancelAnimationFrame(due);
        due = 0;
        const {pressed, handle} = pulling;
        if (type === 'pointerup' && pressed) {
          // Not pulled at all: a tap.
          letGo();
          const again = lastTap.key === handle.key && e.timeStamp - lastTap.at < DOUBLE;
          lastTap = {key: handle.key, at: again ? -Infinity : e.timeStamp};
          if (again && handle.doubleTap) handle.doubleTap();
          else if (e.shiftKey && handle.shiftTap) handle.shiftTap();
          else if (
            e.pointerType === 'touch' ||
            handle.mark === 'plus' ||
            handle.mark === 'link' ||
            handle.mark === 'strip'
          )
            handle.tap?.();
          return;
        }
        if (type === 'pointerup') {
          pulling.last = e;
          step();
          letGo();
          const before = editBase();
          commitShape();
          if (state.parts !== before) handle.kept?.(before);
          hintDone();
        } else cancelPull();
      },
      true
    );
  onShapeEdit(() => {
    const {highlight} = selectionOverlays();
    if (highlight.visible) highlight.update();
  });
}
