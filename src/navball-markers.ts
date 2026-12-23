// The direction marks of the navball, drawn the same on the ball and on the SAS buttons (which so serve as
// its legend). Shapes and colours follow KSP: prograde yellow-green, normal purple, radial cyan, maneuver
// blue, target pink; the opposite of a pair is the same colour with a crossed or inverted shape.
export type MarkerKind =
  | 'prograde'
  | 'retrograde'
  | 'radial'
  | 'antiradial'
  | 'normal'
  | 'antinormal'
  | 'maneuver'
  | 'target'
  | 'antitarget'
  | 'relativeRetrograde'
  | 'dock';
export const MARKER_COLORS: Record<MarkerKind, string> = {
  prograde: '#d4f54a',
  retrograde: '#d4f54a',
  radial: '#5fe6f5',
  antiradial: '#5fe6f5',
  normal: '#cf8bff',
  antinormal: '#cf8bff',
  maneuver: '#4aa8ff',
  target: '#ff6ec4',
  antitarget: '#ff6ec4',
  relativeRetrograde: '#ff6ec4',
  dock: '#ff6ec4'
};
/** The tooltip of the navball: what each mark and line on it is. */
export const NAVBALL_LEGEND = [
  'ナビボールの印（SASボタンの絵と同じ）',
  '橙の線：機首の向き',
  '橙のひし形：SASが保とうとしている向き（機首からずれているときと、方位・仰角を数字で決めたとき）',
  '黄緑：順行（丸）・逆行（丸に×）。左の速度計と同じ基準（目標相対なら目標に対する速度）',
  '紫の三角：軌道面＋（上向き）・軌道面−（下向き）',
  '水色：天頂（外向き）・天底（内向き）',
  '青：マニューバの方向。ここへ機首を向けて噴射',
  '桃：目標・目標の反対側',
  '縁の矢印：青・桃・橙の印が裏側にあるとき、そちらへ回す'
].join('\n');
const TAU = Math.PI * 2;
/** One mark centred on x, y; `r` is the radius of its ring. A dark edge keeps it legible on sky and ground. */
export function drawMarker(
  ctx: CanvasRenderingContext2D,
  kind: MarkerKind,
  x: number,
  y: number,
  r: number
): void {
  const color = MARKER_COLORS[kind],
    line = Math.max(1.5, r * 0.22);
  const spokes = (...angles: number[]) => {
    for (const a of angles) {
      ctx.moveTo(x + r * Math.cos(a), y - r * Math.sin(a));
      ctx.lineTo(x + r * 1.55 * Math.cos(a), y - r * 1.55 * Math.sin(a));
    }
  };
  const ring = (radius = r) => {
    ctx.moveTo(x + radius, y);
    ctx.arc(x, y, radius, 0, TAU);
  };
  const cross = (d: number) => {
    ctx.moveTo(x - d, y - d);
    ctx.lineTo(x + d, y + d);
    ctx.moveTo(x + d, y - d);
    ctx.lineTo(x - d, y + d);
  };
  const triangle = (up: 1 | -1) => {
    ctx.moveTo(x, y - up * r * 1.25);
    ctx.lineTo(x + r * 1.2, y + up * r * 0.85);
    ctx.lineTo(x - r * 1.2, y + up * r * 0.85);
    ctx.closePath();
  };
  let dot = 0;
  ctx.beginPath();
  if (kind === 'prograde') {
    ring();
    spokes(0, Math.PI / 2, Math.PI);
    dot = r * 0.24;
  } else if (kind === 'retrograde') {
    ring();
    cross(r * 0.68);
    spokes(Math.PI / 2, Math.PI * 1.17, Math.PI * 1.83);
  } else if (kind === 'normal') {
    triangle(1);
    dot = r * 0.24;
  } else if (kind === 'antinormal') {
    triangle(-1);
    dot = r * 0.24;
  } else if (kind === 'radial') {
    // Pointing out of the orbit: ticks outside the ring; into it: ticks inside.
    ring();
    spokes(Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75);
  } else if (kind === 'antiradial') {
    ring();
    for (const a of [0.25, 0.75, 1.25, 1.75].map(v => v * Math.PI)) {
      ctx.moveTo(x + r * Math.cos(a), y - r * Math.sin(a));
      ctx.lineTo(x + r * 0.35 * Math.cos(a), y - r * 0.35 * Math.sin(a));
    }
  } else if (kind === 'maneuver') {
    ring();
    spokes(Math.PI / 2, Math.PI * 1.17, Math.PI * 1.83);
    dot = r * 0.45;
  } else if (kind === 'target') {
    // A ring open in four places with a dot, as a gun sight.
    for (const a of [0.1, 0.6, 1.1, 1.6].map(v => v * Math.PI)) {
      ctx.moveTo(x + r * 1.2 * Math.cos(a), y + r * 1.2 * Math.sin(a));
      ctx.arc(x, y, r * 1.2, a, a + Math.PI * 0.3);
    }
    dot = r * 0.32;
  } else if (kind === 'antitarget') spokesFromCentre();
  else if (kind === 'relativeRetrograde') {
    ring();
    cross(r * 0.68);
  } else {
    ctx.rect(x - r, y - r, r * 2, r * 2);
    ctx.rect(x - r * 0.4, y - r * 0.4, r * 0.8, r * 0.8);
  }
  function spokesFromCentre() {
    for (const a of [Math.PI / 2, Math.PI * 1.17, Math.PI * 1.83]) {
      ctx.moveTo(x + r * 0.3 * Math.cos(a), y - r * 0.3 * Math.sin(a));
      ctx.lineTo(x + r * 1.35 * Math.cos(a), y - r * 1.35 * Math.sin(a));
    }
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#0a1116d9';
  ctx.lineWidth = line + 2.5;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = line;
  ctx.stroke();
  if (dot) {
    ctx.beginPath();
    ctx.arc(x, y, dot, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
  }
}
/** Where the SAS wants the nose while it holds an attitude: a hollow diamond in the colour of the nose mark. */
export function drawHoldMark(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#0a1116d9';
  ctx.lineWidth = Math.max(3.5, r * 0.6);
  ctx.stroke();
  ctx.strokeStyle = '#ffbf68';
  ctx.lineWidth = Math.max(1.8, r * 0.28);
  ctx.stroke();
}
/** An arrow on the rim of the ball (centre c, radius r) for a mark on its far side: turn this way. */
export function drawRimArrow(
  ctx: CanvasRenderingContext2D,
  kind: MarkerKind | 'hold',
  c: number,
  r: number,
  right: number,
  top: number,
  size: number
): void {
  const length = Math.hypot(right, top),
    dx = length > 1e-3 ? right / length : 0,
    dy = length > 1e-3 ? -top / length : 1,
    tip = r - 2,
    base = tip - size * 1.5;
  ctx.beginPath();
  ctx.moveTo(c + dx * tip, c + dy * tip);
  ctx.lineTo(c + dx * base - dy * size, c + dy * base + dx * size);
  ctx.lineTo(c + dx * base + dy * size, c + dy * base - dx * size);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#0a1116d9';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = kind === 'hold' ? '#ffbf68' : MARKER_COLORS[kind];
  ctx.fill();
}
/** The marks of the SAS buttons; 姿勢保持 has none. */
export const SAS_MARKERS: Record<string, MarkerKind | undefined> = {
  prograde: 'prograde',
  retrograde: 'retrograde',
  radial: 'radial',
  antiradial: 'antiradial',
  normal: 'normal',
  antinormal: 'antinormal',
  maneuver: 'maneuver',
  target: 'target',
  relativeRetrograde: 'relativeRetrograde',
  dock: 'dock'
};
