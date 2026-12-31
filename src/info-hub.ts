import {sidesOf, slowestOf, weightOf} from './craft-figures.js';
import {updateCraftWill} from './craft-will.js';
import {follow} from './follow-edit.js';
// The info hub: updateInfo refreshes the flight and design panels
// (fan-out) and then the design statistics of the workshop or the flight in progress (mass, TWR, Δv, power,
// RCS, fuel feeds, checks and the staging panel). The staging callbacks and the other calls up into app.ts go
// through app-hooks. No import-time side effects.
import {syncEngineShrouds} from './engine-shrouds.js';
import {updateDepartureButton} from './departure-mode.js';
import {updateFlightControls} from './flight-controls.js';
import {formatUniversalTime} from './universal-time.js';
import {insertStage} from './staging.js';
import {editSymmetrySetting} from './symmetry.js';
import {craftSummary, showCraftSummary} from './craft-summary.js';
import {PRIMARY} from './bodies.js';
import {HARD} from './flight-lesson.js';
import {height} from './flight-result.js';
import {touchdownSpeed} from './heat-clock.js';
import {inTheWay, isWinchRing} from './winch-ring.js';
import {findings, onFindings, tellFindings, type Finding} from './craft-findings.js';
import {showGearStrip} from './gear-strip.js';
import {showParts} from './show-parts.js';
import {earlyFires, lateFires, letStage, restageWords, stagedByHand} from './craft-restage.js';
import {chuteHazard, repairStaging, stagingHazards} from './stage-defaults.js';
import {climbing, climbStability, flightGrip} from './aero-stability.js';
import {airCheck, shareText, verdictText, type AeroVerdict, wingless} from './aero-panel.js';
import {flightStageFigures} from './ksp-layout.js';
import {usesAxialControls} from './command-frame.js';
import {hasPoweredWheel} from './vessel-controls.js';
import {renderStagingPanel} from './staging-panel.js';
import {powerTotals} from './power.js';
import type {Flight, FlightPart} from './core.js';
import {powerReport, type PowerLine} from './power-report.js';
import {PARTS, spec} from './catalog.js';
import {partName} from './shape-names.js';
import {statistics} from './core.js';
import {neutralPoint} from './aero.js';
import {bodyDrag, createBodyAerodynamics} from './body-drag.js';
import * as T from 'three';
import {isElectric} from './electric-motor.js';
import {usesTankPropellant, fuelNetworks, unfedEngines, stagePerformance} from './resources.js';
import {TURN_LIMIT, weakestStage, type StageAuthority} from './attitude-authority.js';
import {formatDuration} from './orbit-plan.js';
import {keyOf, onReckoned, reckon, reckoned, reckoning} from './reckoning.js';
import {underEngine} from './foresight.js';
import {kilometres, limitWords, reachWords} from './far-words.js';
import type {Verdict} from './shot-judge.js';
import {orbitCapability, type OrbitCapability} from './orbit-capability.js';
import {heightStraightUp} from './shot.js';
import {aim, onAim, takeAim} from './aims.js';
import {learned, recordOfCraft} from './flight-bests.js';
import {shootsNow} from './shoots-now.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage, notify} from './ui-common.js';
import {callHandles} from './handle-layer.js';
import {setText, signatureChanged} from './dom.js';
import {objects, editorMarkers} from './scene.js';
import {assets} from './asset-loader.js';
import {updateExploration} from './exploration-ui.js';
import {updateThermalInfo} from './thermal-info.js';
import {workshopOverlays} from './workshop-panels.js';
import {flightPanels, partWindowPanels} from './flight-panels.js';
import {updateTransferGuide} from './flight-hud.js';
/** Fan-out: the flight and design panels, the practice and save labels, the clocks and the thermal panel. */
export function refreshPanels() {
  const {
      maneuverPanel,
      orbitalPanel,
      landingPanel,
      cruisePanel,
      runwayPanel,
      dockingWindow,
      deliveryPanel,
      buoyancyPanel,
      designDiagnostics,
      departurePanel,
      returnPanel,
      ascentPanel,
      capturePanel,
      descentPanel
    } = flightPanels(),
    {partWindows, designPartWindows} = partWindowPanels();
  if (state.flight) setText($('#throttleVal', 'b'), Math.round(state.flight.throttle * 100) + '%');
  maneuverPanel.update();
  orbitalPanel.update();
  landingPanel.update();
  cruisePanel.update();
  runwayPanel.update();
  syncEngineShrouds(state.flight ? state.flight.parts : state.parts, objects, assets.get('engine-shroud'));
  dockingWindow.update();
  deliveryPanel.update();
  buoyancyPanel.update();
  partWindows.update();
  designPartWindows.update();
  updateExploration();
  $('#practiceNotice', 'span').hidden = !state.practiceSession;
  setText($('#back', 'button'), state.practiceSession ? '練習終了 · 組立棟へ' : '← 機体をここに残して戻る');
  // The key is its own piece: ui-chrome.ts draws it as a keycap, which a touch screen does not show.
  setText($('#quickSave', 'button'), (state.practiceSession ? '練習内保存' : '飛行保存') + ' F5');
  setText($('#quickLoad', 'button'), (state.practiceSession ? '練習内復帰' : '飛行復帰') + ' F9');
  updateDepartureButton(document, $('#environment', 'select').value);
  updateFlightControls(document, state.flight);
  designDiagnostics.update();
  departurePanel.update();
  returnPanel.update();
  ascentPanel.update();
  capturePanel.update();
  descentPanel.update();
  updateTransferGuide();
  const clock = formatUniversalTime(state.flight?.universalTime ?? state.universalTime);
  setText($('#workshopTime', 'p'), clock + (state.flight ? ' · 共通時刻' : ' · 停止中'));
  setText($('#universalTimeValue', 'span'), clock);
  updateThermalInfo();
}
/** Design statistics of the workshop craft or of the flight in progress, the checks and the staging panel. */
export function designStatistics() {
  const work = figuresInSteps();
  while (!work.next().done);
}
/** The same with places to stop at, for the workshop, where a part that was put down comes first (after-edit.ts). */
function* figuresInSteps(): Generator<void, void> {
  const {comMarker, aeroMarker} = editorMarkers(),
    {designDiagnostics, aeroPanel} = flightPanels();
  const viewParts = state.flight ? state.flight.parts : state.parts;
  const st = state.flight ? state.flight.stats : statistics(state.parts);
  const rcsParts = viewParts.filter(p => spec(p).monoprop),
    rcsCapacity = rcsParts.reduce((s, p) => s + (spec(p).monoprop ?? 0), 0),
    shown = state.flight;
  setText(
    $('#rcsInfo', 'p'),
    rcsCapacity
      ? 'RCS推進剤 ' +
          (shown ? rcsParts.reduce((s, p) => s + (shown.fuel.get(p.id) || 0), 0).toFixed(2) : rcsCapacity) +
          ' / ' +
          rcsCapacity +
          ' kg · 各ブロック内蔵'
      : ''
  );
  setText($('#mass', 'b'), (st.mass / 1000).toFixed(2));
  const plan = stagePerformance(
    state.flight ? state.flight.parts : state.parts,
    state.flight?.fuel,
    state.flight?.thermal
  );
  // The workshop shows what lifts the craft off the launch site: sea-level thrust (vacuum thrust reads
  // up to a third too high for sea-level engines). In flight it is that of the staging list: in the air the
  // craft is in now.
  const liftoff =
    (state.flight && plan[0]
      ? flightStageFigures(state.flight.parts, state.flight).stages.get(plan[0].stage)?.twr
      : plan[0]?.seaTwr) || 0;
  setText($('#twr', 'b'), liftoff.toFixed(2));
  // What tells of a launch says nothing about an aircraft, a ship or a rover.
  const has = (test: (d: ReturnType<typeof spec>) => boolean) => state.parts.some(p => test(spec(p)));
  document.body.classList.toggle(
    'noLaunch',
    !state.flight &&
      !has(d => d.thrustMedium === 'independent') &&
      (state.bayMode === 'sph' || has(d => !!d.wheel || d.cat === '船舶' || !!d.thrust))
  );
  // Say what the two figures describe: the first burn (with everything that is still attached then) and
  // the sum over every stage.
  // The qualifier is its own element, so a narrow phone strip can show the name alone (style.css).
  const label = (id: string, text: string, note: string, title: string) => {
    const name = $(id, 'b').parentElement?.querySelector('span');
    if (!name) throw Error('表示名がありません: ' + id);
    setText(name, text);
    let qualifier = name.querySelector('em');
    if (!qualifier) {
      qualifier = document.createElement('em');
      name.append(qualifier);
    }
    setText(qualifier, note);
    if (name.title !== title) name.title = title;
  };
  label(
    '#twr',
    '推力重量比',
    state.flight ? '（いまの段・気圧）' : '（発射時・地上）',
    '最初に点火する段の推力 ÷ そのときの機体全体の重さ。1より大きいと浮き上がります。その段で切り離す部品は数えません。'
  );
  label(
    '#dv',
    'Δv',
    state.flight ? '（残り全段）' : '（全段の合計）',
    '全部の段を順番に使い切ったときの速度変化の合計（真空・損失なしの参考値）。段ごとの値は右下の段の表にあります。'
  );
  // Δv belongs to the rocket stages; a craft with air-breathing engines only has none to show.
  const rockets = stagePerformance(
    state.flight ? state.flight.parts : state.parts,
    state.flight?.fuel,
    state.flight?.thermal,
    {rocketOnly: true}
  );
  setText(
    $('#dv', 'b'),
    rockets.length ? Math.round(rockets.reduce((s, p) => s + p.dv, 0)).toLocaleString() : '—'
  );
  // What orbit takes, beside what the design has (orbit-capability.ts). Building only.
  if (!state.flight) {
    yield;
    const orbit = orbitCapability(state.parts, $('#environment', 'select').value),
      cell = $('#orbitNeed', 'div'),
      spare = orbit ? Math.round(orbit.have - orbit.need) : 0;
    const goes = aim() === 'orbit' || aim() === 'moon',
      // (One that could reach an orbit is a shot as well, for one who shoots.)
      shoots = !goes && (orbit?.verdict === 'short' || (orbit?.verdict === 'enough' && shootsNow()));
    if (shoots) reckon(state.parts);
    const reach = orbitReach(state.parts, orbit, goes),
      known = shoots ? reckoned(state.parts)?.verdict : null;
    setText($('#orbitNeedValue', 'b'), reach.value);
    setText($('#orbitVerdict', 'i'), reach.more);
    cell.dataset.verdict = orbit?.verdict ?? 'none';
    orbitHelp(
      cell,
      goes && orbit?.verdict === 'short' ? -spare : null,
      !!orbit && !goes && !shootsNow(),
      known ? limitWords(known) : ''
    );
    const about =
      'この機体がどこまで上がれるかの目安。高度は、まっすぐ上へ全部の段を使い切ったとき。遠くへは、いちばん届く角度までかたむけて、そのまま落としたときの道のり。軌道は、高度80 kmを回るまでに使うΔv（約 ' +
      (orbit?.need ?? 0).toLocaleString() +
      ' m/s、重力と空気抵抗の損失をふくむ）とくらべた値。';
    if (cell.title !== about) cell.title = about;
  }
  yield;
  const power = state.flight
      ? powerTotals(state.flight.parts, state.flight.charge)
      : {capacity: viewParts.reduce((n, p) => n + (spec(p).battery || 0), 0), stored: null},
    pt = state.flight?.telemetry.power;
  setText(
    $('#powerInfo', 'p'),
    '電力 ' +
      (power.stored === null ? '容量 ' + power.capacity : power.stored.toFixed(1) + ' / ' + power.capacity) +
      ' EC' +
      (pt
        ? ' · 発電 ' +
          pt.generation.toFixed(2) +
          ' / 消費 ' +
          pt.consumption.toFixed(2) +
          ' EC/s' +
          (pt.eclipse ? ' · 天体の影' : '') +
          (pt.ratio < 0.99 ? ' · ホイール出力低下' : '')
        : '')
  );
  updatePowerParts(state.flight ?? null);
  setText($('#count', 'b'), String((state.flight ? state.flight.parts : state.parts).length));
  comMarker.position.copy(st.com);
  yield;
  const rocket = usesAxialControls(viewParts, PARTS),
    // Rounding leaves an upright fin a trace of a level surface: that is no wing to fly on.
    winged = !rocket && st.aero.weight > st.aero.area * 0.01,
    climb = rocket && !state.flight ? yield* climbing(state.parts) : null;
  // The body's lift and moment count with the surfaces' (gear up, as in cruise).
  let stability: ReturnType<typeof neutralPoint> = null;
  if (winged) {
    const body = createBodyAerodynamics(viewParts, false);
    try {
      stability = neutralPoint(viewParts, st.com, (flow, density, soundSpeed) =>
        bodyDrag(body, new T.Quaternion(), flow, density, soundSpeed, st.com)
      );
    } finally {
      body.dispose();
    }
  }
  if (stability) aeroMarker.position.copy(stability.center);
  else if (climb) aeroMarker.position.set(st.com.x, climb.center, st.com.z);
  // Nothing to show: it lies in the centre of mass, not somewhere in the hall.
  else aeroMarker.position.copy(st.com);
  if (state.flight) {
    comMarker.position.applyQuaternion(state.flight.q).add(state.flight.pos);
    aeroMarker.position.applyQuaternion(state.flight.q).add(state.flight.pos);
  }
  const verdict: AeroVerdict = climb
    ? {kind: 'rocket', climb, ahead: climb.center - st.com.y}
    : stability
      ? {
          kind: 'aircraft',
          margin: stability.staticMargin,
          behind: st.com.z - stability.center.z,
          ...(!state.flight && sidedness(viewParts))
        }
      : {
          kind: 'none',
          why: rocket
            ? '発射台から離昇できる機体になると、上昇中の安定をここに表示します。'
            : '翼のある飛行機か、発射台から離昇するロケットで表示します。'
        };
  aeroPanel.update(state.flight || state.atCenter ? null : verdict);
  const grip = state.flight && rocket ? flightGrip(state.flight) : null,
    area = st.aero.area ? `翼面積 ${st.aero.area.toFixed(2)} m² · ` : '';
  setText(
    $('#aeroInfo', 'p'),
    state.flight && rocket
      ? area + '空気の力 ÷ SASの支え ' + (grip ? shareText(grip.share) : '—')
      : climb
        ? area + '上昇中の空力：' + verdictText(verdict).text
        : winged
          ? area +
            (verdict.kind === 'aircraft' && wingless(verdict)
              ? '主翼が小さい'
              : `前後の静安定余裕 ${((stability?.staticMargin ?? 0) * 100).toFixed(0)}% MAC`)
          : st.aero.area
            ? `翼面積 ${st.aero.area.toFixed(2)} m² · 縦向きの翼：水平飛行用の静安定余裕は対象外`
            : '空力部品なし'
  );
  const warnings: [boolean, string][] = [],
    grave = new Map<string, Omit<Finding, 'text'>>();
  /**
   * A check, and how bad it is when it fails (craft-findings.ts), with the parts it speaks of. 0: the verdict has it from
   * craft-will.ts, with a cure.
   */
  const check = ([ok, text]: [boolean, string], bad: number, parts: readonly string[] = [], id = '') => {
    warnings.push([ok, text]);
    grave.set(text, {grave: bad, parts, id});
  };
  const hasControl = viewParts.some(p => spec(p).control),
    engines = viewParts.filter(p => spec(p).thrust),
    roots = viewParts.filter(p => !p.parent);
  check([hasControl, hasControl ? '操縦する部品がある' : '操縦する部品がありません'], 100, [], 'control');
  check(
    [
      roots.length === 1,
      roots.length === 1 ? '部品がすべてつながっている' : `離れた部品のまとまりが ${roots.length} つあります`
    ],
    95,
    roots.slice(1).map(p => p.id),
    'loose'
  );
  const start = $('#environment', 'select').value;
  if (
    !state.flight &&
    ['land', 'runway', 'water'].includes(start) &&
    !engines.length &&
    !hasPoweredWheel(viewParts)
  )
    check([false, 'エンジンがありません'], 90, [], 'noengine');
  // An aircraft that cannot stand on the runway.
  if (
    !state.flight &&
    state.bayMode === 'sph' &&
    start !== 'water' &&
    engines.length &&
    viewParts.some(p => spec(p).wing) &&
    viewParts.filter(p => spec(p).wheel || spec(p).landingLeg).length < 3
  )
    check([false, '車輪が3つより少なく、滑走路で立てません：主脚を左右に、前脚を1つ'], 73, [], 'wheels');
  yield;
  const networks = fuelNetworks(viewParts);
  const unfed = unfedEngines(viewParts, state.flight?.fuel);
  if (engines.some(usesTankPropellant))
    check(
      [
        !unfed.length,
        unfed.length
          ? unfed.length + '基のエンジンに燃料が来ません。このままでは火がつきません'
          : 'すべてのエンジンに燃料がとどく'
      ],
      85,
      unfed.map(p => p.id),
      'unfed'
    );
  const motors = engines.filter(isElectric);
  if (motors.length) {
    const powered = viewParts.some(p => spec(p).battery || spec(p).solarPower || spec(p).generator);
    check(
      [
        powered,
        powered
          ? '電動プロペラに電気がとどく'
          : '電動プロペラに送る電気がありません：バッテリーか、発電する部品を足してください'
      ],
      85,
      motors.map(p => p.id),
      'unpowered'
    );
  }
  const doubled = state.flight ? [] : underEngine(viewParts);
  if (doubled.length)
    check(
      [false, 'エンジンの下に、もう1つエンジンが付いています：上のエンジンの噴射がふさがります'],
      86,
      doubled.map(p => p.id),
      'doubled'
    );
  // (A car on the pad is not to rise.)
  if (
    (state.flight?.environment ?? $('#environment', 'select').value) === 'land' &&
    engines.length &&
    !hasPoweredWheel(viewParts)
  )
    check(
      [
        (plan[0]?.seaTwr || 0) > 1,
        (plan[0]?.seaTwr || 0) > 1 ? 'まっすぐ上がれる力がある' : '推力より重く、発射台から上がりません'
      ],
      80,
      engines.filter(p => p.stage === plan[0]?.stage).map(p => p.id),
      'weak'
    );
  // A separator firing on the press that lights the engines it carries (stage-defaults.ts).
  const hazard = state.flight ? undefined : stagingHazards(state.parts)[0];
  if (hazard)
    check(
      [
        false,
        '段 ' +
          String(hazard.stage).padStart(2, '0') +
          '：点火と同時に切り離される部分があります · 右下の段で「分離」をあとの段へ'
      ],
      60,
      [],
      'cuts'
    );
  // An upper engine lit with the lower stage still under it (craft-restage.ts).
  const burns = state.flight ? undefined : earlyFires(state.parts)[0];
  if (burns)
    check(
      [
        false,
        '上の段のエンジンが、下の段を付けたまま点火します · 右下の段の警告を押すと、切り離しと同時になります'
      ],
      61,
      burns.engines,
      'burns'
    );
  // The parachute opens with an engine burning, or on the press meant for a separation. Before the first
  // press a craft on the pad is told as well: there is still time to take it back.
  const early =
    !state.flight || !state.flight.started ? chuteHazard(state.flight ? viewParts : state.parts) : null;
  if (early !== null)
    check(
      [
        false,
        '段 ' +
          String(early).padStart(2, '0') +
          '：パラシュートが点火・分離と同時に作動します · ' +
          (state.flight
            ? '飛行 →「組立棟へ戻って変える」で、右下の段から「傘」をいちばんあとの段へ'
            : '右下の段で「傘」を押して、いちばんあとの段へ')
      ],
      62,
      [],
      'chute'
    );
  // How fast it meets the ground under its parachutes, with all that no separation has taken off.
  if (!state.flight && start === 'land' && engines.length && viewParts.some(p => spec(p).parachute)) {
    const speed = touchdownSpeed(state.parts, PRIMARY),
      safe = speed < HARD;
    check(
      [
        safe,
        safe
          ? 'パラシュートで、秒速 ' + speed.toFixed(0) + ' m で降りる'
          : '秒速 ' + speed.toFixed(0) + ' m で着地して、何かこわれそう · パラシュートを足すと遅くなります'
      ],
      54,
      viewParts.filter(p => spec(p).parachute).map(p => p.id),
      'hard'
    );
  }
  // A ship that parts on cables: what would meet them (winch-ring.ts).
  const ring = state.flight ? undefined : state.parts.find(isWinchRing),
    caught = ring ? inTheWay(state.parts, ring) : [];
  if (caught.length)
    check(
      [false, 'ウインチリングで分かれて回るとき、ケーブルに当たる部品があります · 位置をずらすか、小さく'],
      45,
      caught,
      'cables'
    );
  // Whether the air turns it over on the way up (aero-stability.ts).
  if (climb && $('#environment', 'select').value === 'land') check(airCheck(state.parts, climb), 0);
  // Whether the nose comes back by itself when a gust lifts it: the air must take hold behind the mass.
  if (!state.flight && stability && start === 'runway' && engines.length)
    check(
      [
        stability.staticMargin > -0.03,
        stability.staticMargin > -0.03
          ? '機首がひとりでにもどる'
          : '空力点が重心より前にあり、機首があばれます · 主翼か尾翼をうしろへ'
      ],
      // (craft-will.ts has it, with what helps.)
      0,
      viewParts.filter(p => p.shape?.kind === 'wing' && Math.abs(p.p[0]) > 0.05).map(p => p.id),
      'margin'
    );
  // Whether it can hold and turn itself once it coasts in space (attitude-authority.ts).
  yield;
  const weakest = state.flight
    ? null
    : weakestStage(state.parts, ['land', 'runway'].includes($('#environment', 'select').value));
  if (weakest) check(attitudeCheck(weakest), 30);
  // Flight refreshes the checks on a timer and rebuilds them only when they change; the workshop
  // renders on edits and always rebuilds (its list of unfed engines has buttons).
  if (signatureChanged($('#checks', 'div'), state.flight ? JSON.stringify(warnings) : '') || !state.flight)
    $('#checks', 'div').innerHTML = warnings
      .map(([ok, s]) => `<div class="check ${ok ? '' : 'warn'}"><i>${ok ? '✓' : '!'}</i>${s}</div>`)
      .join('');
  tellFindings(
    'checks',
    state.flight
      ? []
      : warnings.flatMap(([ok, text]) =>
          ok || !grave.get(text)?.grave ? [] : [{text, grave: 40, ...grave.get(text)}]
        ),
    state.parts
  );
  showVerdict();
  if (!state.flight && unfed.length) {
    const list = document.createElement('details'),
      summary = document.createElement('summary');
    list.className = 'unfedEngines';
    summary.textContent = '燃料が来ないエンジン · ' + unfed.length + '基';
    list.append(summary);
    for (const engine of unfed) {
      const button = document.createElement('button');
      button.textContent = state.parts.indexOf(engine) + 1 + '. ' + spec(engine).code;
      button.title = partName(engine);
      button.onclick = () => {
        hooks.cancelPlacement();
        hooks.select(engine.id);
        workshopOverlays().fuelOverlay.show(state.parts, engine.id, objects);
        document.getElementById('fuelNetwork')?.setAttribute('aria-pressed', 'true');
        $('#selection', 'div').scrollIntoView({block: 'nearest'});
      };
      list.append(button);
    }
    $('#checks', 'div').append(list);
  }
  yield;
  const feedLines = [
    ...networks.groups
      .filter(g => g.engines.length)
      .map(g => {
        const capacity = g.tanks.reduce((s, p) => s + (spec(p).fuel ?? 0), 0),
          remaining = shown ? g.tanks.reduce((s, p) => s + (shown.fuel.get(p.id) || 0), 0) : capacity;
        return (
          '点火段 ' +
          Math.min(...g.engines.map(p => p.stage)) +
          ' · ' +
          g.engines.length +
          '基 · 燃料 ' +
          Math.round(remaining) +
          ' / ' +
          Math.round(capacity) +
          ' kg' +
          (g.tiers ? ' · 外側のタンクから消費' : '')
        );
      }),
    ...plan.map(
      p =>
        '段 ' +
        p.stage +
        ' · ' +
        (rockets.some(r => r.stage === p.stage)
          ? 'Δv ' + Math.round(rockets.find(r => r.stage === p.stage)?.dv ?? 0) + ' m/s · '
          : '') +
        (Math.abs(p.seaTwr - p.twr) > 0.01
          ? 'TWR 地' + p.seaTwr.toFixed(2) + ' / 空' + p.twr.toFixed(2)
          : 'TWR ' + p.twr.toFixed(2)) +
        (p.parallel ? ' · 並列燃焼のためΔvは概算' : '')
    )
  ];
  // The lines are kept and their text updated in place; they are recreated only when their number changes.
  const fuelInfo = $('#fuelInfo', 'div');
  if (fuelInfo.childElementCount !== feedLines.length)
    fuelInfo.replaceChildren(...feedLines.map(() => document.createElement('div')));
  for (const [i, line] of [...fuelInfo.children].entries()) setText(line, feedLines[i] ?? '');
  yield;
  renderStagingPanel($('#stages', 'div'), viewParts, {
    flight: state.flight,
    previewStage: designDiagnostics.previewStage,
    onPreview: stage => {
      designDiagnostics.preview(stage);
      updateInfo();
    },
    selected: state.flight ? null : state.selected,
    onSelect: id => {
      hooks.cancelPlacement();
      hooks.select(id);
      // The stage box then offers to move this part to another stage.
      if (!state.flight) updateInfo();
    },
    onStagePart: (ids, stage) => {
      if (state.flight) return;
      try {
        const next = ids.reduce(
            (parts, id) => editSymmetrySetting(parts, id, 'stage', stage, state.linkSymmetry),
            state.parts
          ),
          part = next.find(p => p.id === ids[0]);
        if (!part) throw Error('段の部品が見つかりません: ' + ids[0]);
        hooks.cancelPlacement();
        hooks.checkpoint();
        state.parts = next;
        stagedByHand(next.filter(p => p.stage === stage).map(p => p.id));
        hooks.rebuild();
        notify(partName(part) + ' を段 ' + String(stage).padStart(2, '0') + ' へ移しました');
      } catch (e) {
        notify(errorMessage(e));
      }
    },
    onStageInsert: (ids, at) => {
      if (state.flight) return;
      try {
        const next = insertStage(state.parts, new Set(ids), at),
          part = next.find(p => p.id === ids[0]);
        if (!part) throw Error('段の部品が見つかりません: ' + ids[0]);
        hooks.cancelPlacement();
        // A set alone in its stage dropped beside it: everything stands as it stood.
        if (next.every((p, i) => p.stage === state.parts[i].stage)) {
          notify('この部品は、もう自分だけの段にいます');
          return;
        }
        hooks.checkpoint();
        state.parts = next;
        stagedByHand(ids);
        hooks.rebuild();
        notify(partName(part) + ' の段を新しく作りました · 段 ' + String(part.stage).padStart(2, '0'));
      } catch (e) {
        notify(errorMessage(e));
      }
    },
    early: state.flight ? [] : earlyFires(state.parts),
    cuts: state.flight ? [] : stagingHazards(state.parts),
    onStageRepair: () => {
      if (state.flight) return;
      const {parts: later, moved} = lateFires(state.parts),
        cuts = stagingHazards(later),
        parts = cuts.length ? repairStaging(later) : later;
      if (!moved.length && !cuts.length) return;
      hooks.cancelPlacement();
      hooks.checkpoint();
      letStage(moved.flatMap(f => f.engines));
      state.parts = parts;
      hooks.rebuild();
      notify('段の順番を変えました' + restageWords(moved));
    }
  });
}
/** The check of the weakest stage that coasts in space: how long a 90° turn takes, and what is missing. */
/** The one line that says how the design stands; a press shows the parts it speaks of. */
const flownBy = (parts: readonly FlightPart[]): ReturnType<typeof recordOfCraft> => {
  try {
    return recordOfCraft(keyOf(parts), localStorage);
  } catch {
    return null;
  }
};
/** The figure of the craft as it stands, and of what it was before the last change. */
let farNow: {key: string; range: number} | null = null,
  farWas = 0;
/** That a change has made it carry less far, which a longer tank may do as well: the figure before it. */
function nearerThan(parts: readonly FlightPart[], {best, rough}: Verdict): string {
  if (rough || !best || !(best.range < Infinity)) return '';
  const key = keyOf(parts);
  if (farNow?.key !== key) {
    farWas = farNow?.range ?? 0;
    farNow = {key, range: best.range};
  }
  return farWas > best.range * 1.005 ? ' · 変える前は ' + kilometres(farWas) : '';
}
/** How far over the ground it carries, as it was judged by flying it; until then that it is being looked at. */
function shotFar(parts: readonly FlightPart[]): string {
  const now = reckoned(parts);
  if (now)
    return now.verdict
      ? reachWords(
          {
            ...now.verdict,
            best:
              now.verdict.best && !now.verdict.rough
                ? learned(now.verdict.best, flownBy(parts))
                : now.verdict.best
          },
          flownBy(parts)?.far
        ) + nearerThan(parts, now.verdict)
      : '';
  return reckoning(parts) ? '遠くへ撃てば 計算中…' : '';
}
/** How far it goes: a height, or an orbit; and to one who is out for an orbit what is left to it. Told, not judged. */
export function orbitReach(
  parts: Parameters<typeof heightStraightUp>[0],
  orbit: OrbitCapability | null,
  goes: boolean
): {value: string; more: string} {
  if (!orbit) return {value: '—', more: ''};
  if (orbit.verdict === 'enough') return {value: '軌道', more: goes ? '' : shotFar(parts)};
  if (orbit.verdict === 'heavy') return {value: '発射台の上', more: '推力より重い'};
  const left = Math.max(1, Math.round(orbit.need - orbit.have));
  // (So much of it stands in the wind that no figure for it is worth much.)
  if (orbit.verdict === 'drag') return {value: '空の途中', more: '風を受ける所が大きい'};
  const up = heightStraightUp(parts);
  return {
    value: up === Infinity ? '宇宙のかなた' : '高度 ' + height(up),
    more: goes ? '軌道まで あと ' + left.toLocaleString() + ' m/s' : shotFar(parts)
  };
}
/** What stands beside the lack of Δv: the way to a longer tank, and why a stronger engine has made it larger. */
let heavierNow = false,
  orbitWas: {lack: number; engines: string; mass: number; parts: unknown} | null = null;
function orbitHelp(cell: HTMLElement, lack: number | null, offered: boolean, limit: string): void {
  const {parts} = state,
    [tank] = parts
      .filter(p => p.shape?.kind === 'body' && !!spec(p).fuel)
      .sort((a, b) => (spec(b).fuel ?? 0) - (spec(a).fuel ?? 0)),
    engines = parts
      .filter(p => spec(p).thrust)
      .map(p => p.type)
      .sort()
      .join(),
    mass = weightOf(parts).mass;
  let more = document.querySelector<HTMLButtonElement>('#orbitMore'),
    why = document.querySelector<HTMLElement>('#orbitWhy');
  if (!more || !why) {
    more = document.createElement('button');
    more.type = 'button';
    more.id = 'orbitMore';
    more.textContent = 'タンクを伸ばす';
    more.title = 'いちばん大きなタンクを選び、引いて伸ばす矢印を光らせます';
    why = document.createElement('small');
    why.id = 'orbitWhy';
    const take = document.createElement('button');
    take.type = 'button';
    take.id = 'orbitTake';
    take.textContent = '軌道をめざす';
    take.title = '目標にして、軌道まであとどれだけかを数えます';
    take.onclick = () => takeAim('orbit');
    cell.append(more, take, why);
    for (const on of [onAim, onReckoned])
      on(() => {
        if (!state.flight && !state.atCenter) updateInfoLater();
      });
  }
  more.hidden = lack === null || !tank;
  $('#orbitTake', 'button').hidden = !offered;
  more.onclick = () => {
    if (!tank) return;
    hooks.cancelPlacement();
    hooks.select(tank.id);
    callHandles('arrow');
    notify('光っている矢印を引くと、タンクが伸びます');
  };
  // Said until the craft is changed again.
  if (orbitWas?.parts !== parts) {
    const heavier =
      lack !== null &&
      !!orbitWas?.engines &&
      orbitWas.engines !== engines &&
      lack > orbitWas.lack + 50 &&
      mass > orbitWas.mass + 50;
    heavierNow = heavier;
    orbitWas = {lack: lack ?? 0, engines, mass, parts};
  }
  why.textContent =
    limit || (lack !== null && heavierNow ? 'エンジンが重くなった分、軌道まで遠くなりました' : '');
  why.hidden = !why.textContent;
}
function showVerdict() {
  const found = state.flight || !state.parts.length ? [] : findings(),
    [worst] = found,
    launch = $('#launch', 'button');
  onFindings(showVerdict);
  showCraftSummary(
    $('#inspector', 'aside'),
    state.flight || !state.parts.length ? null : craftSummary(found),
    () => {
      if (worst?.gear) showGearStrip();
      if (worst?.parts?.length) showParts(worst.parts);
    }
  );
  // (The button itself bears no mark: one may try any craft at any time.)
  launch.title = worst && worst.grave >= 50 ? craftSummary(found).text : '';
}
function attitudeCheck({stage, mass, turn, turnRcs, without, helps}: StageAuthority): [boolean, string] {
  const time = (s: number) => (s < 3600 ? formatDuration(s) : '1時間以上');
  if (turn <= TURN_LIMIT)
    return [
      true,
      'SASで向きを変えて止まれる · 90°に ' +
        time(turn) +
        (without === null ? '' : '（リアクションホイールなしなら ' + time(without) + '）')
    ];
  if (turnRcs !== null && turnRcs <= TURN_LIMIT)
    return [true, 'RCSを入れれば向きを変えて止まれる · 90°に ' + time(turnRcs)];
  return [
    false,
    '段 ' +
      String(stage).padStart(2, '0') +
      '：噴射していない間、SASでは向きを変えきれません（' +
      (mass / 1000).toFixed(1) +
      ' t · 90°に ' +
      time(turnRcs ?? turn) +
      '） · ' +
      (helps
        ? '「' +
          partName({type: helps.type, shape: undefined}) +
          '」かRCSを足す。ホイールなら 90°に ' +
          time(helps.turn)
        : 'ホイールかRCSを追加')
  ];
}
/** How slowly its wings carry the craft, and whether both sides do alike. */
function sidedness(parts: Parameters<typeof weightOf>[0]) {
  const weight = weightOf(parts);
  return {slowest: slowestOf(parts, weight), sides: sidesOf(parts, weight)};
}
export function updateInfo() {
  follow.drop('figures');
  updateCraftWill();
  refreshPanels();
  designStatistics();
}
/** The same after the next picture, and whatever else the panels show of the craft. */
export function updateInfoLater(more?: () => void) {
  follow.later('figures', function* () {
    updateCraftWill();
    yield;
    refreshPanels();
    yield;
    yield* figuresInSteps();
  });
  if (more)
    follow.later('lists', function* () {
      more();
    });
}
/** All of that at once. */
export const finishInfo = (): void => follow.finish();
let powerParts: HTMLDetailsElement | null = null;
const SUN_TEXT = {
  folded: '太陽翼をたたんでいます',
  none: '',
  night: '夜',
  shadow: '天体の影の中',
  edge: 'パネルが太陽を向いていない',
  lit: ''
};
/** The electricity part by part under the vessel's power line, while in flight. */
function updatePowerParts(f: Flight | null): void {
  if (!powerParts) {
    powerParts = document.createElement('details');
    powerParts.id = 'powerParts';
    powerParts.append(document.createElement('summary'), document.createElement('div'));
    powerParts.open = true;
    $('#powerInfo', 'p').after(powerParts);
  }
  if (powerParts.hidden !== !f) powerParts.hidden = !f;
  if (!f) return;
  const {uses, sources, sun} = powerReport(f),
    row = (line: PowerLine, sign: string) =>
      [
        line.name + (line.count > 1 ? ' ×' + line.count : ''),
        sign + line.rate.toFixed(2) + ' / 最大 ' + line.most.toFixed(1)
      ] as const,
    rows = [
      ...uses.map(l => row(l, '−')),
      ...(sources.length ? sources.map(l => row(l, '+')) : [['発電する部品', 'なし'] as const]),
      ...(SUN_TEXT[sun] ? [['発電しない理由', SUN_TEXT[sun]] as const] : [])
    ],
    [summary, list] = powerParts.children;
  setText(summary, '電力の内訳（EC/s）');
  while (list.childElementCount > rows.length) list.lastElementChild?.remove();
  while (list.childElementCount < rows.length) {
    const line = document.createElement('p');
    line.append(document.createElement('span'), document.createElement('b'));
    list.append(line);
  }
  for (const [i, [name, value]] of rows.entries()) {
    const [label, figure] = list.children[i].children;
    setText(label, name);
    setText(figure, value);
  }
}
