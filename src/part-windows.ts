import {drawsOf} from './electric-motor.js';
import {generatorOf} from './grain-power.js';
import {partName} from './shape-names.js';
import {selectReference} from './command-frame.js';
import {referenceSelect} from './reference-select.js';
import {cargoReleaseAllowed} from './cargo-access.js';
import {SHUT_IN, wingsShutIn} from './enclosed.js';
import {notify} from './ui-common.js';
import {soundingLines} from './sounding-text.js';
import {observationStatus, observationData, observationSite} from './observation.js';
import {portWindowState, operatePort, guideFromPort, setPortTranslation} from './port-window.js';
import {chuteName, parachuteWaitReason} from './recovery.js';
import {transferTargets, transferCapacity} from './fuel-transfer.js';
import {PARTS, spec} from './catalog.js';
import {canControl} from './fleet.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {
  engineState,
  parachuteActions,
  setParachuteAction,
  partActions,
  setPartAction,
  setPartThrustLimit,
  setPartControlLimit
} from './part-actions.js';
import {element, closest, missing} from './dom.js';
import {operationGroups, setOperationGroups} from './action-groups.js';
import {mountGroupRows, showGroupRow, type GroupRowControl} from './action-group-rows.js';
type Flight = import('./core.js').Flight;
export interface PartWindowPort {
  select: HTMLSelectElement;
  status: HTMLOutputElement;
  dock: HTMLButtonElement;
  undock: HTMLButtonElement;
  target: HTMLButtonElement;
  align: HTMLButtonElement;
  frameLabel: HTMLLabelElement;
  frame: HTMLInputElement;
  signature?: string;
}
export interface PartWindowTransfer {
  select: HTMLSelectElement;
  amount: HTMLInputElement;
  send: HTMLButtonElement;
  receive: HTMLButtonElement;
  status: HTMLDivElement;
  signature?: string;
}
export interface PartWindow extends FloatingWindow {
  reference?: HTMLSelectElement;
  port?: PartWindowPort;
  engine?: {status: HTMLOutputElement; button: HTMLButtonElement};
  decouple?: HTMLButtonElement;
  chute?: {status: HTMLOutputElement; buttons: Map<string, HTMLButtonElement>};
  limit?: HTMLInputElement;
  limitValue?: HTMLSpanElement;
  travel?: HTMLInputElement;
  travelValue?: HTMLSpanElement;
  transfer?: PartWindowTransfer;
  readings?: HTMLOutputElement;
  groups?: Map<string, GroupRowControl>;
}
export interface PartWindows {
  open(id: string, x: number, y: number): void;
  update(): void;
  clear(): void;
}
export type ReplaceFlight = (next: Flight, message?: string) => void;
export function mountPartWindows(
  getFlight: () => Flight | null | undefined,
  beforeAction: () => void,
  highlight: (id: string | null) => void = () => {},
  replaceFlight: ReplaceFlight = () => {}
): PartWindows {
  const host = document.createElement('div');
  host.id = 'partWindows';
  document.body.append(host);
  const windows = new Map<string, PartWindow>();
  let vessel: Flight | null | undefined = null;
  const close = (id: string): void => {
    highlight(null);
    windows.get(id)?.remove();
    windows.delete(id);
  };
  function clear() {
    highlight(null);
    for (const id of windows.keys()) close(id);
    vessel = null;
  }
  function update() {
    const f = getFlight();
    if (f !== vessel) {
      clear();
      return;
    }
    host.hidden = !f || !element(document, '#orbitOverlay', 'section').hidden;
    if (!f) return; // no vessel: open() never registered a window (windows is empty)
    for (const [id, w] of windows) {
      const p = f.parts.find(p => p.id === id);
      if (!p) {
        close(id);
        continue;
      }
      if (w.reference) {
        w.reference.value = String(p.referenceDirection ?? -1);
        w.reference.disabled = !canControl(f);
      }
      const d = spec(p);
      for (const a of partActions(f, id).filter(a => a.key !== 'engine')) {
        const row = element(w.content, '[data-action="' + a.key + '"]', 'input');
        row.checked = a.on;
        row.disabled = !canControl(f);
        const label = closest(row, 'label', 'label');
        label.title = a.globalOff ? '機体全体のスイッチがOFFです' : '';
        label.classList.toggle('globalOff', a.globalOff);
        element(label, 'small', 'small').textContent = a.globalOff ? '機体全体OFF' : '';
      }
      if (w.port) {
        const ui = w.port,
          state = portWindowState(f, id, ui.select.value) ?? missing('ポートの状態'),
          signature = state.targets.map(t => t.id).join('|');
        if (ui.signature !== signature) {
          const chosen =
            ui.signature === undefined && f.dockingPorts?.own === id
              ? f.dockingPorts.target
              : ui.select.value;
          ui.select.replaceChildren();
          const empty = document.createElement('option');
          empty.value = '';
          empty.textContent = '相手ポートを選択';
          ui.select.append(empty);
          for (const t of state.targets) {
            const o = document.createElement('option');
            o.value = t.id;
            o.textContent = t.name;
            ui.select.append(o);
          }
          ui.select.value = state.targets.some(t => t.id === chosen) ? chosen : '';
          ui.signature = signature;
        }
        const current = portWindowState(f, id, ui.select.value) ?? missing('ポートの状態');
        ui.frameLabel.hidden = !!current.partner;
        ui.frame.checked = current.selected && f.portTranslationEnabled;
        ui.frame.disabled = !current.selected || !current.canGuide;
        ui.target.hidden = ui.align.hidden = !!current.partner;
        ui.target.disabled = !current.canGuide || current.selected;
        ui.target.textContent = current.selected ? '目標指定済み' : '目標に指定';
        ui.align.disabled = !current.canGuide;
        ui.align.textContent =
          current.selected && f.sas && f.sasMode === 'dock' ? 'SAS 整列中' : 'SAS ポート整列';
        ui.select.hidden = !!current.partner;
        ui.dock.hidden = !!current.partner;
        ui.undock.hidden = !current.partner;
        ui.dock.disabled = !current.canDock;
        ui.undock.disabled = !current.canUndock;
        const status: import('./docking.js').DockingStatus | null = current.status;
        ui.status.textContent = current.partner
          ? '結合中 · ポート ' + (f.parts.indexOf(current.partner) + 1)
          : status
            ? (status.ready ? '結合可能' : status.reason) +
              (typeof status.distance === 'number' && Number.isFinite(status.distance)
                ? '\n' +
                  status.distance.toFixed(2) +
                  ' m · ' +
                  (status.speed ?? missing('相対速度')).toFixed(2) +
                  ' m/s · ' +
                  (((status.angle ?? missing('面角度')) * 180) / Math.PI).toFixed(1) +
                  '°'
                : '')
            : '未結合';
      }
      if (w.engine) {
        const state = engineState(f, id) ?? missing('エンジンの状態');
        w.engine.status.textContent = state.status;
        w.engine.button.textContent = state.active ? 'エンジン停止' : 'エンジン始動';
        w.engine.button.disabled = !state.enabled;
      }
      if (w.decouple) {
        w.decouple.disabled = !f.canDecouplePart(id);
        w.decouple.title = cargoReleaseAllowed(f.parts, p)
          ? 'このリング以下を分離します。ステージは進めません。'
          : '貨物扉を開いてください';
      }
      if (w.chute) {
        const state = f.chutes.get(id);
        w.chute.status.textContent =
          f.crashed || f.thermal.get(id)?.failed
            ? '機体損傷'
            : ((state ? chuteName(state.status, f.afloat) : undefined) || '不明') +
              (state?.status === 'armed' && parachuteWaitReason(state)
                ? ' · ' + parachuteWaitReason(state)
                : ' · ' + Math.round((state?.fraction || 0) * 100) + '%');
        for (const a of parachuteActions(f, id))
          (w.chute.buttons.get(a.key) ?? missing('パラシュート操作ボタン ' + a.key)).disabled = !a.enabled;
      }
      if (w.limit) {
        w.limit.value = String(Math.round((p.thrustLimit ?? 1) * 100));
        w.limit.disabled = !canControl(f);
        (w.limitValue ?? missing('推力上限の表示')).textContent = w.limit.value + '%';
      }
      if (w.travel) {
        w.travel.value = String((p.controlLimit ?? 1) * Number(w.travel.max));
        w.travel.disabled = !canControl(f);
        (w.travelValue ?? missing('舵角上限の表示')).textContent = Number(w.travel.value).toFixed(1) + '°';
      }
      if (w.transfer) {
        const choices = transferTargets(f, id),
          signature = choices.map(p => p.id).join('|');
        if (w.transfer.signature !== signature) {
          const previous = w.transfer.select.value;
          w.transfer.select.replaceChildren(
            ...choices.map(p => {
              const option = document.createElement('option');
              option.value = p.id;
              option.textContent = partName(p) + ' · ' + (f.parts.indexOf(p) + 1);
              return option;
            })
          );
          if (!choices.length) {
            const option = document.createElement('option');
            option.value = '';
            option.textContent = '同系統のタンクなし';
            w.transfer.select.append(option);
          }
          if (choices.some(p => p.id === previous)) w.transfer.select.value = previous;
          else if (previous && choices.length) {
            const option = document.createElement('option');
            option.value = '';
            option.textContent = '移送相手を選択';
            option.disabled = true;
            w.transfer.select.prepend(option);
            w.transfer.select.value = '';
          }
          w.transfer.signature = signature;
        }
        for (const option of w.transfer.select.options) {
          const tank = choices.find(p => p.id === option.value);
          if (tank) {
            option.textContent =
              f.parts.indexOf(tank) +
              1 +
              ' · ' +
              (f.fuel.get(tank.id) || 0).toFixed(1) +
              ' / ' +
              transferCapacity(tank) +
              ' kg';
            option.title = partName(tank);
          }
        }
        const selected = w.transfer.select.value,
          other = choices.find(p => p.id === selected),
          amount = Number(w.transfer.amount.value),
          valid = Number.isFinite(amount) && amount > 0;
        w.transfer.send.disabled =
          !valid ||
          !other ||
          !((f.fuel.get(id) ?? NaN) > 0) ||
          !((f.fuel.get(other.id) ?? NaN) < transferCapacity(other));
        w.transfer.receive.disabled =
          !valid ||
          !other ||
          !((f.fuel.get(other.id) ?? NaN) > 0) ||
          !((f.fuel.get(id) ?? NaN) < transferCapacity(p));
        w.transfer.select.disabled = !choices.length;
      }
      if (w.groups) for (const [operation, row] of w.groups) showGroupRow(row, operationGroups(p, operation));
      const values: string[] = [];
      if (spec(p).surfaceObservation === true) {
        const site = observationSite(f, id),
          s = observationData(f.observations.get(id), site ?? undefined),
          reason = observationStatus(f, id);
        if (!s) missing('観測記録');
        values.push(
          (site ? site.name + ' · ' : '') +
            reason +
            '\n日照 ' +
            s.day.toFixed(1) +
            ' s · 夜間 ' +
            s.night.toFixed(1) +
            ' s'
        );
        values.push(...soundingLines(f, id));
      }
      if (d.controlAxis)
        values.push('舵角 ' + (((f.deflections.get(id) || 0) * 180) / Math.PI).toFixed(1) + '°');
      if (d.fuel || d.monoprop)
        values.push('推進剤 ' + (f.fuel.get(id) || 0).toFixed(1) + ' / ' + (d.fuel || d.monoprop) + ' kg');
      if (d.battery) values.push('電力 ' + (f.charge.get(id) || 0).toFixed(1) + ' / ' + d.battery + ' EC');
      const made = d.generator ? generatorOf(f) : null;
      if (d.generator)
        values.push(
          '発電 ' +
            (((made?.rate ?? 0) * d.generator) / (made?.rated ?? 1)).toFixed(1) +
            ' / ' +
            d.generator +
            ' EC/s' +
            (made?.hot ? '\n機体が熱くなりすぎないよう弱めています。ラジエーターで増やせます' : '')
        );
      if (d.thrust) values.push('推力 ' + ((f.engineThrust.get(id) || 0) / 1000).toFixed(1) + ' kN');
      if (d.motor)
        values.push('使用 ' + (drawsOf(f.engineThrust)?.get(id) ?? 0).toFixed(1) + ' / ' + d.motor + ' EC/s');
      const heat = f.thermal.get(id);
      if (heat) values.push('温度 ' + heat.temperature.toFixed(0) + ' K');
      // A radiator's share of what the vessel's heat loop rejects (nothing once its own skin has failed).
      if (d.radiatorArea && f.heat)
        values.push(
          '放熱 ' +
            (heat?.failed
              ? 0
              : (f.heat.radiatorFlux * d.radiatorArea * (d.emissivity || 0.8)) / 1000
            ).toFixed(2) +
            ' kW · 機内 ' +
            f.loopTemperature.toFixed(0) +
            ' K'
        );
      (w.readings ?? missing('部品の計測表示')).textContent = values.join('\n');
    }
  }
  function open(id: string, x: number, y: number): void {
    const f = getFlight(),
      p = f?.parts.find(p => p.id === id);
    if (!f || !p) return;
    if (vessel !== f) clear();
    vessel = f;
    const existing = windows.get(id);
    if (existing) {
      existing.front();
      return;
    }
    for (const [other, w] of windows) if (!w.pinned) close(other);
    const d = spec(p),
      w: PartWindow = floatingWindow(host, {
        title: partName(p) + ' · ' + (f.parts.indexOf(p) + 1),
        x: x + 12,
        y: y + 12,
        onClose: () => close(id)
      });
    windows.set(id, w);
    if (d.commandFrame)
      w.reference = referenceSelect(w.content, value => {
        if (getFlight() !== f || !canControl(f)) return;
        beforeAction();
        selectReference(f.parts, id, value, PARTS);
        update();
      });
    w.element.onpointerenter = () => highlight(id);
    w.element.onpointerleave = () => highlight(null);
    for (const a of partActions(f, id).filter(a => a.key !== 'engine')) {
      const label = document.createElement('label'),
        input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.action = a.key;
      const state = document.createElement('small');
      label.append(document.createTextNode(a.label), state, input);
      w.content.append(label);
      input.onchange = () => {
        if (getFlight() !== f) return;
        beforeAction();
        if (
          !setPartAction(f, id, a.key, input.checked) &&
          a.key === 'solarOpen' &&
          wingsShutIn(f.parts).has(id)
        )
          notify(SHUT_IN);
        update();
      };
    }
    if (d.docking) {
      const box = document.createElement('div'),
        select = document.createElement('select'),
        status = document.createElement('output'),
        dock = document.createElement('button'),
        undock = document.createElement('button'),
        target = document.createElement('button'),
        align = document.createElement('button'),
        frameLabel = document.createElement('label'),
        frame = document.createElement('input');
      frame.type = 'checkbox';
      frameLabel.append('ポート基準の並進', frame);
      frameLabel.title = 'H/N 接近・離脱 · J/L 左右 · K/I 上下。RCSはRでON。';
      box.className = 'fuelTransfer';
      select.setAttribute('aria-label', '相手ポート');
      dock.textContent = '相手と結合';
      undock.textContent = 'ポートを分離';
      box.append(status, select, target, align, frameLabel, dock, undock);
      w.content.append(box);
      w.port = {select, status, dock, undock, target, align, frameLabel, frame};
      frame.onchange = () => {
        if (getFlight() !== f) return;
        beforeAction();
        setPortTranslation(f, id, select.value, frame.checked);
        update();
      };
      select.onchange = update;
      const guide = (align: boolean): void => {
        if (getFlight() !== f) return;
        beforeAction();
        guideFromPort(f, id, select.value, {align});
        update();
      };
      target.onclick = () => guide(false);
      align.onclick = () => guide(true);
      const act = (action: string): void => {
        if (getFlight() !== f) return;
        beforeAction();
        try {
          const partnerId = f.parts.find(p => p.id === id)?.dockPartner,
            next = operatePort(f, id, action, select.value);
          replaceFlight(next);
          const reopen = next.parts.some(p => p.id === id) ? id : partnerId;
          if (reopen !== undefined) open(reopen, x, y);
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : String(error);
        }
      };
      dock.onclick = () => act('dock');
      undock.onclick = () => act('undock');
    }
    if (d.decoupler) {
      w.decouple = document.createElement('button');
      w.decouple.textContent = 'この接続を切離す';
      w.decouple.title = 'このリング以下を分離します。ステージは進めません。';
      w.content.append(w.decouple);
      w.decouple.onclick = () => {
        if (getFlight() !== f || !f.canDecouplePart(id)) return;
        beforeAction();
        if (f.decouplePart(id).size) replaceFlight(f, '接続を切離しました · ステージは変更していません');
      };
    }
    if (d.parachute) {
      const box = document.createElement('div'),
        status = document.createElement('output'),
        buttons = new Map<string, HTMLButtonElement>();
      box.className = 'fuelTransfer';
      status.setAttribute('aria-label', 'パラシュート状態');
      box.append(status);
      for (const a of parachuteActions(f, id)) {
        const button = document.createElement('button');
        button.textContent = a.label;
        buttons.set(a.key, button);
        button.onclick = () => {
          if (getFlight() !== f) return;
          beforeAction();
          setParachuteAction(f, id, a.key);
          update();
        };
        box.append(button);
      }
      const conditions = document.createElement('small');
      conditions.textContent =
        '降下中 · 高度5 km未満 · 250 m/s未満で縮帆。1.5 km未満 · 80 m/s未満で全開。大気と安全な動圧が必要。切離し後は再使用不可。';
      status.title = conditions.textContent;
      (buttons.get('cut') ?? missing('パラシュート切離しボタン')).title = '切離し後は再使用できません';
      w.content.append(box);
      w.chute = {status, buttons};
    }
    if (d.thrust) {
      const box = document.createElement('div'),
        status = document.createElement('output'),
        button = document.createElement('button');
      box.className = 'fuelTransfer';
      status.setAttribute('aria-label', 'エンジン状態');
      box.append(status, button);
      w.content.append(box);
      w.engine = {status, button};
      button.onclick = () => {
        if (getFlight() !== f) return;
        beforeAction();
        setPartAction(f, id, 'engine', !f.active.has(id));
        update();
      };
    }
    if (d.thrust) {
      const label = document.createElement('label');
      label.className = 'partThrustLimit';
      const name = document.createElement('span');
      name.textContent = '推力上限';
      w.limitValue = document.createElement('span');
      const limit = document.createElement('input');
      w.limit = limit;
      w.limit.type = 'range';
      w.limit.min = '0';
      w.limit.max = '100';
      w.limit.step = '1';
      w.limit.setAttribute('aria-label', '推力上限');
      w.limit.title = '全体スロットル × この部品の推力上限';
      label.append(name, w.limitValue, w.limit);
      w.content.append(label);
      w.limit.oninput = () => {
        if (getFlight() !== f) return;
        beforeAction();
        setPartThrustLimit(f, id, Number(limit.value) / 100);
        update();
      };
    }
    if (d.controlAxis) {
      const label = document.createElement('label');
      label.className = 'partThrustLimit';
      const name = document.createElement('span');
      name.textContent = '舵角上限';
      w.travelValue = document.createElement('span');
      const travel = document.createElement('input');
      w.travel = travel;
      w.travel.type = 'range';
      w.travel.min = '0';
      w.travel.max = String(d.maxDeflection || (d.controlAxis === 'auto' ? 18 : 25));
      w.travel.step = String(0.5);
      w.travel.setAttribute('aria-label', '舵角上限');
      label.append(name, w.travelValue, w.travel);
      w.content.append(label);
      w.travel.oninput = () => {
        if (getFlight() !== f) return;
        beforeAction();
        setPartControlLimit(f, id, Number(travel.value) / Number(travel.max));
        update();
      };
    }
    if (d.fuel || d.monoprop) {
      const box = document.createElement('div');
      box.className = 'fuelTransfer';
      const target = document.createElement('label'),
        select = document.createElement('select');
      select.setAttribute('aria-label', '移送相手');
      target.className = 'transferTarget';
      target.append('移送相手', select);
      const quantity = document.createElement('label'),
        amount = document.createElement('input');
      amount.type = 'number';
      amount.min = '0.1';
      amount.max = String(transferCapacity(p));
      amount.step = d.monoprop ? '1' : '10';
      amount.value = d.monoprop ? '1' : '100';
      amount.setAttribute('aria-label', '移送量 kg');
      quantity.append('移送量 kg', amount);
      const actions = document.createElement('div'),
        send = document.createElement('button'),
        receive = document.createElement('button'),
        status = document.createElement('div');
      status.setAttribute('role', 'status');
      send.textContent = '送る →';
      receive.textContent = '← 受け取る';
      actions.append(send, receive);
      box.append(target, quantity, actions, status);
      w.content.append(box);
      w.transfer = {select, amount, send, receive, status};
      select.onchange = update;
      amount.oninput = update;
      const move = (out: boolean): void => {
        if (getFlight() !== f) return;
        beforeAction();
        const n = f.transferFuel(out ? id : select.value, out ? select.value : id, Number(amount.value));
        status.textContent = n > 0 ? n.toFixed(1) + ' kg 移送済み' : '移送できません';
        update();
      };
      send.onclick = () => move(true);
      receive.onclick = () => move(false);
    }
    // Assigning a group is no flight operation: no beforeAction, and it works without control.
    w.groups = mountGroupRows(w.content, p, (operation, group) => {
      const part = getFlight() === f ? f.parts.find(p => p.id === id) : undefined;
      if (part) setOperationGroups(part, operation, group === null ? [] : [group]);
      update();
    });
    w.readings = document.createElement('output');
    w.content.append(w.readings);
    update();
    w.clamp();
  }
  return {open, update, clear};
}
