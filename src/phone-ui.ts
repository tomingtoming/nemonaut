// Phone layout (body.touch, see touch-device.ts): what style.css cannot do alone.
//  - One menu sheet (≡): everything that is not needed every second moves into it — in flight the clock,
//    time warp, the orbit line, 機体 / ドッキング / 探査計画, the 飛行 menu and the list of controls; in the
//    workshop the file buttons and the view markers; always language, sound, space centre and help.
//  - The flight bar: ≡ · altitude · climb · fuel · pause · map, one row.
//  - The workshop tool bar keeps 選択 / 移動 / 回転 / 塗装 and folds the rest into a ⋯ popover.
//  - The parts tray (portrait) has a grab handle with three heights.
// The controls themselves are moved, not copied, so their listeners, ids and labels stay; with a mouse
// they are put back where the desktop layout expects them. Mounted once by ui-chrome.ts. The sheets are
// counted by sheets.ts; nothing here runs per frame.
import {showStepper, stepWarp} from './warp-gate.js';
import {onInstrumentTick} from './instrument-tick.js';
import {registerSheet, sheetsChanged, topSheet} from './sheets.js';

interface Home {
  parent: Node;
  next: Node | null;
}
const TRAY_STATES = ['low', 'mid', 'high'] as const;

export function mountPhoneUi(body: HTMLElement = document.body): void {
  const hud = document.getElementById('flightHud'),
    inspector = document.getElementById('inspector'),
    toolbar = document.getElementById('toolbar'),
    library = document.getElementById('library');
  if (!hud || !inspector || !toolbar || !library) throw Error('画面の骨組みが見つかりません');
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: {id?: string; className?: string; text?: string; label?: string} = {}
  ): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (props.id) e.id = props.id;
    if (props.className) e.className = props.className;
    if (props.text) e.textContent = props.text;
    if (props.label) e.setAttribute('aria-label', props.label);
    return e;
  };

  // ── The menu sheet ──────────────────────────────────────────────────────────────────────────
  const menu = make('section', {id: 'appMenu', label: 'メニュー'}),
    menuHead = make('header'),
    menuClose = make('button', {className: 'sheetClose', text: '×', label: '閉じる'}),
    menuBody = make('div', {className: 'menuBody'}),
    flightStatus = make('div', {className: 'menuStatus'}),
    flightActions = make('div', {className: 'menuGrid menuFlightOnly'}),
    flightBox = make('div', {className: 'menuFlight menuFlightOnly'}),
    files = make('div', {className: 'menuGrid menuWorkshopOnly'}),
    markersTitle = make('small', {className: 'menuLabel menuWorkshopOnly', text: '表示'}),
    markers = make('div', {className: 'menuGrid menuWorkshopOnly'}),
    common = make('div', {className: 'menuGrid menuCommon'}),
    guide = make('button', {id: 'firstCallMenu', text: '作り方の案内'}),
    menuButton = make('button', {id: 'menuButton', text: '≡', label: 'メニュー'});
  // The 「?」 of the hall (first-build.ts), which has no place of its own on a small screen.
  guide.type = 'button';
  guide.onclick = () => document.getElementById('firstCall')?.click();
  menu.hidden = true;
  menu.setAttribute('role', 'dialog');
  menuButton.type = menuClose.type = 'button';
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.setAttribute('aria-controls', 'appMenu');
  flightStatus.classList.add('menuFlightOnly');
  menuHead.append(make('b', {text: 'メニュー'}), menuClose);
  menuBody.append(flightStatus, flightActions, flightBox, files, markersTitle, markers, common);
  menu.append(menuHead, menuBody);
  body.append(menuButton, menu);
  const showMenu = (open: boolean) => {
    if (menu.hidden === !open) return;
    menu.hidden = !open;
    menuButton.setAttribute('aria-expanded', String(open));
    if (open) menuBody.scrollTop = 0;
  };
  menuButton.onclick = () => showMenu(menu.hidden);
  menuClose.onclick = () => showMenu(false);
  // A choice in the menu closes it (what it opened is the next sheet); steppers and switches stay.
  menu.addEventListener('click', e => {
    if (!(e.target instanceof Element)) return;
    const control = e.target.closest('button,summary,select,input,label');
    if (control && control.tagName === 'BUTTON' && !control.closest('[data-stay]') && control !== menuClose)
      showMenu(false);
  });
  // A tap on the world closes the menu, as outside a pop-up menu.
  document.getElementById('scene')?.addEventListener('pointerdown', () => showMenu(false));
  registerSheet(menu);

  // ── The flight bar ──────────────────────────────────────────────────────────────────────────
  const bar = make('div', {id: 'flightBar'});
  hud.prepend(bar);

  // ── Time warp as a stepper (every device; the select stays for the code that sets it) ──────────────
  const warp = document.getElementById('warp'),
    warpLabel = warp?.closest('label');
  if (warp instanceof HTMLSelectElement && warpLabel) {
    const stepper = make('span', {className: 'stepper'}),
      slower = make('button', {text: '‹', label: '時間倍率を下げる'}),
      faster = make('button', {text: '›', label: '時間倍率を上げる'}),
      value = make('output');
    slower.type = faster.type = 'button';
    slower.title = '時間倍率を下げる ,';
    faster.title = '時間倍率を上げる .';
    stepper.dataset.stay = '';
    stepper.append(slower, value, faster);
    warp.after(stepper);
    warp.classList.add('stepped');
    warp.tabIndex = -1;
    const show = () => {
      const text = warp.selectedOptions[0]?.textContent ?? '';
      if (value.textContent !== text) value.textContent = text;
      showStepper(warp, slower, faster);
    };
    slower.onclick = () => {
      stepWarp(warp, 'Comma');
      show();
      slower.blur();
    };
    faster.onclick = () => {
      stepWarp(warp, 'Period');
      show();
      faster.blur();
    };
    warp.addEventListener('change', show);
    // The game also sets the select from code (a key press, an autopilot, a pause): follow it.
    onInstrumentTick(show);
    show();
  }

  // ── Inspector as a sheet: its own close button (the 機体 button is in the menu while flying) ─────────
  const inspectorToggle = document.querySelector<HTMLButtonElement>(
      '#panelDock button[aria-controls=inspector]'
    ),
    inspectorClose = make('button', {className: 'sheetClose', text: '×', label: '閉じる'});
  inspectorClose.type = 'button';
  inspectorClose.onclick = () => {
    if (inspectorToggle?.getAttribute('aria-expanded') === 'true') inspectorToggle.click();
  };
  inspector.querySelector('.panelhead')?.append(inspectorClose);
  registerSheet(
    inspector,
    () => !body.classList.contains('inspector-closed') && !body.classList.contains('at-center')
  );

  // ── Paint and the instrument drawer are sheets too ───────────────────────────────────────────
  const paint = document.getElementById('paintPanel'),
    paintTool = document.getElementById('paintTool');
  if (paint) {
    const close = make('button', {className: 'sheetClose', text: '×', label: '閉じる'});
    close.type = 'button';
    close.onclick = () => {
      if (!paint.hidden) paintTool?.click();
    };
    paint.prepend(close);
    registerSheet(paint, () => !paint.hidden && !body.classList.contains('flying'));
  }
  const systems = document.getElementById('flightSystems');
  if (systems instanceof HTMLDetailsElement)
    registerSheet(systems, () => systems.open && body.classList.contains('flying'));
  // The SAS directions are a small pop-up over the console: closed when a sheet opens over it.

  // ── Workshop tool bar: the four tools stay, the rest folds into ⋯ ────────────────────────────────
  const more = make('div', {id: 'toolbarMore'}),
    moreButton = make('button', {id: 'toolbarMoreButton', text: '⋯', label: '対称・スナップ'});
  moreButton.type = 'button';
  moreButton.setAttribute('aria-expanded', 'false');
  moreButton.setAttribute('aria-controls', 'toolbarMore');
  for (const node of [...toolbar.children])
    if (!(node instanceof HTMLButtonElement && (node.dataset.mode || node.id === 'paintTool')))
      more.append(node);
  toolbar.append(more);
  // Paint joins the three edit tools; ⋯ comes last.
  if (paintTool) more.before(paintTool);
  toolbar.append(moreButton);
  const showMore = (open: boolean) => {
    more.classList.toggle('open', open);
    moreButton.setAttribute('aria-expanded', String(open));
  };
  moreButton.onclick = () => showMore(!more.classList.contains('open'));
  document.getElementById('scene')?.addEventListener('pointerdown', () => showMore(false));

  // ── Parts tray handle (portrait): tap or drag to change its height ────────────────────────────────
  const handle = make('button', {id: 'trayHandle', label: '部品トレイの高さ'});
  handle.type = 'button';
  library.prepend(handle);
  let tray: (typeof TRAY_STATES)[number] = 'mid';
  const setTray = (next: (typeof TRAY_STATES)[number]) => {
    tray = next;
    body.dataset.tray = next;
  };
  setTray('mid');
  let drag: {y: number; moved: boolean} | null = null;
  handle.addEventListener('pointerdown', e => {
    drag = {y: e.clientY, moved: false};
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', e => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) < 28) return;
    const index = TRAY_STATES.indexOf(tray) + (dy < 0 ? 1 : -1);
    if (index >= 0 && index < TRAY_STATES.length) setTray(TRAY_STATES[index]);
    drag = {y: e.clientY, moved: true};
  });
  for (const type of ['pointerup', 'pointercancel'] as const)
    handle.addEventListener(type, () => {
      if (drag && !drag.moved && type === 'pointerup') setTray(tray === 'mid' ? 'high' : 'mid');
      drag = null;
    });
  // Choosing a part to place gives the view back.
  library.addEventListener('click', e => {
    if (tray === 'high' && e.target instanceof Element && e.target.closest('.partcard')) setTray('mid');
  });

  // ── Where each control lives: on phones in the bar or the menu, otherwise where it was ────────────
  const homes = new Map<Element, Home>();
  const place = (node: Element | null | undefined, target: Element | null) => {
    if (!node) return;
    if (!homes.has(node) && node.parentNode)
      homes.set(node, {parent: node.parentNode, next: node.nextSibling});
    if (target) {
      if (node.parentElement !== target) target.append(node);
      return;
    }
    const home = homes.get(node);
    if (home && node.parentNode !== home.parent)
      home.parent.insertBefore(node, home.next?.parentNode === home.parent ? home.next : null);
  };
  const q = (selector: string) => document.querySelector(selector);
  const viewToggles = [...document.querySelectorAll('.viewactions > button')].filter(
    b => !['undo', 'redo', 'frame', 'viewButton', 'photoButton', 'showButton'].includes(b.id)
  );
  // A touch screen has no keys: these labels lose their key letters there (the list of keys under them
  // is hidden by style.css). [selector, with a keyboard, on touch]; the text is the element's last node.
  const KEYED: readonly (readonly [string, string, string])[] = [
    ['.flightExtra > summary', '駆動系・トリム・キー操作', '駆動系・トリム'],
    ['label:has(> #rcsEnabled)', 'RCS · R', 'RCS'],
    ['label:has(> #steeringEnabled)', 'A/D 車輪操舵', '車輪操舵'],
    ['label:has(> #driveEnabled)', 'W/S 車輪駆動', '車輪駆動']
  ];
  const keyLabels = (touch: boolean) => {
    for (const [selector, keys, plain] of KEYED) {
      const text = q(selector)?.lastChild;
      if (text?.nodeType === 3) text.nodeValue = touch ? plain : keys;
    }
  };
  let arranged = '';
  const arrange = () => {
    const touch = body.classList.contains('touch'),
      flying = body.classList.contains('flying'),
      center = body.classList.contains('at-center'),
      key = [touch, flying, center].join();
    if (key === arranged) return;
    arranged = key;
    const on = (target: Element) => (touch ? target : null);
    place(q('.hudreadings.altimeter'), on(bar));
    place(q('#flightPause'), on(bar));
    // The switches of the console are one grid: beside the figure and the ball there is no room for more.
    place(q('#navigationAuto'), on(q('.navSwitches') ?? bar));
    place(q('#touchSasToggle'), on(q('.navSwitches') ?? bar));
    // The orbit and plan rows leave the console for a block of their own at the left of the view.
    place(q('#flightReadouts'), on(hud));
    place(q('#gauges'), touch ? q('#flightReadouts') : null);
    place(q('#openOrbitMap'), on(bar));
    place(q('.universalClock'), on(flightStatus));
    place(warpLabel, on(flightStatus));
    for (const id of ['autoWarpToggle', 'orbitInfo', 'maneuverHud', 'warpStatus', 'deliveryGuide'])
      place(document.getElementById(id), on(flightStatus));
    const header = q('body > header'),
      headright = q('header .headright');
    // Workshop: undo / redo / frame and 機体 sit in the bar; in flight 機体 is a menu entry.
    place(q('.viewactions'), touch && header ? header : null);
    place(q('#panelDock'), !touch ? null : flying ? flightActions : header);
    if (touch && headright && header) header.append(headright);
    place(q('#openDocking'), on(flightActions));
    place(q('#flightDelivery'), on(flightActions));
    place(q('#flightMenu .hudtop') ?? q('.menuFlight .hudtop'), on(flightBox));
    place(q('#vesselControls'), on(flightBox));
    place(q('.craftFiles'), on(files));
    if (touch && !files.contains(guide)) files.append(guide);
    for (const b of viewToggles) place(b, on(markers));
    place(q('#viewChoices'), on(markers));
    place(q('#language'), on(common));
    place(q('#audioButton'), touch && !center ? common : null);
    place(q('#fullscreenButton'), touch && !center ? menuHead : null);
    place(q('#toCenter'), on(common));
    place(q('#help'), on(common));
    place(q('#orbitOverlay > .mapTargets') ?? q('.mapReadings > .mapTargets'), on(mapReadings ?? body));
    keyLabels(touch);
    if (touch) mapSheets();
    if (!touch || center) showMenu(false);
    if (!touch) showMore(false);
  };
  // ── Orbit map: its panels are chips that open as the one sheet ─────────────────────────────────
  const overlay = document.getElementById('orbitOverlay'),
    mapReadings = q('#orbitOverlay .mapReadings'),
    mapPanels = new Set<HTMLDetailsElement>();
  const mapSheets = () => {
    if (!overlay || !mapReadings) return;
    for (const panel of mapReadings.querySelectorAll<HTMLDetailsElement>(':scope > details')) {
      if (mapPanels.has(panel)) continue;
      mapPanels.add(panel);
      panel.classList.add('sheetDetails');
      registerSheet(panel, () => panel.open && !overlay.hidden && body.classList.contains('touch'));
      panel.addEventListener('toggle', () => {
        if (!panel.open || !body.classList.contains('touch')) return;
        for (const other of mapPanels) if (other !== panel) other.open = false;
      });
    }
    // Opening the map shows the map, not a sheet over it: the panels start as chips.
    if (!overlay.hidden) for (const panel of mapPanels) panel.open = false;
    sheetsChanged();
  };
  if (overlay)
    new MutationObserver(() => {
      if (body.classList.contains('touch')) mapSheets();
      else sheetsChanged();
    }).observe(overlay, {attributes: true, attributeFilter: ['hidden']});
  // What stands on the console follows its height: a craft with many switches has a row more.
  const switches = q('.navSwitches');
  if (switches instanceof HTMLElement)
    onInstrumentTick(() => {
      // Four of them fill two columns, more take three (style.css).
      const few = [...switches.children].filter(e => e.getClientRects().length).length <= 4;
      if ((switches.dataset.few === '1') !== few) switches.dataset.few = few ? '1' : '';
    });
  const navConsole = q('.navpanel');
  if (navConsole)
    new ResizeObserver(() => {
      const height = navConsole.getBoundingClientRect().height;
      if (height) document.documentElement.style.setProperty('--console-h', Math.round(height) + 'px');
    }).observe(navConsole);
  arrange();
  new MutationObserver(() => {
    arrange();
    // Leaving the flight or the workshop closes the menu; a sheet opened from it replaces it.
    if (!menu.hidden && topSheet() !== menu) showMenu(false);
  }).observe(body, {attributes: true, attributeFilter: ['class']});
  sheetsChanged();
}
