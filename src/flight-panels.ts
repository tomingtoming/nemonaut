// Flight and design panels: mounting of the part windows and of the
// flight panels with their callbacks, in the original order (the panel DOM chain capture → descent → flight
// layout → descent window → ascent → departure, return depends on it). app.ts calls mountPartWindowPanels and
// mountFlightPanels at their original places; other modules read the handles through the getters. Calls up
// into app.ts through app-hooks. No import-time side effects.
import {transit} from './transition-veil.js';
import {mountManeuverPanel} from './maneuver-panel.js';
import {mountOrbitalAscent} from './orbital-ascent-panel.js';
import {mountRocketLanding} from './rocket-landing-panel.js';
import {mountCruisePanel} from './cruise-panel.js';
import {mountLightPanel} from './light-panel.js';
import {mountTetherPanel} from './tether-panel.js';
import {mountRunwayPanel} from './runway-panel.js';
import {mountFlightPause} from './flight-pause.js';
import {mountDockingWindow} from './docking-window.js';
import {mountDeliveryPanel} from './delivery-panel.js';
import {mountAeroPanel} from './aero-panel.js';
import {mountBuoyancyPanel} from './buoyancy-panel.js';
import {mountApart} from './workshop-apart.js';
import {mountDesignPartWindows} from './design-part-windows.js';
import {mountPartWindows} from './part-windows.js';
import {frameTrackedVessel} from './camera-up.js';
import {updateFlightControls} from './flight-controls.js';
import {mountStageVisibility} from './stage-visibility.js';
import {mountDesignDiagnostics} from './design-diagnostics-panel.js';
import {mountDeparturePanel} from './departure-panel.js';
import {mountReturnPanel} from './return-panel.js';
import {mountAscentPanel} from './ascent-panel.js';
import {mountFlightLayout} from './flight-layout.js';
import {mountAutoWarp} from './auto-warp-ui.js';
import {announceWarp} from './warp-gate.js';
import {mountDescentPanel} from './descent-panel.js';
import {mountCapturePanel} from './capture-panel.js';
import {selectWorldVessel} from './world-operations.js';
import {fleet, canControl} from './fleet.js';
import {bodyUp} from './celestial.js';
import type {ThrustOverlay} from './thrust-overlay.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage, notify} from './ui-common.js';
import {viewPoint} from './view-point.js';
import {sceneCore, editorMarkers, selectionOverlays, objects, flightFocus} from './scene.js';
import {applySetting, applyActionGroup, deleteSelected, select, shelvePart} from './workshop-select.js';
import {openPaint} from './workshop-paint.js';
import {cancelPlacement, pickUp} from './workshop-place.js';
import {mountShapePanel} from './shape-panel.js';
import {deleteLabel} from './goes-along.js';
import {twinOffer} from './symmetry-field.js';
import {symmetryTargets} from './symmetry.js';
import {mountPose, standInMiddle, standsAside} from './part-pose.js';
import {moonStepNode, type MoonStepKind} from './moon-mission.js';
import {fixGuidedPlan} from './orbit-map-ui.js';
import {keys, physicsClock} from './flight-shared.js';
/** The reason an autopilot stops with when another one takes the vessel. */
const OTHER_PILOT = '別の自動操縦を開始';
export type PartWindowPanels = {
  partWindows: ReturnType<typeof mountPartWindows>;
  designPartWindows: ReturnType<typeof mountDesignPartWindows>;
};
export type FlightPanels = {
  capturePanel: ReturnType<typeof mountCapturePanel>;
  descentPanel: ReturnType<typeof mountDescentPanel>;
  runwayPanel: ReturnType<typeof mountRunwayPanel>;
  maneuverPanel: ReturnType<typeof mountManeuverPanel>;
  orbitalPanel: ReturnType<typeof mountOrbitalAscent>;
  landingPanel: ReturnType<typeof mountRocketLanding>;
  cruisePanel: ReturnType<typeof mountCruisePanel>;
  lightPanel: ReturnType<typeof mountLightPanel>;
  tetherPanel: ReturnType<typeof mountTetherPanel>;
  flightPause: ReturnType<typeof mountFlightPause>;
  dockingWindow: ReturnType<typeof mountDockingWindow>;
  ascentPanel: ReturnType<typeof mountAscentPanel>;
  departurePanel: ReturnType<typeof mountDeparturePanel>;
  stageVisibility: ReturnType<typeof mountStageVisibility>;
  deliveryPanel: ReturnType<typeof mountDeliveryPanel>;
  buoyancyPanel: ReturnType<typeof mountBuoyancyPanel>;
  aeroPanel: ReturnType<typeof mountAeroPanel>;
  designDiagnostics: ReturnType<typeof mountDesignDiagnostics>;
  returnPanel: ReturnType<typeof mountReturnPanel>;
};
let windows: PartWindowPanels | null = null,
  mounted: FlightPanels | null = null;
export function partWindowPanels(): PartWindowPanels {
  if (!windows) throw Error('部品ウィンドウがまだ作られていません');
  return windows;
}
export function flightPanels(): FlightPanels {
  if (!mounted) throw Error('飛行パネルがまだ作られていません');
  return mounted;
}
/** Why the guide to the Moon or back found no plan, by what is missing: Δv, the orbit or the moment. */
const noPlan = (kind: MoonStepKind) => (error: unknown) => {
  const f = state.flight;
  if (f?.orbit)
    try {
      moonStepNode(f, f.orbit, kind);
    } catch (reason) {
      return errorMessage(reason);
    }
  return errorMessage(error);
};
/** An operation needs normal speed; said only when the warp was faster. */
function toNormalSpeed(why: string): void {
  const warp = $('#warp', 'select');
  if (Number(warp.value) > 1) announceWarp(why);
  warp.value = '1';
  physicsClock.reset();
}
/**
 * A part is about to be operated by the player (part window, action group): the automatic burn and the
 * orbital ascent stop, held keys are dropped, and time returns to normal speed.
 */
export function beforePartOperation(): void {
  const {maneuverPanel, orbitalPanel, landingPanel, lightPanel} = flightPanels();
  maneuverPanel.stop('部品操作');
  landingPanel.stop('部品操作');
  lightPanel.stop('部品操作');
  orbitalPanel.stop('部品操作');
  keys.clear();
  toNormalSpeed('通常速度へ：部品操作');
}
export function mountPartWindowPanels(): PartWindowPanels {
  const {partHover} = selectionOverlays();
  const partWindows = mountPartWindows(
    () => state.flight,
    beforePartOperation,
    id => {
      const object = id && objects.get(id);
      partHover.visible = !!object;
      if (object) partHover.setFromObject(object);
    },
    (next, message) => {
      hooks.refreshDockedFlight(next);
      if (message) notify(message);
    }
  );
  const designPartWindows = mountDesignPartWindows(
    () => (!state.flight && !state.atCenter ? state.parts : null),
    (id, key, value, linked) => applySetting(key, value, id, linked),
    id => {
      const object = id && objects.get(id);
      partHover.visible = !!object;
      if (object) partHover.setFromObject(object);
    },
    (id, operation, group, linked) => applyActionGroup(id, operation, group, linked),
    openPaint,
    [
      {
        label: '中央に立てる',
        title: '胴体のまん中に、まっすぐ立てます。舵もいっしょに動きます',
        only: standsAside,
        stays: true,
        run: standInMiddle
      },
      {
        label: '動かす',
        title: '付いている部品ごと外して、付けなおす（ドラッグでも）',
        run: id => pickUp(id, false)
      },
      {
        label: '複製',
        title: '付いている部品と塗装ごと写しを手に取る（Alt+クリック、Ctrl+D）',
        run: id => pickUp(id, true)
      },
      {label: '棚へ', title: '付いている部品ごと、部品一覧の下の棚にしまう', run: shelvePart},
      {
        label: deleteLabel,
        title: '付いている部品ごと外す。対称の組はいっしょに（Delete / ⌫）',
        danger: true,
        run: id => {
          hooks.select(id);
          deleteSelected();
        }
      },
      {
        label: 'この1つだけ削除',
        title: '対称の相手は残して、この部品だけ外す',
        danger: true,
        only: id => symmetryTargets(state.parts, id, state.linkSymmetry).length > 1,
        run: id => {
          hooks.select(id);
          deleteSelected(true);
        }
      }
    ],
    (id, linked) =>
      mountShapePanel(
        id,
        () => state.parts.find(p => p.id === id),
        () => state.parts,
        linked
      ),
    mountPose,
    twinOffer,
    mountApart
  );
  windows = {partWindows, designPartWindows};
  return windows;
}
/** Mounts the flight panels in their original order; the thrust overlay is created by app.ts with the scene. */
export function mountFlightPanels(thrustOverlay: ThrustOverlay): FlightPanels {
  const {scene, controls} = sceneCore(),
    {comMarker} = editorMarkers();
  const capturePanel = mountCapturePanel(
    $('#transferPanel', 'section'),
    () => state.flight,
    message => {
      hooks.syncFlightControls();
      notify(message);
    },
    fixGuidedPlan,
    noPlan('capture')
  );
  const descentPanel = mountDescentPanel(
    $('#capturePanel', 'section'),
    () => state.flight,
    () => hooks.syncFlightControls()
  );
  mountFlightLayout();
  mountAutoWarp(document);
  descentPanel.mountWindow();
  const runwayPanel = mountRunwayPanel(document, () => ({flight: state.flight, atCenter: state.atCenter}));
  const maneuverPanel = mountManeuverPanel(
    document,
    () => ({flight: state.flight, atCenter: state.atCenter}),
    {
      sync: () => {
        if (state.flight) hooks.syncFlightControls();
      },
      claim: () => {
        orbitalPanel.stop(OTHER_PILOT);
        landingPanel.stop(OTHER_PILOT);
        cruisePanel.stop(OTHER_PILOT);
        lightPanel.stop(OTHER_PILOT);
        keys.clear();
        toNormalSpeed('通常速度へ：自動噴射を開始');
      }
    }
  );
  const orbitalPanel = mountOrbitalAscent(
    document,
    () => ({flight: state.flight, atCenter: state.atCenter}),
    {
      sync: () => {
        if (state.flight) hooks.syncFlightControls();
      },
      onRemoved: id => {
        const object = objects.get(id);
        if (object) object.visible = false;
      },
      attention: why => toNormalSpeed('通常速度へ：' + why),
      claim: () => {
        maneuverPanel.stop(OTHER_PILOT);
        landingPanel.stop(OTHER_PILOT);
        cruisePanel.stop(OTHER_PILOT);
        lightPanel.stop(OTHER_PILOT);
        keys.clear();
        toNormalSpeed('通常速度へ：自動投入を開始');
      }
    }
  );
  const landingPanel = mountRocketLanding(
    document,
    () => ({flight: state.flight, atCenter: state.atCenter}),
    {
      sync: () => {
        if (state.flight) hooks.syncFlightControls();
      },
      onRemoved: id => {
        const object = objects.get(id);
        if (object) object.visible = false;
      },
      claim: () => {
        maneuverPanel.stop(OTHER_PILOT);
        orbitalPanel.stop(OTHER_PILOT);
        cruisePanel.stop(OTHER_PILOT);
        lightPanel.stop(OTHER_PILOT);
        keys.clear();
        toNormalSpeed('通常速度へ：自動着陸を開始');
      }
    }
  );
  const cruisePanel = mountCruisePanel(document, () => ({flight: state.flight, atCenter: state.atCenter}), {
    sync: () => hooks.syncFlightControls(),
    notice: text => notify(text),
    claim: () => {
      maneuverPanel.stop(OTHER_PILOT);
      orbitalPanel.stop(OTHER_PILOT);
      landingPanel.stop(OTHER_PILOT);
      lightPanel.stop(OTHER_PILOT);
      toNormalSpeed('通常速度へ：自動操縦を開始');
    }
  });
  const lightPanel = mountLightPanel(document, () => (state.atCenter ? null : state.flight), {
    sync: () => {
      if (state.flight) hooks.syncFlightControls();
    },
    claim: () => {
      maneuverPanel.stop(OTHER_PILOT);
      orbitalPanel.stop(OTHER_PILOT);
      landingPanel.stop(OTHER_PILOT);
      cruisePanel.stop(OTHER_PILOT);
      keys.clear();
    }
  });
  const tetherPanel = mountTetherPanel(document, () => (state.atCenter ? null : state.flight), {
    sync: () => {
      if (state.flight) hooks.syncFlightControls();
    },
    claim: () => {
      maneuverPanel.stop(OTHER_PILOT);
      orbitalPanel.stop(OTHER_PILOT);
      landingPanel.stop(OTHER_PILOT);
      cruisePanel.stop(OTHER_PILOT);
      lightPanel.stop(OTHER_PILOT);
      keys.clear();
    }
  });
  const flightPause = mountFlightPause(document, {
    keys,
    clock: physicsClock,
    onChange: () => {
      if (state.flight) updateFlightControls(document, state.flight);
    }
  });
  const dockingWindow = mountDockingWindow(() => state.flight);
  const ascentPanel = mountAscentPanel(
    $('#descentPanel', 'section'),
    () => state.flight,
    () => hooks.syncFlightControls()
  );
  const departurePanel = mountDeparturePanel(
    $('#ascentPanel', 'details'),
    () => state.flight,
    message => {
      hooks.syncFlightControls();
      if (message) notify(message);
    },
    fixGuidedPlan,
    noPlan('departure')
  );
  const stageVisibility = mountStageVisibility(() => objects);
  const deliveryPanel = mountDeliveryPanel(
    document,
    () => ({
      flight: state.flight,
      world: state.parkedWorld,
      history: state.parkedWorld?.history ?? [],
      practice: !!state.practiceSession,
      atCenter: state.atCenter
    }),
    notify,
    probeId => {
      try {
        if (state.practiceSession) return;
        if (!state.flight) {
          const world = state.parkedWorld,
            target = world?.vessels.find(v => v.parts.some(p => p.id === probeId));
          if (!world || !target) throw Error('観測機が見つかりません');
          const selection = selectWorldVessel(world, target.vesselId, {
            observe: !canControl({parts: target.parts, crashed: target.state.crashed})
          });
          void transit('飛行を再開しています…', () => {
            try {
              hooks.resumeFromCenter(selection);
            } catch (error) {
              notify(errorMessage(error));
            }
          });
        } else {
          const target = fleet(state.flight).find(v => v.parts.some(p => p.id === probeId));
          if (!target) throw Error('観測機が見つかりません');
          if (canControl(target)) {
            void transit('操縦する機体を切り替えています…', () => hooks.switchVessel(target));
          } else {
            state.trackedDebris = target;
            const focus = viewPoint(target);
            frameTrackedVessel(controls, focus, bodyUp(focus, state.flight.universalTime));
            flightFocus.copy(focus);
            hooks.updateDebrisList();
          }
        }
      } catch (error) {
        notify(errorMessage(error));
      }
    }
  );
  const buoyancyPanel = mountBuoyancyPanel(
    document,
    scene,
    () => ({parts: state.parts, flight: state.flight, atCenter: state.atCenter}),
    comMarker
  );
  const {aeroMarker} = editorMarkers(),
    showAero = (open: boolean) => {
      aeroMarker.visible = open;
      $('#aero', 'button').classList.toggle('active', open);
      // One centre says nothing without the other.
      if (open && !comMarker.visible) $('#com', 'button').click();
    },
    aeroPanel = mountAeroPanel(() => showAero(false));
  $('#aero', 'button').onclick = () => showAero(aeroPanel.toggle());
  const designDiagnostics = mountDesignDiagnostics(
    $('#checks', 'div'),
    () => ({parts: state.parts, flight: state.flight}),
    id => {
      cancelPlacement();
      select(id);
      $('#selection', 'div').scrollIntoView({block: 'nearest'});
    },
    balance => thrustOverlay.update(balance),
    ids => stageVisibility.update(ids)
  );
  const returnPanel = mountReturnPanel(
    $('#ascentPanel', 'details'),
    () => state.flight,
    message => {
      hooks.syncFlightControls();
      if (message) notify(message);
    },
    {isPractice: () => !!state.practiceSession, fix: fixGuidedPlan, why: noPlan('return')}
  );
  mounted = {
    capturePanel,
    descentPanel,
    runwayPanel,
    maneuverPanel,
    orbitalPanel,
    landingPanel,
    cruisePanel,
    lightPanel,
    tetherPanel,
    flightPause,
    dockingWindow,
    ascentPanel,
    departurePanel,
    stageVisibility,
    deliveryPanel,
    buoyancyPanel,
    aeroPanel,
    designDiagnostics,
    returnPanel
  };
  return mounted;
}
