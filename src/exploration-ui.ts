// Exploration records of the flight in progress: landing
// challenges and orbit, lunar, delivery and survey achievements written into the parked world's history,
// with a notice per new record. No import-time side effects.
import {recordFlightChallenges} from './precision-landing.js';
import {recordOrbitAchievements} from './exploration-history.js';
import {recordLunarAchievements} from './lunar-achievements.js';
import {recordDeliveryAchievements} from './surface-delivery.js';
import {recordSurveyAchievement} from './surface-survey.js';
import {historyActionLabel} from './departure-mode.js';
import {state} from './app-state.js';
import {errorMessage, notify} from './ui-common.js';
import {metrics} from './metrics.js';
import {playerName} from './player-name.js';
const TOLD_IN_FLIGHT = ['orbit', 'moon-arrival', 'moon-landing'];
export function updateFlightChallenges() {
  if (!state.flight || !state.parkedWorld || state.practiceSession) return;
  try {
    const before = state.parkedWorld.history,
      recorded = recordFlightChallenges(before, state.flight);
    if (recorded !== before) state.parkedWorld.history = [...recorded];
    metrics.milestones(recorded.slice(before.length));
    for (const e of state.parkedWorld.history.slice(before.length))
      if (e.type === 'precision-landing') notify(playerName(e.name) + ' · ' + historyActionLabel(e));
  } catch (e) {
    if (state.explorationError !== errorMessage(e)) {
      state.explorationError = errorMessage(e);
      notify('着陸課題を記録できません：' + errorMessage(e));
    }
  }
}
export function updateExploration() {
  if (!state.flight || !state.parkedWorld || state.practiceSession) return;
  try {
    const before = state.parkedWorld.history,
      next = recordSurveyAchievement(
        recordDeliveryAchievements(
          recordLunarAchievements(recordOrbitAchievements(before, state.flight), state.flight),
          state.flight
        ),
        state.flight
      );
    if (next !== before) state.parkedWorld.history = [...next];
    metrics.milestones(next.slice(before.length));
    state.explorationError = '';
    for (const event of next.slice(before.length))
      // What the flown craft reaches is told by flight-flow-ui.ts, at its own moment.
      if (event.vesselId !== state.flight.vesselId || !TOLD_IN_FLIGHT.includes(event.type))
        notify(playerName(event.name) + ' · ' + historyActionLabel(event));
  } catch (e) {
    if (state.explorationError !== errorMessage(e)) {
      state.explorationError = errorMessage(e);
      notify('探査記録を保存できません：' + errorMessage(e));
    }
  }
}
