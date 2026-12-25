// The camera of a survey on another planet (sounding.ts): draws each of the eight pictures of the look round once, from
// the probe's own place, with the world as it stands there. A picture takes the place of one picture of the main view,
// which keeps showing the one before: no frame has more to draw than any other. Never under time warp. The pictures live
// as long as the flight is open; a flight that is loaded again takes them again, for the probe still stands there.
import * as T from 'three';
import {satelliteById} from './bodies.js';
import {spec} from './catalog.js';
import {compileReady} from './compile-ready.js';
import type {Flight} from './core.js';
import {hdrSupport} from './render-pipeline.js';
import {soundingReport} from './sounding.js';
import {soundingOf} from './sounding-text.js';
import {SUNLIGHT} from './sunlight.js';
import {develop, FRAME} from './survey-develop.js';
import {surveyShots, type Shot} from './survey-shots.js';

/** Milliseconds between two pictures. */
const PACE = 700;
export interface SurveyPicture {
  name: string;
  /** The whole picture; whoever shows it covers what has not come home. */
  sheet: HTMLCanvasElement;
}
/** The pictures of a flight, in the order in which they were taken. */
export interface Survey {
  flight: Flight;
  bodyId: string;
  pictures: SurveyPicture[];
}
let survey: Survey | null = null,
  last = 0,
  programs: 'no' | 'soon' | 'yes' = 'no',
  reading = false,
  target: T.WebGLRenderTarget | null = null;
/** Those of this flight; null before the first. */
export const surveyOf = (f: Flight | null | undefined): Survey | null =>
  survey && survey.flight === f ? survey : null;
/** Which picture is to be taken in this frame; null for none. */
export function shotDue(f: Flight, warp: number, now: number): Shot | null {
  if (survey && survey.flight !== f) survey = null;
  const s = f.observations.size ? soundingOf(f) : null;
  // Whatever the warp: a picture that is not taken cannot be sent.
  if (s) s.shots = survey?.bodyId === s.bodyId ? survey.pictures.length : 0;
  if (reading || programs === 'soon' || warp !== 1 || !f.landed || f.crashed || now - last < PACE)
    return null;
  const body = satelliteById(s?.bodyId);
  if (!s || !body || (f.telemetry.surfaceSpeed ?? 0) > 0.3) return null;
  if (survey?.bodyId !== body.id) {
    survey = {flight: f, bodyId: body.id, pictures: []};
    programs = 'no';
  }
  const taken = survey.pictures.length;
  if (taken >= soundingReport(s).viewsDue) return null;
  const probe = f.parts.find(p => spec(p).surfaceObservation && f.observations.get(p.id)?.sounding === s);
  return (probe && surveyShots(f, probe.id, body, f.universalTime, SUNLIGHT)[taken]) ?? null;
}
export interface Darkroom {
  renderer: T.WebGLRenderer;
  scene: T.Scene;
  camera: T.PerspectiveCamera;
  /** Fits the world and its light to where the camera is. */
  settle: () => void;
}
function sheetFor(renderer: T.WebGLRenderer): T.WebGLRenderTarget {
  if (target) return target;
  const {wide, high} = FRAME,
    reversed = renderer.capabilities.reversedDepthBuffer;
  // As the main picture's (render-pipeline.ts): the same programs draw into both.
  return (target = new T.WebGLRenderTarget(wide, high, {
    type: hdrSupport() === 'none' ? T.UnsignedByteType : T.HalfFloatType,
    samples: hdrSupport() === 'plain' ? 0 : 4,
    depthTexture: reversed ? new T.DepthTexture(wide, high, T.FloatType) : null
  }));
}
/** Takes one picture with the main camera, which stands where it was afterwards. */
export function takePicture(shot: Shot, {renderer, scene, camera, settle}: Darkroom, now: number): void {
  const mine = survey;
  if (!mine) return;
  last = now;
  const kept = new T.PerspectiveCamera().copy(camera, false),
    was = {
      target: renderer.getRenderTarget(),
      tone: renderer.toneMapping
    },
    into = sheetFor(renderer);
  let drawn = false;
  try {
    camera.clearViewOffset();
    camera.fov = shot.field;
    camera.aspect = FRAME.wide / FRAME.high;
    camera.up.copy(shot.up);
    camera.position.copy(shot.eye);
    camera.lookAt(shot.eye.clone().add(shot.way));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    settle();
    renderer.toneMapping = T.NoToneMapping;
    renderer.setRenderTarget(into);
    if (programs === 'no') {
      programs = 'soon';
      void compileReady(renderer, scene, camera).then(() => (programs = 'yes'));
    } else {
      // With a shadow map of this moment: a planet moves on by hundreds of metres from one frame to the next.
      renderer.clear();
      renderer.render(scene, camera);
      drawn = true;
    }
  } finally {
    renderer.setRenderTarget(was.target);
    renderer.toneMapping = was.tone;
    camera.copy(kept, false);
    camera.updateMatrixWorld();
  }
  if (!drawn) return;
  const {wide, high} = FRAME,
    bytes =
      into.texture.type === T.HalfFloatType
        ? new Uint16Array(wide * high * 4)
        : new Uint8Array(wide * high * 4),
    seed = mine.pictures.length + 1;
  reading = true;
  void renderer
    .readRenderTargetPixelsAsync(into, 0, 0, wide, high, bytes)
    .then(() => {
      const sheet = document.createElement('canvas'),
        pen = sheet.getContext('2d');
      sheet.width = wide;
      sheet.height = high;
      if (!pen) return;
      const image = pen.createImageData(wide, high);
      develop(bytes, image, seed);
      pen.putImageData(image, 0, 0);
      mine.pictures.push({name: shot.name, sheet});
    })
    .catch((error: unknown) => {
      // A lost context: the same picture is tried again a little later.
      console.warn('survey picture', error);
      last = performance.now() + 5000;
    })
    .finally(() => (reading = false));
}
/** The flight is closed: its pictures go with it. */
export function forgetSurvey(): void {
  survey = null;
  target?.dispose();
  target = null;
}
