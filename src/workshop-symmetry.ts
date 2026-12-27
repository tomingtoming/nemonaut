export const RADIAL_COUNTS = [1, 2, 3, 4, 6, 8];
export function nextSymmetry(value: string, mode: string, reverse = false): string {
  const values = mode === 'mirror' ? ['1', 'mirror'] : RADIAL_COUNTS.map(String);
  const i = Math.max(0, values.indexOf(value));
  return values[(i + (reverse ? -1 : 1) + values.length) % values.length];
}
/**
 * The next number for a set that stands on the craft: a key that counts must not take a side of it away. X goes up and from
 * the largest round to two, Shift+X down to two; one alone is chosen by its name in the list. Null: there is no such number.
 */
export function nextStanding(value: string, mode: string, reverse = false): string | null {
  if (mode === 'mirror') return value === 'mirror' || reverse ? null : 'mirror';
  const values = RADIAL_COUNTS.slice(1).map(String),
    i = values.indexOf(value);
  if (i < 0) return reverse ? null : values[0];
  return reverse ? (values[i - 1] ?? null) : values[(i + 1) % values.length];
}
/** What the bar speaks of meanwhile, in place of the next part to be put on. */
export interface LentSymmetry {
  value: string;
  axis?: 'vessel' | 'parent';
  /** What it is: 「選んだ3部品」, 「手の中の部品」. */
  words: string;
  /** The part whose set it is. */
  id?: string;
  /** A set that stands already: another number is carried out at once. Without it the number is only held for the hand. */
  change?: (value: string) => void;
}
export interface WorkshopSymmetry {
  toggle(): void;
  /** Switches what the copies are arranged around: the vessel's central axis or the part attached to. */
  toggleAxis(): void;
  /** The next number. 'set': of a set that stands; 'none': that has no such number; 'next': of what is put on next. */
  cycle(reverse?: boolean): 'set' | 'none' | 'next';
  setBay(bay: string): void;
  /** Lets the bar speak of something else; null: of the next part again, with the player's own setting for that. */
  lend(to: LentSymmetry | null): void;
}
export function mountWorkshopSymmetry(
  select: HTMLSelectElement,
  button: HTMLElement,
  axisButton: HTMLElement,
  target: HTMLElement,
  /** The player has chosen another arrangement for what is in the hand or comes next. */
  changed: () => void = () => {}
): WorkshopSymmetry {
  let mode = 'radial',
    radial = '1',
    mirrored = 'mirror',
    /** The number a standing set had before R: a second R brings it back. */
    turned: {id: string | undefined; from: string; to: string} | null = null,
    turning = false,
    lent: LentSymmetry | null = null,
    /** The setting for the next part, while something else has the bar. */
    own = {mode, radial, mirrored, value: '1', axis: 'vessel'};
  // workshop-place.ts reads the choice from data-axis ('vessel' | 'parent').
  function renderAxis(axis: string) {
    axisButton.dataset.axis = axis;
    axisButton.innerHTML = `${axis === 'parent' ? '付ける部品' : '機体'}<span class="keyhint"> V</span>`;
    axisButton.classList.toggle('active', axis === 'parent');
  }
  const toggleAxis = () => {
    if (lent?.change) return;
    renderAxis(axisButton.dataset.axis === 'parent' ? 'vessel' : 'parent');
    changed();
  };
  axisButton.onclick = toggleAxis;
  renderAxis('vessel');
  function render(value: string) {
    select.innerHTML =
      mode === 'mirror'
        ? '<option value="1">なし</option><option value="mirror">鏡面 ×2</option>'
        : RADIAL_COUNTS.map(n => `<option value="${n}">${n === 1 ? 'なし' : '軸対称 ×' + n}</option>`).join(
            ''
          );
    select.value = value;
    // The key letter sits in .keyhint, which touch devices hide.
    button.innerHTML = `${mode === 'mirror' ? '鏡面' : '軸対称'}<span class="keyhint"> R</span>`;
  }
  const say = () => {
    target.textContent = lent?.words ?? '次に置く部品';
    target.classList.toggle('standing', !!lent?.change);
  };
  const change = () => {
    if (lent?.change) {
      const {value} = select;
      // (Where it cannot be done the bar goes on showing what stands.)
      select.value = lent.value;
      lent.change(value);
    } else {
      if (mode === 'radial') radial = select.value;
      else mirrored = select.value;
      changed();
    }
  };
  select.onchange = change;
  function toggle() {
    if (select.disabled) return;
    if (lent?.change && lent.value !== '1') {
      const {id, value: from, change: carryOut} = lent,
        back = turned && turned.id === id && turned.to === from ? turned.from : null,
        to = back ?? (mode === 'radial' ? 'mirror' : '2');
      turned = {id, from, to};
      turning = true;
      carryOut(to);
      turning = false;
      return;
    }
    if (mode === 'radial') {
      radial = select.value;
      mode = 'mirror';
      render(lent?.change ? '1' : mirrored);
    } else {
      mirrored = select.value;
      mode = 'radial';
      render(lent?.change ? '1' : radial);
    }
    changed();
  }
  button.onclick = toggle;
  render('1');
  say();
  return {
    toggle,
    toggleAxis,
    cycle(reverse = false) {
      if (select.disabled) return 'next';
      const standing = !!lent?.change,
        next = standing
          ? nextStanding(select.value, mode, reverse)
          : nextSymmetry(select.value, mode, reverse);
      if (next === null) return 'none';
      select.value = next;
      change();
      return standing ? 'set' : 'next';
    },
    setBay(bay: string) {
      lent = null;
      mode = bay === 'sph' ? 'mirror' : 'radial';
      mirrored = 'mirror';
      render(mode === 'mirror' ? mirrored : radial);
      say();
    },
    lend(to) {
      if (!lent && !to) return;
      if (!lent)
        own = {mode, radial, mirrored, value: select.value, axis: axisButton.dataset.axis ?? 'vessel'};
      lent = to;
      // (With the number the part chosen may be another one of the set; and two that face each other are named round, not
      // mirrored, in the upright hall.)
      if (turning && turned && to) Object.assign(turned, {id: to.id, to: to.value});
      if (to) {
        mirrored = 'mirror';
        mode = to.value === 'mirror' ? 'mirror' : to.value === '1' ? own.mode : 'radial';
        render(to.value);
        renderAxis(to.axis ?? own.axis);
      } else {
        ({mode, radial, mirrored} = own);
        render(own.value);
        renderAxis(own.axis);
      }
      say();
    }
  };
}
