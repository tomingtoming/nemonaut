// Route planning for the runway return. Coordinates are metres in a local horizontal plane;
// heading is radians counterclockwise from +x. No flight state is modified.
export interface RoutePoint {
  x: number;
  y: number;
}
export interface RoutePose extends RoutePoint {
  heading: number;
}
export interface RouteArc {
  type: 'arc';
  center: RoutePoint;
  angle: number;
  sign: number;
  radius: number;
  sweep: number;
  length: number;
}
export interface RouteLine {
  type: 'line';
  start: RoutePoint;
  heading: number;
  length: number;
}
export type RouteSegment = RouteArc | RouteLine;
export interface ReturnRoute {
  segments: RouteSegment[];
  length: number;
  radius: number;
  loops: number;
  family: string;
}
export interface RouteSample extends RoutePose {
  curvature: number;
}
const TAU = 2 * Math.PI;
const mod = (a: number): number => ((a % TAU) + TAU) % TAU;
const left = (v: RoutePoint): RoutePoint => ({x: -v.y, y: v.x});
const add = (a: RoutePoint, b: RoutePoint, k = 1): RoutePoint => ({x: a.x + k * b.x, y: a.y + k * b.y});
const dot = (a: RoutePoint, b: RoutePoint): number => a.x * b.x + a.y * b.y;
const unit = (a: number): RoutePoint => ({x: Math.cos(a), y: Math.sin(a)});
function circle(p: RoutePose, sign: number, radius: number): RoutePoint {
  return add(p, left(unit(p.heading)), sign * radius);
}
function arc(
  center: RoutePoint,
  start: RoutePoint,
  end: RoutePoint,
  sign: number,
  radius: number,
  loops = 0
): RouteArc {
  const angle = Math.atan2(start.y - center.y, start.x - center.x);
  const sweep = mod(sign * (Math.atan2(end.y - center.y, end.x - center.x) - angle)) + loops * TAU;
  return {type: 'arc', center, angle, sign, radius, sweep, length: sweep * radius};
}
export function routePoint(route: Pick<ReturnRoute, 'segments' | 'length'>, distance: number): RouteSample {
  if (!Number.isFinite(distance)) throw new RangeError('Non-finite route distance');
  let d = Math.max(0, Math.min(route.length, distance));
  for (let i = 0; i < route.segments.length; i++) {
    const s = route.segments[i];
    if (d > s.length && i < route.segments.length - 1) {
      d -= s.length;
      continue;
    }
    if (s.type === 'line') return {...add(s.start, unit(s.heading), d), heading: s.heading, curvature: 0};
    const angle = s.angle + (s.sign * d) / s.radius;
    return {
      ...add(s.center, unit(angle), s.radius),
      heading: angle + (s.sign * Math.PI) / 2,
      curvature: s.sign / s.radius
    };
  }
  throw new Error('Empty route');
}
// Four circle-straight-circle families. This is not a global shortest-path
// solver (three-arc paths are omitted), terrain avoidance, or a flyability proof. The turn at the goal may be
// tighter than the one at the start (`goalRadius`): a craft that arrives slower turns tighter.
export function planReturnRoute(
  start: RoutePose,
  goal: RoutePose,
  {
    radius,
    goalRadius = radius,
    minLength = 0
  }: {radius?: number; goalRadius?: number; minLength?: number} = {}
): ReturnRoute {
  if (
    ![
      start?.x,
      start?.y,
      start?.heading,
      goal?.x,
      goal?.y,
      goal?.heading,
      radius,
      goalRadius,
      minLength
    ].every(Number.isFinite) ||
    radius === undefined ||
    radius <= 0 ||
    goalRadius === undefined ||
    goalRadius <= 0 ||
    minLength < 0
  )
    throw new RangeError('Finite poses, positive radius and nonnegative minimum length required');
  const candidates: ReturnRoute[] = [];
  for (const first of [-1, 1])
    for (const last of [-1, 1]) {
      const c1 = circle(start, first, radius),
        c2 = circle(goal, last, goalRadius),
        delta = add(c2, c1, -1);
      const distance = Math.hypot(delta.x, delta.y),
        k = first === last ? 1 : -1;
      if (distance < 1e-8) continue;
      const projection = (radius - k * goalRadius) / distance;
      if (Math.abs(projection) > 1) continue;
      const along = {x: delta.x / distance, y: delta.y / distance},
        normal = left(along);
      for (const side of [-1, 1]) {
        const n = add(
          {x: projection * along.x, y: projection * along.y},
          normal,
          side * Math.sqrt(Math.max(0, 1 - projection ** 2))
        );
        const tangent = left(n),
          direction = {x: first * tangent.x, y: first * tangent.y};
        const p1 = add(c1, n, radius),
          p2 = add(c2, n, k * goalRadius),
          line = add(p2, p1, -1);
        if (dot(line, direction) < -1e-7) continue;
        const segments: [RouteArc, RouteLine, RouteArc] = [
          arc(c1, start, p1, first, radius),
          {
            type: 'line',
            start: p1,
            heading: Math.atan2(direction.y, direction.x),
            length: Math.hypot(line.x, line.y)
          },
          arc(c2, p2, goal, last, goalRadius)
        ];
        let length = segments.reduce((sum, s) => sum + s.length, 0);
        const loops = Math.max(0, Math.ceil((minLength - length) / (TAU * radius)));
        segments[0].sweep += loops * TAU;
        segments[0].length += loops * TAU * radius;
        length += loops * TAU * radius;
        candidates.push({
          segments,
          length,
          radius,
          loops,
          family: `${first > 0 ? 'L' : 'R'}S${last > 0 ? 'L' : 'R'}`
        });
      }
    }
  if (!candidates.length) throw new RangeError('Degenerate circle geometry');
  return candidates.sort((a, b) => a.length - b.length)[0];
}
/** The same way with a straight run of `lead` metres before it, from a pose that far back. */
export const withLead = (route: ReturnRoute, from: RoutePose, lead: number): ReturnRoute => ({
  ...route,
  length: route.length + lead,
  segments: [
    {type: 'line', start: {x: from.x, y: from.y}, heading: from.heading, length: lead},
    ...route.segments
  ]
});
