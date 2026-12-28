// Where a short message (notify, ui-common.ts) stands: over whatever is on screen, the open map and a phone's
// sheets included, and on none of its panels, buttons or readouts. The place is worked out when the message is
// said, and again while it stands if something comes up under it. The element itself never moves in the page
// (it is announced to a screen reader from where it is), only on the screen. Mounted once by app.ts.
import {fitCard, type ScreenBox} from './map-select.js';
import {element} from './dom.js';

/** What a message must leave free. What is not on screen counts for nothing. */
const MAP =
    '.mapToolbar,#closeOrbitMap,.mapTimeStrip,.mapReadings>details,.mapTargets,#mapThrottle>button,' +
    '#mapFlightState,#orbitCaution,.mapLegend>span,.mapVesselCard,#groundHint,.mapPickHint,#autopilotBar',
  FLIGHT =
    '#flightBar,.hudreadings,.universalClock,#flightQuickNav,#vesselControls,#flightStatusBar>:not(#flightAlerts),' +
    '#flightAlerts>*,#trackingFocus,#flightGoal,#nextMoment,#flightReadouts,.navpanel,#sasDirections,#touchFlight *,' +
    '#stageDock,#actionGroups,#autopilotBar,#flightPrompt,#flightSystems,#flightMenu,#flightResult,#panelDock,' +
    '.headright>*,#audioButton,#menuButton,#pauseVeil>div,#perfReadout,.runwaySight',
  WORKSHOP =
    'body>header>*,#library,#stageDock,#toolbar,#toolbarMore,#viewport>.metrics,#placement,#startPlace,#panelDock,' +
    '.viewactions,#menuButton,#undoList.open,#viewChoices.open,#firstChoice,#firstLine,#firstMark,#partRow',
  SHEETS = '.floatingWindow,#inspector,#paintPanel,#appMenu,.sheetDetails[open]';
/** Widths tried, px: one line across the screen where there is room, a narrow column beside a full one. */
const WIDTHS = [720, 480, 360, 300, 240, 190];
/** How often its place is looked at again while it stands, ms. */
const LOOK = 400;

/** `chosen`: what the player has just put on or chosen, which a message leaves in sight where there is room. */
export function mountToastPlace(chosen: () => ScreenBox | null = () => null): void {
  const toast = element(document, '#toast', 'div'),
    body = document.body;
  const boxes = (): ScreenBox[] => {
    const map = !element(document, '#orbitOverlay', 'section').hidden,
      where = map ? MAP : body.classList.contains('flying') ? FLIGHT : WORKSHOP;
    return [...document.querySelectorAll<HTMLElement>(where + (map ? ',.sheetDetails[open]' : ',' + SHEETS))]
      .filter(e => e.checkVisibility({visibilityProperty: true, opacityProperty: true}))
      .map(e => e.getBoundingClientRect())
      .filter(r => r.width > 1 && r.height > 1);
  };
  const on = (r: ScreenBox, taken: readonly ScreenBox[]) =>
    taken.some(t => r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top);
  /** Only what can be pressed: where there is no other room a message may stand on figures for its few seconds. */
  const controls = (): ScreenBox[] =>
    [...document.querySelectorAll<HTMLElement>('button,select,input,summary,[role=application]')]
      // The flight screen's own lie under the open map.
      .filter(
        e => element(document, '#orbitOverlay', 'section').hidden || e.closest('#orbitOverlay,#autopilotBar')
      )
      .filter(e => e.checkVisibility({visibilityProperty: true, opacityProperty: true}))
      .map(e => e.getBoundingClientRect())
      .filter(r => r.width > 1 && r.height > 1);
  const place = () => {
    const taken = boxes(),
      part = chosen();
    if (!(part && placeOff([...taken, part])) && !placeOff(taken) && !placeOff(controls())) {
      // A screen without any room: the words come first, for the moment they stand.
      toast.classList.remove('placed');
      toast.style.left = toast.style.top = toast.style.maxWidth = '';
    }
  };
  const placeOff = (taken: readonly ScreenBox[]): boolean => {
    const {innerWidth: width, innerHeight: height} = window,
      map = !element(document, '#orbitOverlay', 'section').hidden;
    toast.classList.add('placed');
    for (const most of WIDTHS) {
      toast.style.maxWidth = Math.min(most, width - 16) + 'px';
      const w = toast.offsetWidth,
        h = toast.offsetHeight,
        at = fitCard(
          {
            left: (width - w) / 2,
            // On a wide map over the planet, where nothing is drawn; on a phone's under it.
            top: !map ? height * 0.2 : width > 900 && height > 600 ? 64 : height * 0.62,
            width: w,
            height: h
          },
          {left: 8, top: 8, right: width - 8, bottom: height - 8},
          taken,
          // It is about no marker.
          {x: -1000, y: -1000},
          h
        );
      if (!at) continue;
      toast.style.left = at.left + 'px';
      toast.style.top = at.top + 'px';
      return true;
    }
    return false;
  };
  let timer = 0;
  const watch = () => {
    clearTimeout(timer);
    if (!toast.classList.contains('show') || body.classList.contains('at-center')) return;
    if (!toast.classList.contains('placed') || on(toast.getBoundingClientRect(), boxes())) place();
    timer = window.setTimeout(watch, LOOK);
  };
  // Another text (also the English put in for the Japanese) has another size.
  // (Measured just before it is drawn, when the page has to be laid out anyway: not in the middle of the click that says it.)
  let asked = false;
  new MutationObserver(() => {
    if (!toast.textContent || body.classList.contains('at-center') || asked) return;
    asked = true;
    requestAnimationFrame(() => {
      asked = false;
      place();
      watch();
    });
  }).observe(toast, {childList: true, characterData: true, subtree: true});
  window.addEventListener('resize', () => {
    if (toast.classList.contains('show')) place();
  });
}
