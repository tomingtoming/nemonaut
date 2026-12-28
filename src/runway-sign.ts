// Where the runway is, for a pilot whose goal is to come back to it: an arrow with the distance and the turn in
// the goal line (flight-flow-ui.ts shows and hides it with that goal), and a mark over the runway itself while
// it is in the picture. The arrow is that of a pilot looking ahead: up is straight on, right is a right turn.
import type {Camera, Vector3} from 'three';
import {state} from './app-state.js';
import {setText, setTitle} from './dom.js';
import {distanceText, placeSight, runwaySight, turnText} from './runway-sight.js';
import {runwaySelection} from './runway-selection.js';
import {runwayThreshold} from './runway-navigation.js';
import {projectGround} from './site-marker.js';
import type {Flight} from './core.js';

const sign = document.createElement('span'),
  arrow = document.createElement('i'),
  words = document.createElement('span'),
  mark = document.createElement('div');
sign.id = 'runwaySign';
sign.hidden = true;
arrow.setAttribute('aria-hidden', 'true');
sign.append(arrow, words);
mark.id = 'runwayMark';
mark.hidden = true;
mark.setAttribute('aria-hidden', 'true');
let wanted = false;
export function mountRunwaySign(goal: HTMLElement, hud: HTMLElement): HTMLElement {
  hud.prepend(mark);
  goal.append(sign);
  return sign;
}
/** With the goal line, four times a second: the way to the runway, or to the place the goal names. */
export function showRunwaySign(f: Flight | null, place: Vector3 | null = null): void {
  const sight = f && (place ? placeSight(f, place) : runwaySight(f, runwaySelection.end));
  wanted = !!sight && !place;
  if (sign.hidden !== !sight) sign.hidden = !sight;
  if (!sight) {
    mark.hidden = true;
    return;
  }
  const side = turnText(sight.turn);
  if (arrow.hidden !== (sight.turn === null)) arrow.hidden = sight.turn === null;
  if (sight.turn !== null) arrow.style.transform = 'rotate(' + Math.round(sight.turn) + 'deg)';
  setText(words, distanceText(sight.distance) + (side ? ' · ' + side : ''));
  setTitle(
    sign,
    place
      ? '目標の場所までの距離と、機首から見た方向（矢印の上が正面）'
      : '滑走路' + runwaySelection.end + '端までの距離と、機首から見た方向（矢印の上が正面）'
  );
  if (place) mark.hidden = true;
  else setText(mark, '◇ 滑走路 ' + distanceText(sight.distance));
}
/** With every picture: the mark stands over the runway's near end. */
export function placeRunwayMark(camera: Camera, width: number, height: number): void {
  const f = state.flight,
    at =
      wanted && f && !state.atCenter && document.getElementById('orbitOverlay')?.hidden !== false
        ? projectGround(
            camera,
            f.universalTime,
            width,
            height,
            runwayThreshold(runwaySelection.end, f.universalTime)
          )
        : null;
  if (mark.hidden !== !at) mark.hidden = !at;
  if (at)
    mark.style.transform =
      'translate(' + Math.round(at.x) + 'px,' + Math.round(at.y) + 'px) translate(-50%,-140%)';
}
