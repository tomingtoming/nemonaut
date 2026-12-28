import {renderStageStack, stagingSignature, type StackPart, type StageStackOptions} from './ksp-layout.js';
import {signatureChanged} from './dom.js';
import {spec} from './catalog.js';
import {partName} from './shape-names.js';
import {stagePlan} from './staging.js';
import {stagingDiagnostics, type StagingDiagnostics} from './staging-diagnostics.js';
const references = new WeakMap<Element, string | null>();

export function renderStagingPanel(
  host: Element,
  parts: readonly StackPart[],
  {
    flight = null,
    onSelect,
    onPreview,
    previewStage = null,
    selected = null,
    onStagePart = null,
    onStageInsert = null,
    early = [],
    cuts = [],
    onStageRepair = null
  }: StageStackOptions
): void {
  const stack = document.querySelector('#stageStack');
  if (stack)
    renderStageStack(stack, parts, {
      flight,
      onSelect,
      onPreview,
      previewStage,
      selected,
      onStagePart,
      onStageInsert,
      early,
      cuts,
      onStageRepair
    });
  // Flight refreshes this on a timer and rebuilds only when the staging changes; the workshop always rebuilds.
  if (!signatureChanged(host, flight ? stagingSignature(parts, flight) : '') && flight) return;
  host.replaceChildren();
  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = flight
    ? '現在の機体の作動段。段の組みかえは、「飛行」→「この飛行を無かったことにして直す」で組立棟に戻って行います。'
    : 'Spaceを押すたびに、上から順に動きます。順番は、画面の右下にある段の絵を引いて変えられます。';
  host.append(note);
  const plan = stagePlan(parts);
  if (!plan.length) {
    note.textContent = 'エンジン・分離リング・パラシュートを付けると、ここに順番が出ます';
    return;
  }
  let diagnostic: StagingDiagnostics | null = null;
  if (!flight) {
    diagnostic = stagingDiagnostics(parts, references.get(host));
    references.set(host, diagnostic.referenceId);
    const controlParts = parts.filter(p => spec(p).control),
      label = document.createElement('label');
    label.className = 'stageReference';
    label.textContent = 'どの操縦部品から見るか';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'どの操縦部品から見るか');
    for (const p of controlParts) {
      const option = document.createElement('option');
      option.value = p.id;
      option.textContent = parts.indexOf(p) + 1 + '. ' + partName(p);
      select.append(option);
    }
    if (!controlParts.length) {
      const option = document.createElement('option');
      option.textContent = '操縦する部品なし';
      select.append(option);
      select.disabled = true;
    } else if (diagnostic.referenceId !== null) select.value = diagnostic.referenceId;
    select.onchange = () => {
      references.set(host, select.value);
      renderStagingPanel(host, parts, {
        flight,
        onSelect,
        onPreview,
        previewStage,
        selected,
        onStagePart,
        onStageInsert,
        early,
        cuts,
        onStageRepair
      });
    };
    label.append(select);
    // One pilot's seat leaves nothing to choose.
    if (controlParts.length > 1) host.append(label);
    const summary = document.createElement('p');
    summary.className = 'muted';
    const different = diagnostic.actions.filter(a => a.status !== 'reference').length;
    summary.textContent = '先に離れてしまい、この機体からは動かせない部品が ' + different + ' つあります。';
    if (different) host.append(summary);
  }
  for (const slot of plan) {
    const row = document.createElement('section');
    row.className = 'stagingRow';
    row.setAttribute('aria-label', '作動段 ' + slot.stage);
    const heading = document.createElement('b');
    heading.textContent = String(slot.stage).padStart(2, '0') + ' · ' + (slot.stage + 1) + '回目';
    if (flight)
      heading.textContent +=
        slot.stage <= flight.stage ? ' · 通過済み' : slot.stage === flight.stage + 1 ? ' · 次に作動' : '';
    row.append(heading);
    if (!slot.actions.length) {
      const empty = document.createElement('small');
      empty.textContent =
        flight && slot.stage <= flight.stage ? '現在の機体に対象なし' : '対象なし（Spaceで進む）';
      row.append(empty);
    }
    for (const action of slot.actions) {
      const p = parts.find(p => p.id === action.id),
        button = document.createElement('button');
      if (!p) throw Error('段の部品が見つかりません: ' + action.id);
      button.textContent = action.label + ' · ' + (parts.indexOf(p) + 1) + '. ' + partName(p);
      button.disabled = !!flight;
      button.onclick = () => onSelect(p.id);
      row.append(button);
      const forecast = diagnostic?.actions.find(a => a.id === action.id && a.kind === action.kind);
      if (forecast && forecast.status !== 'reference') {
        const warning = document.createElement('small');
        warning.className = 'stageDiagnostic ' + forecast.status;
        const split =
          forecast.separatedAt === null
            ? '操縦する部品がありません。'
            : '段 ' + forecast.separatedAt + ' で離れたあと、段 ' + action.stage + ' で動く予定です。';
        warning.textContent =
          split +
          (forecast.status === 'switch'
            ? ' 離れた側に操縦を切り替えると動かせます。'
            : ' 離れた側に操縦する部品がなく、動かせません。');
        if (forecast.separatedAt === null && forecast.status === 'uncontrolled')
          warning.textContent = '操縦する部品がなく、動かせません。';
        row.append(warning);
      }
    }
    host.append(row);
  }
}
