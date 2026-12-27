// V, and the button that stands for it on a phone: the whole craft, then the view from behind, and round again.
import {state} from './app-state.js';
import {alongPort, behindView, viewRound} from './behind-view.js';
import {frame, lookFromBehind} from './scene.js';
import {notify} from './ui-common.js';

export function nextFlightView(): void {
  const f = state.flight;
  if (!f) return;
  // Beside another craft that is watched there is the one view of it.
  if (state.trackedDebris) {
    frame();
    return;
  }
  if (viewRound.next(performance.now(), f, behindView.following) === 'whole') {
    frame();
    notify('視点：機体の全体');
  } else {
    lookFromBehind();
    notify(alongPort(f) ? '視点：ポートの真後ろから' : '視点：真後ろから');
  }
}
