import {updateWheelArrows} from './wheel-arrows.js';
import {updateGauges} from './gauges-ui.js';
import {advanceLight, lightBlocker, lightBurns} from './light-cruise.js';
import {setTetherGrain} from './tether.js';
import {TetherView, updateTether} from './tether-panel.js';
import {followBlasts} from './blast-aftermath.js';
import {turnover, TurnoverStop} from './light-turnover.js';
import type {CoastOptions} from './coast-flight.js';
import {updateSolarVisual} from './solar-wing-visual.js';
import {followFilm, restFilm} from './film-wing.js';
import {startAtMoon} from './flight-environments.js';
import {named} from './body-names.js';
import {centreView, centreWhole} from './workshop-centre.js';
import {placeRunwayMark} from './runway-sign.js';
import {
  warpRefusal,
  burnWarpRefusal,
  ascentWarpRefusal,
  standingRefusal,
  StandingWarp
} from './warp-refusal.js';
import {shootsNow} from './shoots-now.js';
import {groundTurn, roadTurn} from './chase-view.js';
import {behindView, viewRound} from './behind-view.js';
import {BurnCourtesy} from './burn-courtesy.js';
import {airEntry, airLead, AirStop} from './air-entry.js';
import {setWarpGate, announceRefusal, announceWarp, warpNews, warpRefusedAt} from './warp-gate.js';
import {shotDue, takePicture} from './survey-camera.js';
import {guarded, instrumentsDue, instrumentTick, refreshInstruments} from './instrument-tick.js';
import {nodeTiming} from './node-timing.js';
import {autopilotFlying} from './flight-readouts.js';
import {showBrakeState} from './flight-controls.js';
import {
  rollCommand,
  throttleUp,
  throttleDown,
  keyAxis,
  pitchKeys,
  yawCommand,
  stabilizerTrimKeys
} from './flight-keyboard.js';
import {overWater, surfaceOrientation} from './surface-frame.js';
import {
  applyShadowFit,
  fitShadow,
  nearShadow,
  partsRadius,
  restingShadow,
  resizeShadowMap
} from './flight-shadows.js';
import {lightFlight, lightWorkshop} from './flight-lighting.js';
import {SUNLIGHT, faceSun} from './sunlight.js';
import {manualTranslation} from './flight-input.js';
import {pushesAhead, rcsState} from './rcs-keys.js';
import {pilotRoll} from './port-scope.js';
import {portGuidance} from './port-navigation.js';
// The per-frame loop: audio, failure captions, the space center
// render, throttle keys, time warp and coasting, physics stepping with the autopilots and docking, part and
// parachute visuals, debris, camera follow, the HUD and its 250 ms refresh, pause and rendering.
// No import-time side effects; app.ts calls startFrameLoop where it requested the first frame.
import * as T from 'three';
import {markWreckVisual} from './failure-visuals.js';
import {failureOwner, isStranger, meetFleet, type mountFailureLog} from './failure-feedback.js';
import {failureCaption} from './failure-events.js';
import {burningWarning} from './still-burning.js';
import {syncCargoVisual} from './cargo-geometry.js';
import {setGimbal} from './actuators.js';
import {updateDetail} from './detail-levels.js';
import {hiddenIn, shellAbout, stowedLeg} from './enclosed.js';
import {updateStowedLeg} from './leg-stow.js';
import {frameParts} from './frame-parts.js';
import {awaitShaders, drawWhenReady, pictureShown, shadersPending} from './shader-gate.js';
import {syncPools} from './craft-batch.js';
import {engineShrouds, syncEngineShrouds, drawnGimbal, type EngineShroudSpec} from './engine-shrouds.js';
import {updateFlightEffects} from './flight-fx.js';
import {showHistory} from './flown-show.js';
import {drawBand, followBand} from './kompeito-ui.js';
import {chuteName} from './recovery.js';
import {
  constrainSurfaceCamera,
  orbitByArrows,
  zoomByKeys,
  cameraKeyView,
  groundPolarLimit,
  CAMERA_GROUND_MARGIN
} from './camera-up.js';
import {LANDED, LUNAR_BRAKING, physicalWarpStop} from './physics-clock.js';
import {hangsFromChute} from './recovery.js';
import {formatUniversalTime} from './universal-time.js';
import {canControl, fleet} from './fleet.js';
import {onSteeredWheels, releaseBrakeForDrive} from './vessel-controls.js';
import {spec, typeOnly} from './catalog.js';
import type {FlightPart} from './core.js';
import {closest, element, setText, setTitle} from './dom.js';
import {followDive, SUBMERGED, waterDepth} from './dive-record.js';
import {depthTip, situation} from './flight-situation.js';
import {sasCaption} from './attitude-state.js';
import {formatAltitude, formatFixed} from './orbit-readout.js';
import {formatDuration} from './orbit-plan.js';
import {bodyAltitude, bodyState, bodyUp, referenceBody} from './celestial.js';
import {groundHeight, hasRelief, skylineFrom} from './terrain.js';
import {state} from './app-state.js';
import {stayInHall, stepView} from './workshop-view.js';
import {showing} from './hall-light.js';
import {stepShow} from './show-view.js';
import {updateSecondView} from './second-view.js';
import {$, errorMessage, notify} from './ui-common.js';
import {currentFlight, currentWorldRuntime, vesselCenter, flightCenter} from './current-flight.js';
import {followed} from './view-point.js';
import {sceneCore, selectionOverlays, objects, flightFocus, setCameraUp} from './scene.js';
import {assets} from './asset-loader.js';
import {
  updateGearVisual,
  updateRCSVisual,
  updateScrewVisual,
  updateLight,
  updateStrutVisual,
  updateWingSurfaces
} from './part-visuals.js';
import {updateFan} from './turbofan-visuals.js';
import {
  viewMoonGround,
  updateWorldGeometry,
  warmFlightWorld,
  planetMaterial,
  patchMaterial
} from './flight-world.js';
import {updateFlightChallenges} from './exploration-ui.js';
import {asideInHand, updatePlacementCopies} from './workshop-place.js';
import {showAside} from './workshop-aside.js';
import {updateGearStrip} from './gear-strip.js';
import {updateEngineOffer} from './engine-cover-offer.js';
import {updateStepOffer} from './step-offer.js';
import {updatePartRow} from './part-row.js';
import {updateFirstBuild} from './first-build.js';
import {keepWhole} from './whole-view.js';
import {updateReferences} from './reference-picture.js';
import {fadeRest} from './outline-fade.js';
import {updateShapeHandles} from './shape-handles.js';
import {dockingPilot} from './docking-ui.js';
import {isGone} from './gone.js';
import {updateOrbit, updateOrbitDetail, orbitMapOpen, moveOrbitMapByKeys} from './orbit-map-ui.js';
import {keys, physicsClock, gameAudio as flightAudio} from './flight-shared.js';
import {flightPanels} from './flight-panels.js';
import {updateInfo} from './info-hub.js';
import {showCanopy} from './fallen-canopy.js';
import {
  parachuteVisuals,
  allDebris,
  forgetDebrisVisuals,
  updateDebrisVisuals,
  controlName
} from './flight-visuals.js';
import {keptVessels, letGo} from './let-go.js';
import {
  coastBlockerText,
  showCoastBlocker,
  updateDebrisList,
  updateNavigation,
  updateSpeed
} from './flight-hud.js';
import {cameraKeys} from './keyboard-input.js';
import {bodyView} from './body-view.js';
import {metrics} from './metrics.js';
import {POINT_LEAD, RailsRetry} from './auto-warp.js';
import {RealWarp} from './real-warp.js';
import {
  autoWarpStatus,
  burnApproach,
  pointApproach,
  stepAutoWarp,
  warpingToBurn,
  warpingToPoint,
  warpToPoint
} from './auto-warp-ui.js';
import {turnSeconds} from './chain-flight.js';
import {coastAnchor, coastBlocker, coastFallback, coastProximity, isParked} from './coast-flight.js';
import {attitudeHeld} from './pilot-takeover.js';
import {steering, stepSteering} from './steered-attitude.js';
import {waitForPower} from './autopilot-power.js';
import {economise} from './skin-economy.js';
import {playerName} from './player-name.js';
import {noteMoment} from './flight-record.js';
/** Starts the loop: requests the first frame. The failure visuals and log are created by app.ts at their original places. */
/** Whether a part of any vessel stands inside something closed, where nobody sees it (enclosed.ts). */
function unseen(): (id: string) => boolean {
  const inside = state.flight
    ? [state.flight, ...allDebris(state.flight)].map(f => hiddenIn(f.parts))
    : [hiddenIn(state.parts)];
  return id => inside.some(ids => ids.has(id));
}
let behindAt = 0;
/** The eye goes on behind the craft, over the ground, at the distance the player has chosen. */
function followBehind(f: ReturnType<typeof currentFlight>, now: number): void {
  const {camera, controls} = sceneCore(),
    time = f.universalTime,
    body = referenceBody(flightFocus, time),
    over = (at: T.Vector3) =>
      bodyAltitude(at, time, body) - (overWater(at, time, body) ? 0 : groundHeight(at, time, body)),
    // Under water the view goes down with the craft.
    dived = over(flightFocus) < 0,
    distance = camera.position.distanceTo(controls.target),
    seen = behindView.step(
      f,
      Math.min(0.1, (now - behindAt) / 1000),
      distance,
      offset => dived || over(offset.add(flightFocus)) > Math.max(CAMERA_GROUND_MARGIN, camera.near * 2)
    );
  if (!seen) return;
  setCameraUp(seen.up);
  controls.target.copy(flightFocus);
  camera.position.copy(flightFocus).add(seen.offset);
}
/** What the translation keys do now: whether H and N push, and which way is up for the pilot at the port. */
function translationNow(f: ReturnType<typeof currentFlight>): {ahead: boolean; roll: number} {
  if (!keys.size) return {ahead: false, roll: 0};
  const {navigationTarget, dockingPorts} = f,
    guide =
      f.portTranslationEnabled && dockingPorts
        ? portGuidance(f, dockingPorts.own, navigationTarget, dockingPorts.target)
        : null;
  return {ahead: pushesAhead(rcsState(f)), roll: guide ? pilotRoll(f, guide) : 0};
}
export function startFrameLoop(failureLog: ReturnType<typeof mountFailureLog>) {
  const announcedFailures = new Set();
  // The flight HUD elements the loop reads and writes. They are static in index.html and are looked up
  // once, at the first flight frame.
  const lookUp = () => ({
    throttle: $('#throttle', 'input'),
    warp: $('#warp', 'select'),
    warpStatus: $('#warpStatus', 'small'),
    brake: $('#brake', 'button'),
    sas: $('#sas', 'button'),
    trim: $('#trim', 'input'),
    trimVal: $('#trimVal', 'b'),
    portPower: $('#portPower', 'select'),
    precisionControl: $('#precisionControl', 'button'),
    chuteStatus: $('#chuteStatus', 'small'),
    aeroFlight: $('#aeroFlight', 'small'),
    alt: $('#alt', 'strong'),
    altName: element(closest($('#alt', 'strong'), 'div', 'div'), ':scope > small', 'small'),
    altUnit: $('#alt + span', 'span'),
    speed: $('#speed', 'strong'),
    navigationFrame: $('#navigationFrame', 'button'),
    navigationAuto: $('#navigationAuto', 'button'),
    vspeed: $('#vspeed', 'strong'),
    throttleVal: $('#throttleVal', 'b'),
    activeVessel: $('#activeVessel', 'span'),
    universalTime: $('#universalTimeValue', 'span'),
    flightStatus: $('#flightStatus', 'span'),
    stage: $('#stage', 'button'),
    stageBurning: $('#stageBurning', 'small')
  });
  let found: ReturnType<typeof lookUp> | null = null;
  // Flight.parts is replaced, never edited in place, when parts leave the vessel (staging, fracture), so the
  // array itself keys what was derived from it.
  const partById = new Map<string, FlightPart>();
  let shroudParts: readonly FlightPart[] | null = null,
    shroudSpecs: EngineShroudSpec[] = [];
  let shadowParts: readonly FlightPart[] | null = null,
    shadowRadiusOfParts = 0;
  /** The stops before burns flown by hand that were made already. */
  const courtesy = new BurnCourtesy(),
    airStop = new AirStop(),
    turnStop = new TurnoverStop(),
    tetherView = new TetherView();
  const realWarp = new RealWarp(),
    standing = new StandingWarp();
  /** The flight the last frame showed, and its time then. */
  let viewed: object | null = null,
    viewedAt = 0,
    /** Where the car that is viewed pointed at the last picture. */
    drove: T.Vector3 | null = null;
  /** After the rails refused, automatic warp steps for a while (auto-warp.ts). */
  const rails = new RailsRetry();
  /** The warp that another craft holds up, to go back to. */
  let wish: {level: number; asked: number} | null = null;
  /** Why they refused. */
  let railsWhy = '';
  /** The plan 「噴射前まで早送り」 was on its way to at the last frame. */
  let approaching: object | null = null;
  /** The warp line without its numbers, as last written. */
  let warpLineKind = '';
  let shownHeat: 'ok' | 'warning' | 'over' = 'ok';
  let shownFlight: object | null = null;
  let shownMode: 'centre' | 'flight' | 'workshop' | null = null;
  function animate(now: number) {
    requestAnimationFrame(animate);
    if (shadersPending()) {
      // (No time passes in the world meanwhile.)
      state.last = now;
      return;
    }
    frameParts.mark?.('start');
    const mode = state.atCenter ? 'centre' : state.flight ? 'flight' : 'workshop';
    metrics.frame(mode);
    const {pipeline, renderer, scene, viewport, camera, controls, ambient, sun, craftRoot} = sceneCore(),
      {highlight, partHover} = selectionOverlays(),
      {
        maneuverPanel,
        orbitalPanel,
        landingPanel,
        cruisePanel,
        lightPanel,
        tetherPanel,
        flightPause,
        deliveryPanel
      } = flightPanels(),
      gameAudio = flightAudio();
    // A scene change loads and compiles for a while: the frame-time governors skip those frames.
    if (mode !== shownMode || shownFlight !== state.flight) {
      // (What a new place or another flight is drawn with is linked beside the page, not in its first picture.)
      if (mode !== 'centre') awaitShaders();
      shownMode = mode;
      shownFlight = state.flight;
      pipeline.settle(now);
      state.centerView?.pipeline.settle(now);
    }
    gameAudio.update(state.flight, state.atCenter, flightPause.paused || flightPause.held, {
      hall: state,
      eye: camera.position.distanceTo(controls.target),
      warp: found ? Number(found.warp.value) : 1
    });
    if (state.flight) meetFleet(state.flight);
    let chuteGone = false;
    if (state.flight && !state.atCenter)
      for (const v of [state.flight, ...allDebris(state.flight)])
        for (const e of isStranger(v, state.flight) ? [] : (v.failureEvents ?? [])) {
          if (announcedFailures.has(e.id)) continue;
          announcedFailures.add(e.id);
          if (announcedFailures.size > 128) announcedFailures.delete(announcedFailures.values().next().value);
          // (What an explosion took along is not told piece by piece, nor what the pieces of a craft that the air has torn
          // do to each other.)
          const flown = state.flight,
            aftermath =
              e.cause === 'impact' &&
              !flown.telemetry.groundContact &&
              flown.failureEvents.some(
                t => t.cause === 'structural' && t.id !== e.id && e.time - t.time < 5 && e.time >= t.time
              );
          if (
            state.flight.universalTime - e.time < 0.5 &&
            !(e.origin?.blast && e.effect === 'fragments') &&
            !aftermath
          ) {
            // A piece that was cut loose breaking up far below is not the craft being flown.
            const owner = failureOwner(v, state.flight);
            notify((owner && owner + '：') + failureCaption(e));
            metrics.failure(e.cause);
            // The one loss that changes how the flight can end is told last, and longer.
            if (
              v === state.flight &&
              spec(typeOnly(e.type)).parachute &&
              !state.flight.parts.some(p => spec(p).parachute)
            )
              chuteGone = true;
          }
        }
    // (Where nothing is left nobody asks for a parachute.)
    if (chuteGone && state.flight && !isGone(state.flight)) notify('パラシュートを失いました', 'warn');
    // The heat loop warns once when it crosses the warning level and once when it passes the limit.
    const heatState = state.flight?.heat?.state ?? 'ok';
    if (heatState !== shownHeat) {
      if (heatState === 'warning' && shownHeat === 'ok')
        notify('機内温度が上昇中 · ラジエーターを増やすか、電力消費と噴射を減らしてください');
      if (heatState === 'over') notify('機内温度が限界を超えました · 指令部品とバッテリーが故障します');
      shownHeat = heatState;
    }
    if (state.atCenter) {
      state.last = now;
      if (!state.atStation) state.centerView?.render();
      pictureShown();
      return;
    }
    resizeShadowMap(sun, pipeline.shadowMapSize);
    const dt = Math.max(0, Math.min((now - state.last) / 1000, 0.1));
    state.last = now;
    const hud = state.flight ? (found ??= lookUp()) : null;
    if (state.flight && hud) {
      if (!flightPause.paused && !flightPause.held) {
        if (throttleUp.codes.some(code => keys.has(code)))
          state.flight.throttle = Math.min(1, state.flight.throttle + dt * 0.35);
        if (throttleDown.codes.some(code => keys.has(code)))
          state.flight.throttle = Math.max(0, state.flight.throttle - dt * 0.35);
        tetherPanel.hold(state.flight);
        hud.throttle.value = String(state.flight.throttle * 100);
        const flown = state.flight,
          input = keys.size > 0,
          ignitionIn = () => nodeTiming(flown)?.ignitionIn ?? Infinity,
          maneuverWarp = Math.min(
            maneuverPanel.warpBudget(flown),
            landingPanel.warpBudget(flown),
            orbitalPanel.launchBudget(flown),
            lightPanel.warpBudget(flown)
          ),
          // A burn the automatic burn does not fly: fast time stops once before it (burn-courtesy.ts).
          handBudget = maneuverPanel.active ? Infinity : courtesy.budget(flown, ignitionIn),
          // A fall into the air at orbital speed flown by hand: the same, while there is time to turn.
          air =
            autopilotFlying() || !flown.orbit || !canControl(flown) || flown.crashed
              ? null
              : airEntry(flown.orbit),
          lead = air ? airLead(turnSeconds(flown)) : 0,
          goalPoint = warpingToPoint(),
          // A warp the player sent to a moment before the air stops there by itself.
          airBudget =
            air &&
            goalPoint &&
            goalPoint.universalTime - (goalPoint.lead ?? POINT_LEAD) < flown.universalTime + air.wait
              ? Infinity
              : airStop.budget(flown, air, lead),
          // By hand under light: the last moment to turn over and brake.
          turning = lightPanel.active ? null : turnover(flown),
          turnBudget = turnStop.budget(flown, turning),
          // At rest on the ground time may pass at any speed: the craft is carried round with the ground.
          stands = standing.update(
            flown,
            Number(hud.warp.value),
            flown.landed,
            !autopilotFlying() && !!isParked(flown)
          ),
          moving = () =>
            standingRefusal(
              flown.landed || !!flown.telemetry.groundContact,
              flown.telemetry.surfaceSpeed ?? 0,
              flown.parts.some(p => spec(p).wheel),
              document.body.classList.contains('touch'),
              flown.rocketAxes && (flown.failureEvents.some(e => e.cause === 'impact') || shootsNow())
            ),
          physicalStop = () =>
            // The landing lights its braking burn itself: until then there is nothing to hand back for. Nor does a
            // launch that is counted down to need the craft off its pad.
            (stop =>
              (stop === named(LUNAR_BRAKING, currentFlight().orbit?.bodyId) && landingPanel.autoWarp()) ||
              (stop === LANDED && (orbitalPanel.onPad || stands))
                ? ''
                : stop === LANDED
                  ? moving() || LANDED
                  : stop)(physicalWarpStop(currentFlight(), keys.size > 0, false)) ||
            burnWarpRefusal(maneuverPanel.burnWait(currentFlight()), 2, maneuverPanel.burnReady),
          // The one reason this fast level is refused now, '' when it is allowed (warp-refusal.ts).
          refusal = (level = 10) =>
            tetherPanel.warpRefusal(flown, level) ||
            warpRefusal({
              docking: dockingPilot.active,
              burn: burnWarpRefusal(maneuverPanel.burnWait(flown), 10, maneuverPanel.burnReady),
              ascent:
                ascentWarpRefusal(orbitalPanel.warpWait, level) ||
                orbitalPanel.launchRefusal(level) ||
                landingPanel.warpRefusal(level),
              autopilot: cruisePanel.active,
              altitude: flown.orbit?.altitude || 0,
              ground: moving(),
              // Counting down to its launch, a craft at rest is carried round with the pad.
              floor:
                orbitalPanel.onPad || stands
                  ? -Infinity
                  : Math.max(1000, flown.orbit?.body.atmosphereTop ?? 70000),
              chute:
                hangsFromChute(flown) && flown.orbit && flown.orbit.altitude <= flown.orbit.body.atmosphereTop
                  ? level
                  : null,
              thin: landingPanel.thinAir,
              // (Light goes on burning on rails: light-cruise.ts.)
              throttle: lightBurns(flown) ? 0 : flown.throttle,
              keys: keys.size > 0,
              crashed: flown.crashed,
              touch: document.body.classList.contains('touch')
            }),
          // The piloted vessel's plans have their stop above; another vessel's stop the coast once.
          // What nobody flies far away, or lies at rest, does not hold the time (left-alone.ts).
          alone = {kept: keptVessels(flown)},
          passed = (plan: object) =>
            plan === flown.maneuver || plan === flown.transferGuide || courtesy.passed(plan),
          railsBlocker = () => {
            const stop = (lightBurns(flown) ? lightBlocker : coastBlocker)(flown, {input, passed, alone});
            if (stop) return stop.vesselId === coastAnchor(flown) ? stop.reason : coastBlockerText(stop);
            const near = coastProximity(flown, alone);
            return near ? coastBlockerText(near) : '';
          };
        setWarpGate(level =>
          level <= 1
            ? ''
            : level <= 4
              ? physicalStop()
              : refusal(level) || (level > 50 && Number(hud.warp.value) <= 50 ? railsBlocker() : '')
        );
        const stopNow = physicalStop(),
          refusedNow = refusal();
        // Automatic time warp (auto-warp.ts): while an autopilot only waits, or on the way to a burn the
        // player flies, the game selects the warp from what the player could select at this moment. This is
        // the one place it is applied.
        const waitingFor = () =>
            waitForPower(
              flown,
              maneuverPanel.autoWarp(flown) ??
                orbitalPanel.autoWarp() ??
                landingPanel.autoWarp() ??
                lightPanel.autoWarp()
            ) ??
            burnApproach(flown.maneuver, autopilotFlying(), ignitionIn) ??
            pointApproach(flown.universalTime, autopilotFlying(), () =>
              flown.maneuver && !flown.maneuver.complete ? ignitionIn() : Infinity
            ),
          waiting = waitingFor(),
          autoWarp = stepAutoWarp({
            phase: waiting,
            busy: !autopilotFlying() ? '' : flown.throttle > 0 ? '動力飛行中' : '噴射の準備中',
            selected: Number(hud.warp.value),
            physicalStop: stopNow,
            refusal: refusedNow,
            railsBlocker:
              waiting && !refusedNow
                ? railsBlocker() || (rails.waits(flown.vesselId, flown.universalTime) ? railsWhy : '')
                : ''
          });
        if (autoWarp.warp !== null) {
          hud.warp.value = String(autoWarp.warp);
          physicsClock.reset();
        }
        // 「噴射前まで早送り」 ended before the burn: that was the one stop.
        if (approaching && !warpingToBurn()) courtesy.announce(flown, ignitionIn);
        approaching = warpingToBurn();
        // The warp another craft held up goes back to where it was.
        if (wish && Number(hud.warp.value) !== 50) wish = null;
        else if (wish && !waiting && now - wish.asked > 500) {
          wish.asked = now;
          if (!refusal(wish.level) && !railsBlocker()) {
            hud.warp.value = String(wish.level);
            announceWarp('');
            wish = null;
          }
        }
        const wanted = Number(hud.warp.value);
        if (wanted <= 4 ? wanted > 1 && !!stopNow : !!refusal(wanted)) {
          announceRefusal('通常速度へ：', wanted);
          hud.warp.value = '1';
        } else if (handBudget <= 0) {
          if (wanted > 1) {
            announceWarp('通常速度へ：まもなく予定の噴射です（もう一度上げられます）');
            hud.warp.value = '1';
          }
          courtesy.announce(flown, ignitionIn);
        } else if (turnBudget <= 0) {
          if (wanted > 1) {
            announceWarp('通常速度へ：まもなく折り返しです（もう一度上げられます）');
            hud.warp.value = '1';
          }
          turnStop.announce(flown, turning);
        } else if (airBudget <= 0) {
          if (wanted > 1) {
            announceWarp('通常速度へ：まもなく大気に入ります（もう一度上げられます）');
            hud.warp.value = '1';
            // Its goal lies in the air or behind it: the player warps on from here.
            warpToPoint(null);
          }
          airStop.announce(flown, air, lead);
        }
        // The warp the player sent there ended at the same place: that was the one stop.
        if (goalPoint && !warpingToPoint()) airStop.announce(flown, air, lead);
        // (While its pilot turns the craft over, the warp the player has chosen waits.)
        const selectedWarp = Math.min(Number(hud.warp.value), lightPanel.turning ? 50 : Infinity);
        // What the line under the warp says while nothing happens; a stop is news (warp-gate.ts).
        let warpState = '通常速度 · 1倍';
        try {
          if (selectedWarp > 50) {
            physicsClock.reset();
            const world = currentWorldRuntime();
            world.replace(state.flight);
            const burning = lightBurns(flown),
              carry = (seconds: number, options: CoastOptions) =>
                burning
                  ? advanceLight(
                      flown,
                      seconds,
                      options,
                      (s, o) => world.coast(s, o),
                      s => world.step(s, {}, alone.kept)
                    )
                  : world.coast(seconds, options);
            const result = carry(
              Math.max(
                0.000001,
                Math.min(dt * selectedWarp, maneuverWarp, handBudget, airBudget, turnBudget)
              ),
              {
                input: keys.size > 0,
                maxSteps: 64,
                // From 100,000x on in long steps, on orbits that meet nothing (coast-flight.ts).
                ...(selectedWarp > 10000 && {stride: 600}),
                passed,
                alone
              }
            );
            lightPanel.step(flown);
            if (result.ended?.length) {
              const told = letGo(flown, result.ended);
              forgetDebrisVisuals(flown);
              world.replace(flown);
              if (told) notify(told);
            }
            const blocked = showCoastBlocker(result.blocker);
            warpState = selectedWarp + '倍で加速中 · 向きは固定';
            if (result.reason) {
              // Another vessel's trouble leaves the fastest warp that steps its physics too.
              const fallback =
                result.blocker && !refusal(50) ? coastFallback(result.blocker, coastAnchor(flown)) : 1;
              hud.warp.value = String(fallback);
              // Held by another craft: back to what the player had as soon as that is over.
              if (fallback === 50) wish = {level: selectedWarp, asked: now};
              // Longer each time they are refused at once: a craft that stays near does not make the warp flicker.
              railsWhy = result.reason;
              rails.refused(flown.vesselId, flown.universalTime, result.advanced);
              // Said until the warp is touched again: the button beside it leads to the vessel.
              announceWarp(
                fallback === 50 ? '50倍へ：' + blocked : '通常速度へ：' + blocked,
                !!result.blocker?.vesselId
              );
              if (result.blocker?.code === 'maneuver')
                for (const v of fleet(flown))
                  if (v.parts.some(p => p.id === result.blocker?.vesselId)) courtesy.pass(v);
            }
          } else {
            setTetherGrain(0.05 * selectedWarp);
            physicsClock.advance(dt, selectedWarp, step => {
              // Attitude keys held: every autopilot yields the attitude to the player (pilot-takeover.ts).
              const manual = attitudeHeld(keys);
              maneuverPanel.step(currentFlight(), step, manual);
              orbitalPanel.step(currentFlight(), step, manual);
              landingPanel.step(currentFlight(), step, manual);
              lightPanel.step(currentFlight());
              const autopilotCommands = cruisePanel.step(currentFlight(), step, manual);
              // A heading and pitch the SAS is kept on: set anew for where the craft is by now.
              const kept = steering(currentFlight());
              if (kept) {
                const ended = stepSteering(currentFlight(), step, manual, autopilotFlying());
                if (ended) notify(ended);
              }
              const dockingCommands = dockingPilot.active ? dockingPilot.step(currentFlight(), step) : {};
              const stepped = currentFlight(),
                world = currentWorldRuntime(),
                pitch = keyAxis(keys, pitchKeys);
              // W/S with the brake on drives powered wheels off at once.
              if (releaseBrakeForDrive(stepped, pitch)) {
                showBrakeState(hud.brake, stepped.brake);
                notify('ブレーキを解除しました');
              }
              world.replace(stepped);
              world.step(
                step,
                {
                  ...manualTranslation(
                    keys,
                    stepped.rocketAxes,
                    Number(hud.portPower.value) / 100,
                    stepped.instrumentRotation,
                    translationNow(stepped)
                  ),
                  precision: hud.precisionControl.getAttribute('aria-pressed') === 'true',
                  drive: pitch,
                  pitch,
                  yaw: yawCommand(keys, stepped.rocketAxes, onSteeredWheels(stepped)),
                  stabilizerTrim: keyAxis(keys, stabilizerTrimKeys),
                  roll: rollCommand(keys),
                  assemblyAttitude: autopilotCommands,
                  ...dockingCommands
                },
                alone.kept
              );
              noteMoment(currentFlight(), {
                pull: -pitch,
                side: stepped.rocketAxes ? yawCommand(keys, true, false) : rollCommand(keys),
                auto: autopilotFlying()
              });
              updateFlightChallenges();
              const stop =
                selectedWarp > 1
                  ? physicalStop() ||
                    (selectedWarp > 4
                      ? ascentWarpRefusal(orbitalPanel.warpWait, selectedWarp) ||
                        landingPanel.warpRefusal(selectedWarp)
                      : '')
                  : '';
              if (stop) {
                hud.warp.value = '1';
                // Counts on with the other clocks for as long as it applies.
                if (warpRefusedAt(selectedWarp)) announceRefusal('通常速度へ：', selectedWarp);
                else announceWarp('通常速度へ：' + stop);
                return false;
              }
            });
            if (selectedWarp > 1) warpState = selectedWarp + '倍で加速中';
          }
        } catch (error) {
          // A throwing step must not end the frame before it renders. Coasting falls back to normal
          // speed; at normal speed the step would throw again every frame, so the flight pauses.
          if (selectedWarp > 50) {
            hud.warp.value = '1';
            announceWarp('通常速度へ：' + errorMessage(error));
          } else {
            console.error(error);
            flightPause.set(true);
            notify('物理計算を続けられないため一時停止しました：' + errorMessage(error));
          }
        }
        // (What grains that go off have taken, and the way back. Lane F.)
        followBlasts(flown, now);
        // A countdown on the line steps with the other instruments, everything else at once.
        if (!flightPause.paused) {
          // Whatever the line has to say, the speed that is really reached stays on it.
          const slow = realWarp.note(now, flown, Number(hud.warp.value)),
            text =
              (warpNews() ||
                autoWarpStatus(waiting && waitingFor()) ||
                (Number(hud.warp.value) > 1 ? warpState : '通常速度 · 1倍')) + slow,
            kind = text.replace(/\d+/g, '');
          if (kind !== warpLineKind || instrumentsDue(now)) {
            // New words on the line bring the other instruments along in this frame.
            if (kind !== warpLineKind) refreshInstruments();
            warpLineKind = kind;
            setText(hud.warpStatus, text);
          }
        }
      }
      if (shroudParts !== state.flight.parts) {
        shroudParts = state.flight.parts;
        shroudSpecs = engineShrouds(shroudParts);
      }
      syncEngineShrouds(shroudParts, objects, assets.get('engine-shroud'), shroudSpecs);
      craftRoot.position.copy(state.flight.pos);
      craftRoot.quaternion.copy(state.flight.q);
      partById.clear();
      for (const p of state.flight.parts) partById.set(p.id, p);
      for (const [id, o] of objects) {
        o.visible = partById.has(id);
        if (o.visible) markWreckVisual(o, state.flight);
      }
      const {flight} = state;
      updateTether(flight, objects);
      for (const p of flight.parts) {
        const o = objects.get(p.id);
        updateRCSVisual(o, state.flight);
        updateScrewVisual(o, state.flight, p);
        updateGearVisual(o, state.flight);
        updateStowedLeg(o, p, stowedLeg(flight.parts, p), flight.universalTime, () => shellAbout(flight, p));
        updateSolarVisual(o, state.flight, p);
        if (o) syncCargoVisual(o, p, spec(p));
        if (o?.userData.hinge) o.userData.hinge.rotation.x = state.flight.deflections.get(p.id) || 0;
        updateWingSurfaces(o, state.flight);
        updateFan(o, state.flight, p.id);
        updateLight(o, state.flight, p);
        if (o?.userData.gimbal) {
          const g = drawnGimbal(o, state.flight.gimbals.get(p.id));
          setGimbal(o.userData.gimbal, g?.x || 0, g?.z || 0);
        }
        if (o?.userData.rollingVisual) {
          const wheel = state.flight.wheelMotion.get(p.id);
          o.userData.steeringVisual.position.y = -(wheel?.extension ?? 0);
          o.userData.steeringVisual.rotation.y = wheel?.steer || 0;
          o.userData.rollingVisual.rotation.x = wheel?.angle || 0;
          updateStrutVisual(o);
        }
      }
      for (const [id, canopy] of parachuteVisuals) {
        const chute = state.flight.chutes.get(id);
        showCanopy(canopy, state.flight, partById.get(id), chute, camera.position);
        // (So far off that the canopy stands clear of the lines at the top of the screen.)
        if (canopy.visible && chute && !state.chuteFramed && chute.fraction > 0.1) {
          const offset = camera.position.clone().sub(controls.target);
          camera.position.copy(controls.target).add(offset.setLength(Math.max(64, offset.length())));
          state.chuteFramed = true;
        }
      }
      setText(
        hud.chuteStatus,
        [...state.flight.chutes.values()]
          .map(c => 'パラシュート：' + chuteName(c.status, !!state.flight?.afloat))
          .join(' · ')
      );
      setText(
        hud.aeroFlight,
        `失速域の翼: ${state.flight.telemetry.stallCount || 0} · 接地輪: ${state.flight.telemetry.contacts || 0}`
      );
      updateDebrisVisuals(state.flight, now);
      const focus = followed.step(state.trackedDebris ?? state.flight, dt),
        delta = focus.clone().sub(flightFocus),
        // Standing on the ground the view turns with it: under fast time the craft would spin in the picture.
        turn =
          viewed === state.flight && !state.trackedDebris
            ? groundTurn(state.flight, state.flight.universalTime - viewedAt)
            : null;
      const road =
        viewed === state.flight && !state.trackedDebris
          ? roadTurn(state.flight, turn && drove ? drove.applyQuaternion(turn) : drove)
          : {ahead: null, turn: 0};
      drove = road.ahead;
      viewed = state.flight;
      viewedAt = state.flight.universalTime;
      if (turn)
        for (const place of [camera.position, controls.target])
          place.sub(flightFocus).applyQuaternion(turn).add(flightFocus);
      if (turn) behindView.carry(turn);
      if (road.turn) {
        const round = new T.Quaternion().setFromAxisAngle(
          bodyUp(flightFocus, state.flight.universalTime),
          road.turn
        );
        for (const place of [camera.position, controls.target])
          place.sub(flightFocus).applyQuaternion(round).add(flightFocus);
        behindView.carry(round);
      }
      camera.position.add(delta);
      controls.target.add(delta);
      flightFocus.copy(focus);
      // (A ship that parts on cables grows: the view stands off with it.)
      const grown = tetherView.step(state.flight, camera.position.distanceTo(controls.target));
      if (grown !== 1 && !state.trackedDebris)
        camera.position.sub(controls.target).multiplyScalar(grown).add(controls.target);
      {
        const time = state.flight.universalTime,
          body = referenceBody(flightFocus, time);
        faceSun(flightFocus, time);
        if (state.flight.parts !== shadowParts) {
          shadowParts = state.flight.parts;
          shadowRadiusOfParts = partsRadius(shadowParts, (_, p) => spec(p)?.size);
        }
        applyShadowFit(
          sun,
          SUNLIGHT,
          fitShadow({
            focus: flightFocus,
            vesselRadius: shadowRadiusOfParts,
            cameraDistance: camera.position.distanceTo(controls.target),
            sunDirection: SUNLIGHT,
            up: bodyUp(flightFocus, time, body),
            altitude: bodyAltitude(flightFocus, time, body),
            groundCentre: bodyState(body, time).position,
            groundOrientation: surfaceOrientation(time, body),
            mapSize: sun.shadow.mapSize.x
          })
        );
      }
      updateFlightEffects(state.flight);
      showHistory(state.flight);
      followBand(state.flight, now);
      followDive(state.flight);
      // Under water the altimeter reads the depth, by its name.
      const depth = waterDepth(state.flight),
        under = depth > SUBMERGED,
        [altitude, altitudeUnit] = formatAltitude(under ? depth : state.flight.orbit?.altitude || 0);
      setText(hud.altName, under ? '深度' : '高度');
      setTitle(hud.altName, under ? depthTip(state.flight) : '');
      setText(hud.alt, altitude);
      setText(hud.altUnit, altitudeUnit);
      updateSpeed(state.flight, hud.speed, hud.navigationFrame, hud.navigationAuto);
      if (!flightPause.paused) updateGauges(state.flight, now, Number(hud.warp.value) > 50);
      updateOrbitDetail();
      setText(
        hud.vspeed,
        isGone(state.flight)
          ? '—'
          : formatFixed(
              state.flight.orbit?.vertical || 0,
              Math.abs(state.flight.orbit?.vertical ?? 0) < 1e5 ? 1 : 0
            )
      );
      setText(hud.throttleVal, Math.round(state.flight.throttle * 100) + '%');
      const warning = burningWarning(state.flight, document.body.classList.contains('touch'));
      setText(hud.stageBurning, warning);
      if (hud.stageBurning.hidden !== !warning) hud.stageBurning.hidden = !warning;
      // The trim follows the flight: switching SAS off hands its pitch trim over (sas-trim.ts).
      const trimPercent = String(Math.round(state.flight.trim * 100));
      if (hud.trim.value !== trimPercent && document.activeElement !== hud.trim) hud.trim.value = trimPercent;
      setText(hud.trimVal, trimPercent + '%');
      setText(
        hud.activeVessel,
        (canControl(state.flight) ? '操縦中：' : '観察中：') +
          (state.flight.vesselName ? playerName(state.flight.vesselName) + ' · ' : '') +
          controlName(state.flight.parts) +
          ' · ' +
          state.flight.parts.length +
          '部品'
      );
      setText(hud.universalTime, formatUniversalTime(state.flight.universalTime));
      setText(
        hud.flightStatus,
        state.flight.crashed
          ? [...state.flight.thermal.values()].some(s => s.failed)
            ? '熱損傷 — 耐熱限界を超えました'
            : '機体はこわれました'
          : `T+ ${formatDuration(state.flight.time)} · ${situation(state.flight) || (state.flight.started ? '飛行中' : ['orbit', 'transfer'].includes(state.flight.environment) || startAtMoon(state.flight.environment) ? '初期円軌道・惰性飛行' : state.flight.environment === 'entry' ? '再突入試験 · SAS逆行で遮熱' : state.flight.environment === 'drop' ? 'カプセル降下試験' : '点火待機')}`
      );
      if (instrumentsDue(now)) {
        const flight = state.flight;
        guarded(() => failureLog.update(flight));
        guarded(updateInfo);
        guarded(updateOrbit);
        guarded(updateNavigation);
        guarded(updateDebrisList);
        instrumentTick();
        state.infoTime = now;
      }
    }
    if (hud && flightPause.paused) {
      realWarp.reset();
      keys.clear();
      physicsClock.reset();
      flightPause.refresh();
      hud.stage.disabled = true;
    }
    setCameraUp(
      state.flight && behindView.up && !state.trackedDebris
        ? behindView.up
        : state.flight
          ? bodyUp(
              state.trackedDebris ? vesselCenter(state.trackedDebris) : flightCenter(),
              state.flight.universalTime
            )
          : new T.Vector3(0, 1, 0)
    );
    {
      const cameraDt = state.cameraKeyTime === null ? 0 : Math.min(0.1, (now - state.cameraKeyTime) / 1000);
      state.cameraKeyTime = now;
      const view = cameraKeyView({center: state.atCenter, mapOpen: orbitMapOpen()});
      if (view === 'map') moveOrbitMapByKeys(cameraKeys, cameraDt);
      else if (view === 'scene') {
        if (orbitByArrows(controls, cameraKeys, cameraDt)) {
          bodyView.turned(now);
          viewRound.turned();
          if (behindView.following) behindView.release();
        }
        zoomByKeys(controls, cameraKeys, cameraDt);
      }
    }
    if (state.trackedDebris) behindView.clear();
    // While it goes with the craft no other view comes by itself.
    if (behindView.following) bodyView.turned(now);
    if (state.flight && !state.trackedDebris) {
      const time = state.flight.universalTime,
        position = flightCenter(),
        body = referenceBody(position, time);
      bodyView.update(
        now,
        state.flight,
        {
          position,
          universalTime: time,
          altitude: bodyAltitude(position, time, body),
          warp: Number($('#warp', 'select').value),
          falling:
            !state.flight.landed &&
            (state.flight.orbit?.vertical ?? 0) < -1 &&
            // A landing brakes from a path that would just clear the ground.
            (state.flight.orbit?.periapsis ?? 0) < 10000,
          covered: orbitMapOpen(),
          land: hasRelief(body)
            ? {
                above: bodyAltitude(position, time, body) - groundHeight(position, time, body),
                skyline: skylineFrom(position, time, body)
              }
            : null
        },
        camera,
        controls.target,
        bodyState(body, time).position,
        SUNLIGHT
      );
    }
    if (state.flight && behindView.following) followBehind(state.flight, now);
    else if (state.flight && !bodyView.players)
      behindView.ease(
        bodyUp(flightCenter(), state.flight.universalTime),
        Math.min(0.1, (now - behindAt) / 1000)
      );
    behindAt = now;
    // In flight the view cannot be turned below the ground or the sea (camera-up.ts groundPolarLimit).
    if (behindView.up) controls.maxPolarAngle = Math.PI;
    else if (state.flight) {
      const time = state.flight.universalTime,
        body = referenceBody(controls.target, time),
        ground = groundHeight(controls.target, time, body),
        targetAltitude = bodyAltitude(controls.target, time) - ground;
      controls.maxPolarAngle = groundPolarLimit(
        body.radius + ground,
        targetAltitude,
        camera.position.distanceTo(controls.target),
        Math.max(CAMERA_GROUND_MARGIN, camera.near * 2),
        targetAltitude < 0 && overWater(controls.target, time, body)
      );
    } else controls.maxPolarAngle = Math.PI;
    if (state.flight || state.atCenter || showing()) centreWhole(camera);
    else centreView(camera, sceneCore().viewport, false, !!state.placing);
    if (!state.flight) {
      stepView();
      stepShow(now);
    }
    controls.update();
    if (!state.flight) stayInHall();
    if (state.flight) {
      const body = referenceBody(controls.target, state.flight.universalTime);
      if (!overWater(camera.position, state.flight.universalTime, body))
        constrainSurfaceCamera(
          controls,
          bodyState(body, state.flight.universalTime).position,
          body.radius + groundHeight(camera.position, state.flight.universalTime, body)
        );
    }
    frameParts.mark?.('hands');
    if (!state.flight) updatePlacementCopies();
    showAside(!state.flight && !showing(), asideInHand());
    updateShapeHandles();
    updateEngineOffer();
    updateStepOffer();
    updatePartRow();
    updateFirstBuild();
    keepWhole();
    updateGearStrip(now);
    updateWheelArrows();
    fadeRest();
    updateReferences();
    frameParts.mark?.('warm');
    if (!state.flight) warmFlightWorld();
    /** The world and its light for where the camera is; `whole` with what the craft mirrors. */
    const settleWorld = (universalTime: number, whole: boolean) => {
      updateWorldGeometry();
      scene.fog =
        state.flightScenery?.update(
          camera,
          universalTime,
          sun,
          ambient,
          [planetMaterial, patchMaterial],
          whole ? {renderer, scene, lightEffects: pipeline.lightEffects} : null
        ) || null;
      // Exposure and the balance of sun, sky fill and reflections for where the camera is (flight-lighting.ts).
      if (state.flightScenery)
        lightFlight(pipeline, scene, sun, ambient, camera, universalTime, controls.target);
    };
    frameParts.mark?.('world');
    if (state.flight) {
      settleWorld(state.flight.universalTime, true);
      drawBand(state.flight, flightPause.paused || flightPause.held ? 0 : dt);
      followFilm(state.flight, dt);
    } else restFilm();
    if (!state.flight || !state.flightScenery) lightWorkshop(pipeline, scene);
    frameParts.mark?.('marks');
    if (highlight.visible) highlight.update();
    if (partHover.visible) {
      craftRoot.updateWorldMatrix(true, true);
      partHover.update();
    }
    deliveryPanel.updateMarker(camera, viewport.clientWidth, viewport.clientHeight);
    placeRunwayMark(camera, viewport.clientWidth, viewport.clientHeight);
    economise(now);
    frameParts.mark?.('levels');
    updateDetail(camera, viewport.clientHeight, unseen());
    frameParts.mark?.('pools');
    // A craft of another make: its materials are made ready before it is shown.
    if (syncPools(scene, craftRoot, camera, now)) awaitShaders();
    if (state.flight)
      state.flightScenery?.mirrorPlace({scene, camera, sun, around: viewMoonGround}, sceneCore().testWorld);
    frameParts.mark?.('light');
    nearShadow(
      sun,
      camera,
      camera.position.distanceTo(controls.target),
      state.flight ? state.flight.pos : craftRoot.position,
      !state.flight
    );
    if (!state.flight) restingShadow(sun, camera, scene);
    frameParts.mark?.('second');
    if (!shadersPending()) updateSecondView(now);
    const surveyed = state.flight,
      shot =
        surveyed && !shadersPending() && !flightPause.paused
          ? shotDue(surveyed, Number($('#warp', 'select').value), now)
          : null;
    frameParts.mark?.('picture');
    // A picture of a probe is drawn in place of this frame's: the canvas keeps the one before.
    if (surveyed && shot)
      takePicture(
        shot,
        {renderer, scene, camera, settle: () => settleWorld(surveyed.universalTime, false)},
        now
      );
    else drawWhenReady(pipeline, renderer, scene, camera, now);
    frameParts.mark?.('');
  }
  requestAnimationFrame(animate);
}
