import {spec} from './catalog.js';
import {DOCK_LIMITS, type DockingStatus} from './docking.js';
import {floatingWindow} from './floating-window.js';
import {element, closest} from './dom.js';
import {portSide} from './port-scope.js';
import {formatDistance} from './orbit-readout.js';
/** Distance (m) between the ports inside which their alignment is worth reading. */
export const PORT_NEAR = 1000;
type DockLimitKey = keyof typeof DOCK_LIMITS;
export interface DockingReading {
  key: DockLimitKey;
  unit: string;
  factor: number;
  digits: number;
  row: HTMLTableRowElement;
  value: HTMLTableCellElement;
}
export interface DockingWindow {
  update(): void;
  close(): void;
  readings(
    guide: import('./port-navigation.js').PortGuidance | null | undefined,
    status: DockingStatus | null | undefined,
    /** How the pilot stands to the port (port-scope.ts). */
    roll?: number
  ): void;
}

// Move the live controls, preserving selection, handlers and the docking latch.
export function mountDockingWindow(
  getFlight: () => import('./core.js').Flight | null | undefined
): DockingWindow {
  const button = document.createElement('button');
  button.id = 'openDocking';
  button.textContent = 'ドッキング';
  button.setAttribute('aria-expanded', 'false');
  document.body.append(button);
  const panel = element(document, '#dockingPanel', 'details');
  const resource = document.createElement('p');
  resource.id = 'dockRcsResource';
  resource.className = 'muted';
  closest(element(document, '#portPower', 'select'), 'label', 'label').after(resource);
  let open = false;
  const close = () => {
    open = false;
    update();
  };
  const view = floatingWindow(document.body, {
    title: 'ドッキング',
    x: innerWidth - 300,
    y: 108,
    onClose: close
  });
  view.element.classList.add('dockingWindow');
  view.element.hidden = true;
  view.content.append(panel);
  panel.open = true;
  const help = document.createElement('details'),
    summary = document.createElement('summary');
  summary.textContent = '操作';
  help.append(summary);
  for (const small of [...panel.querySelectorAll('small:not([id])')]) help.append(small);
  panel.append(help);
  const axes = document.createElement('table');
  axes.className = 'portAxes';
  axes.setAttribute('aria-label', '目標ポート基準の横ずれと速度');
  axes.innerHTML =
    '<thead><tr><th></th><th>ずれ m</th><th>速度 m/s</th></tr></thead><tbody><tr><th>右＋</th><td></td><td></td></tr><tr><th>上＋</th><td></td><td></td></tr></tbody>';
  element(document, '#portReadings', 'small').after(axes);
  // Far from the target the port figures say nothing: one line says when they come.
  const far = document.createElement('p');
  far.className = 'muted';
  far.textContent = 'ずれ・面角度・結合条件は、ポートまで ' + formatDistance(PORT_NEAR) + ' 以内で表示します';
  far.hidden = true;
  axes.after(far);
  const cells = axes.querySelectorAll('td');
  const conditions = document.createElement('table');
  conditions.className = 'dockConditions';
  conditions.setAttribute('aria-label', '結合条件');
  const criteria: [DockLimitKey, string, string, number, number][] = [
    ['distance', '面間', 'm', 1, 2],
    ['angle', '面角度', '°', 180 / Math.PI, 1],
    ['speed', '相対速度', 'm/s', 1, 2],
    ['angularSpeed', '相対回転', '°/s', 180 / Math.PI, 1]
  ];
  const readings = criteria.map(([key, label, unit, factor, digits]): DockingReading => {
    const row = document.createElement('tr'),
      name = document.createElement('th'),
      value = document.createElement('td');
    name.textContent = label;
    row.append(name, value);
    conditions.append(row);
    return {key, unit, factor, digits, row, value};
  });
  axes.after(conditions);
  function update() {
    const flight = getFlight(),
      active = !!flight;
    if (flight) {
      const blocks = flight.parts.filter(p => spec(p).monoprop),
        capacity = blocks.reduce((n, p) => n + (spec(p).monoprop ?? 0), 0),
        remaining = blocks.reduce((n, p) => n + (flight.fuel.get(p.id) || 0), 0),
        available = blocks.some(p => p.fuelEnabled !== false && (flight.fuel.get(p.id) || 0) > 0);
      const state = !capacity
        ? '未搭載'
        : remaining <= 0
          ? '燃料切れ'
          : !available
            ? '供給OFF'
            : !flight.rcsEnabled
              ? 'OFF'
              : remaining / capacity < 0.1
                ? '残量少'
                : 'ON';
      resource.textContent = 'RCS ' + state + ' · ' + remaining.toFixed(2) + ' / ' + capacity + ' kg';
      resource.style.color = !available || remaining / capacity < 0.1 ? 'var(--orange)' : '';
    }
    if (!active) open = false;
    button.disabled = !active;
    button.setAttribute('aria-expanded', String(open));
    const mapOpen = !element(document, '#orbitOverlay', 'section').hidden;
    button.hidden = mapOpen;
    view.element.hidden = !active || !open || mapOpen;
    if (active && open && !mapOpen) view.clamp();
  }
  button.onclick = () => {
    open = !open;
    button.blur();
    update();
    if (open) {
      view.front();
      view.clamp();
    }
  };
  return {
    update,
    close,
    readings(guide, status, roll = 0) {
      const near = (status?.distance ?? 0) <= PORT_NEAR;
      far.hidden = !guide || near;
      element(document, '#portCrosshair', 'canvas').hidden = !near;
      conditions.hidden = !Number.isFinite(status?.distance) || !near;
      if (!conditions.hidden)
        for (const r of readings) {
          const value = status?.[r.key] ?? NaN,
            pass = value <= DOCK_LIMITS[r.key];
          r.value.textContent =
            (pass ? '✓ ' : '') +
            (value * r.factor).toFixed(r.digits) +
            ' / ' +
            (DOCK_LIMITS[r.key] * r.factor).toFixed(r.digits) +
            ' ' +
            r.unit;
          r.row.classList.toggle('satisfied', pass);
        }
      axes.hidden = !guide || !near;
      if (!guide || !near) return;
      const side = portSide(guide, roll);
      [side.offset, side.rate, side.up, side.climb].forEach((v, i) => {
        cells[i].textContent = (v >= 0 ? '+' : '') + v.toFixed(3);
      });
    }
  };
}
