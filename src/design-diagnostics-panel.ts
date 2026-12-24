import {partName} from './shape-names.js';
import {spec} from './catalog.js';
import {element} from './dom.js';
import {
  stageThrustDiagnostics,
  equipmentDiagnostics,
  type DiagnosticPart,
  type ThrustBalance,
  type EquipmentListName
} from './design-diagnostics.js';
export interface DesignDiagnosticsState {
  parts: DiagnosticPart[];
  flight: unknown;
}
export interface DesignDiagnosticsPanel {
  update(): void;
  preview(stage: number): void;
  readonly previewStage: number | null;
}

export function mountDesignDiagnostics(
  host: Element,
  getState: () => DesignDiagnosticsState,
  onSelect: (id: string) => void,
  onVisual: (v: ThrustBalance | null | undefined) => void = () => {},
  onStage: (v: string[] | null) => void = () => {}
): DesignDiagnosticsPanel {
  const panel = document.createElement('details');
  panel.id = 'designDiagnostics';
  panel.innerHTML =
    '<summary>出発前診断 · 推力配置と装備</summary><label>基準制御部品<select aria-label="推力診断の基準制御部品"></select></label><label>推力の計算条件<select aria-label="推力診断の大気"><option value="1.225">海面密度</option><option value="0">真空</option></select></label><p class="muted">各段の開始時 → 接続燃料10%時。全開・ジンバル中立で計算します。空力・姿勢制御の補償や飛行の成功は保証しません。スクリューは対象外です。</p><div class="designThrustRows"></div><p class="muted">装備は組立全体の搭載状況です。分離後の残存は段診断で確認してください。翼は大気と速度、RCSは推進剤、ホイールは電力が必要です。</p><div class="designEquipmentRows"></div>';
  element(panel, '.designThrustRows', 'div').insertAdjacentHTML(
    'beforebegin',
    '<label class="thrustVisualToggle"><input type="checkbox" class="thrustVisual"> 推力線と診断重心を3D表示</label><label class="thrustVisualToggle"><input type="checkbox" class="stageVisual"> 分離後に残る部品を識別</label><p class="stageLegend muted"></p><label>表示する段<select aria-label="推力線の段" class="thrustStage"></select></label><label>燃料状態<select aria-label="推力線の燃料状態" class="thrustFuel"><option value="full">段の開始時</option><option value="low">接続燃料10%</option></select></label><p class="thrustLegend muted"></p><div class="stageEquipment"></div>'
  );
  host.after(panel);
  const selects = panel.querySelectorAll<HTMLSelectElement>('select'),
    reference = selects[0],
    density = selects[1];
  let key = '',
    lastStageIds: string[] | null = null;
  const stageSelect = element(panel, '.thrustStage', 'select'),
    fuelSelect = element(panel, '.thrustFuel', 'select'),
    visual = element(panel, '.thrustVisual', 'input');
  const stageVisual = element(panel, '.stageVisual', 'input');
  stageVisual.onchange = () => {
    key = '';
    update();
  };
  visual.onchange = () => {
    key = '';
    update();
  };
  for (const el of selects)
    el.onchange = () => {
      key = '';
      update();
    };
  function chooseButton(id: string, parts: readonly DiagnosticPart[]): HTMLButtonElement {
    const p = parts.find(p => p.id === id),
      b = document.createElement('button');
    if (!p) throw Error('部品が見つかりません: ' + id);
    b.textContent = parts.indexOf(p) + 1 + '. ' + partName(p);
    b.onclick = () => onSelect(id);
    return b;
  }
  function update() {
    const {parts, flight} = getState();
    panel.hidden = !!flight;
    if (flight) {
      onVisual(null);
      onStage(null);
      lastStageIds = null;
      key = '';
      return;
    }
    const next = JSON.stringify([
      parts,
      reference.value,
      density.value,
      stageSelect.value,
      fuelSelect.value,
      visual.checked,
      stageVisual.checked
    ]);
    if (next === key) {
      onStage(lastStageIds);
      return;
    }
    const selected = reference.value;
    reference.replaceChildren();
    for (const p of parts.filter(p => spec(p).control)) {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = parts.indexOf(p) + 1 + '. ' + partName(p);
      reference.append(o);
    }
    if (parts.some(p => p.id === selected && spec(p).control)) reference.value = selected;
    reference.disabled = !reference.options.length;
    const result = stageThrustDiagnostics(parts, reference.value, {
        density: Number(density.value),
        includeInactive: true
      }),
      rows = element(panel, '.designThrustRows', 'div');
    rows.replaceChildren();
    const previousStage = stageSelect.value;
    stageSelect.replaceChildren();
    for (const s of result.stages) {
      const o = document.createElement('option');
      o.value = String(s.stage);
      o.textContent = '段 ' + s.stage + (s.full.engineIds.length ? '' : ' · 推力なし');
      stageSelect.append(o);
    }
    if (result.stages.some(s => String(s.stage) === previousStage)) stageSelect.value = previousStage;
    stageSelect.disabled = !result.stages.length;
    const chosen = result.stages.find(s => String(s.stage) === stageSelect.value),
      balance =
        fuelSelect.value === 'full' ? chosen?.full : fuelSelect.value === 'low' ? chosen?.low : undefined;
    lastStageIds = stageVisual.checked && chosen ? chosen.partIds : null;
    onStage(lastStageIds);
    element(panel, '.stageLegend', 'p').textContent = chosen
      ? '緑色：基準制御部品と残る ' +
        chosen.partIds.length +
        ' / ' +
        parts.length +
        ' 部品。半透明：分離済み・別機体など診断対象外。選択部品の橙色の枠とは別の表示です。'
      : '診断する作動段がありません。部品の表示は変更しません。';
    onVisual(visual.checked ? balance : null);
    element(panel, '.thrustLegend', 'p').textContent = balance
      ? '桃色：選択した段・燃料状態の重心。橙色：等価推力線（矢印は推力方向、長さは推力に比例しません）。' +
        (balance.offset === null
          ? balance.engineIds.length
            ? '推力が相殺されるため線を表示できません。残るトルクは段の数値を確認してください。'
            : '推力がないため線は表示せず、重心だけを表示します。'
          : '推力方向に残るトルク ' +
            ((balance.axialTorque ?? 0) / 1000).toFixed(3) +
            ' kNm はこの線では表せません。') +
        ' 黄色の全機体重心・水色の空力中心とは計算条件が異なります。'
      : '表示できる推力がありません。';
    const stageEquipment = element(panel, '.stageEquipment', 'div');
    stageEquipment.replaceChildren();
    if (chosen) {
      const title = document.createElement('b');
      title.textContent = '選択した段 ' + chosen.stage + ' の残存装備';
      stageEquipment.append(title);
      const note = document.createElement('p');
      note.textContent =
        '満充電時容量 ' +
        chosen.equipment.capacity +
        ' EC。飛行中の残量・姿勢・耐熱限界・展開条件は別途確認してください。';
      stageEquipment.append(note);
      for (const [name, label] of [
        ['controls', '制御装置'],
        ['wheels', '有効なホイール'],
        ['rcs', 'RCS'],
        ['solar', '発電パネル'],
        ['shields', '熱シールド'],
        ['chutes', 'パラシュート']
      ] as const satisfies readonly (readonly [EquipmentListName, string])[]) {
        const row = document.createElement('p');
        row.textContent = label + '：' + chosen.equipment[name].length + ' 個 ';
        for (const id of chosen.equipment[name]) row.append(chooseButton(id, parts));
        stageEquipment.append(row);
      }
    }
    const vector = (a: readonly number[]) =>
        a.map(n => (Math.abs(n) < 0.0005 ? 0 : n / 1000).toFixed(2)).join(', '),
      distance = (n: number | null) => (n === null ? '定義なし' : n.toFixed(3) + ' m');
    if (!result.stages.length) {
      const p = document.createElement('p');
      p.textContent = !result.referenceId
        ? '制御部品を追加すると段ごとの推力配置を確認できます。'
        : parts.some(p => spec(p).thrust && spec(p).thrustMedium !== 'water')
          ? 'この条件で有効なエンジン推力がありません。点火段・燃料・大気条件を確認してください。ジェットは真空で推力を出せません。'
          : 'ロケット・ジェットエンジンは搭載されていません。車輪・スクリューはこの推力配置診断の対象外です。';
      rows.append(p);
    }
    for (const s of result.stages) {
      const row = document.createElement('section');
      row.className = 'stagingRow';
      const title = document.createElement('b');
      title.textContent = '段 ' + s.stage + ' · 合成推力 ' + (s.full.thrust / 1000).toFixed(1) + ' kN';
      const data = document.createElement('p');
      data.textContent =
        '重心からの等価偏心距離 ' +
        distance(s.full.offset) +
        ' → ' +
        distance(s.low.offset) +
        '。トルク XYZ（kNm） ' +
        vector(s.full.torque) +
        ' → ' +
        vector(s.low.torque) +
        '。';
      row.append(title, data);
      const actions = document.createElement('p');
      actions.textContent = s.actions.length
        ? 'この段の作動：' + s.actions.map(a => a.label + (a.retained ? '' : '（対象外の部品）')).join(' / ')
        : '空の段：作動なし';
      row.append(actions);
      if (!s.full.engineIds.length) {
        const reasons = {
          water: 'スクリューは推力診断対象外',
          'not-ignited': 'まだ点火する段に達していません',
          atmosphere: 'ジェットに必要な大気がありません',
          fuel: '接続燃料がありません（前段の参考燃焼後）'
        };
        const note = document.createElement('p');
        note.textContent = s.engineStates.length
          ? [...new Set(s.engineStates.flatMap(e => e.reasons))].map(r => reasons[r]).join(' / ')
          : '残存機体にエンジンはありません。分離後の装備を確認できます。';
        row.append(note);
      }
      if (s.full.offset === null && s.full.engineIds.length) {
        const note = document.createElement('small');
        note.textContent =
          '合成推力が相殺され、推力線を定義できません。トルクが残る場合は回転だけが生じます。';
        row.append(note);
      }
      for (const id of s.full.engineIds) row.append(chooseButton(id, parts));
      rows.append(row);
    }
    const equipment = equipmentDiagnostics(parts),
      equip = element(panel, '.designEquipmentRows', 'div');
    equip.replaceChildren();
    const capacity = document.createElement('p');
    capacity.textContent =
      '満充電時の蓄電容量 ' + equipment.capacity + ' EC。発電は日照とパネル方向に依存します。';
    equip.append(capacity);
    for (const [name, label] of [
      ['controls', '制御装置'],
      ['wheels', '有効なリアクションホイール'],
      ['rcs', 'RCS'],
      ['gimbals', 'ジンバル'],
      ['surfaces', '操舵翼'],
      ['solar', 'ソーラーパネル'],
      ['shields', '熱シールド'],
      ['chutes', 'パラシュート']
    ] as const satisfies readonly (readonly [EquipmentListName, string])[]) {
      const row = document.createElement('div'),
        title = document.createElement('p');
      title.textContent = label + '：' + equipment[name].length + ' 個';
      row.append(title);
      for (const id of equipment[name]) row.append(chooseButton(id, parts));
      equip.append(row);
    }
    key = JSON.stringify([
      parts,
      reference.value,
      density.value,
      stageSelect.value,
      fuelSelect.value,
      visual.checked,
      stageVisual.checked
    ]);
  }
  function preview(stage: number) {
    if (getState().flight) return;
    update();
    const clear = stageVisual.checked && visual.checked && stageSelect.value === String(stage);
    stageSelect.value = String(stage);
    fuelSelect.value = 'full';
    visual.checked = stageVisual.checked = !clear;
    key = '';
    update();
  }
  return {
    update,
    preview,
    get previewStage() {
      return stageVisual.checked && visual.checked ? Number(stageSelect.value) : null;
    }
  };
}
