import {spec, type Part} from './catalog.js';
/** The part fields staging reads (a catalog Part satisfies it). */
export type StagePart = Pick<Part, 'id' | 'type' | 'shape' | 'stage' | 'parent'>;
/** One staged action: engine ignition, separation or parachute arming. effective is false for a separator with no parent edge. */
export interface StageAction {
  id: string;
  stage: number;
  kind: 'engine' | 'separate' | 'chute';
  label: string;
  effective: boolean;
}
/** One stage slot (possibly empty) of stagePlan. */
export interface StageSlot {
  stage: number;
  actions: StageAction[];
}

// Include empty slots: Space advances one integer, not one nonempty group.
export function stagePlan(parts: readonly StagePart[]): StageSlot[] {
  const actions = parts.flatMap(p => {
    const d = spec(p),
      a: StageAction[] = [];
    if (d.thrust) a.push({id: p.id, stage: p.stage, kind: 'engine', label: '点火', effective: true});
    if (d.decoupler)
      a.push({
        id: p.id,
        stage: p.stage,
        kind: 'separate',
        label: p.parent ? '分離' : '分離（親接続なし）',
        effective: !!p.parent
      });
    if (d.parachute)
      a.push({id: p.id, stage: p.stage, kind: 'chute', label: 'パラシュート待機', effective: true});
    return a;
  });
  if (!actions.length) return [];
  return Array.from({length: Math.max(...actions.map(a => a.stage)) + 1}, (_, stage) => ({
    stage,
    actions: actions.filter(a => a.stage === stage)
  }));
}

/** One icon of the stage box: a part, or every part of its symmetric set that does the same in the stage. */
export interface StageIcon {
  action: StageAction;
  ids: string[];
}
export function stageIcons(
  actions: readonly StageAction[],
  parts: readonly {id: string; symmetryGroup?: string | null}[]
): StageIcon[] {
  const icons: StageIcon[] = [],
    sets = new Map<string, StageIcon>();
  for (const action of actions) {
    const group = parts.find(p => p.id === action.id)?.symmetryGroup,
      key = group ? group + action.kind : '',
      known = key ? sets.get(key) : undefined;
    if (known) {
      known.ids.push(action.id);
      continue;
    }
    const icon = {action, ids: [action.id]};
    icons.push(icon);
    if (key) sets.set(key, icon);
  }
  return icons;
}
/**
 * Opens a new stage `at` for the parts `ids`: the stages from there on move one up, and the stage the parts
 * leave closes when nothing in it acts any more. Returns copies.
 */
export function insertStage<P extends StagePart = Part>(
  parts: readonly P[],
  ids: ReadonlySet<string>,
  at: number
): P[] {
  const from = parts.find(p => ids.has(p.id))?.stage;
  if (from === undefined || !Number.isInteger(at) || at < 0) throw Error('移動する作動部品がありません');
  const next = parts.map(p => ({
      ...structuredClone(p),
      stage: ids.has(p.id) ? at : p.stage >= at ? p.stage + 1 : p.stage
    })),
    left = from >= at ? from + 1 : from,
    empty = !stagePlan(next).find(s => s.stage === left)?.actions.length,
    closed = empty ? next.map(p => (p.stage > left ? {...p, stage: p.stage - 1} : p)) : next;
  if (closed.some(p => p.stage > 9)) throw Error('段は10個までです');
  return closed;
}

export function moveStage<P extends StagePart = Part>(
  parts: readonly P[],
  from: number,
  direction: number
): P[] {
  const to = from + direction;
  if (!Number.isInteger(from) || ![-1, 1].includes(direction) || from < 0 || from > 9 || to < 0 || to > 9)
    throw Error('段は0〜9の範囲で移動できます');
  if (!stagePlan(parts).find(s => s.stage === from)?.actions.length)
    throw Error('移動する作動部品がありません');
  // Swap every assignment, including passive parts, without changing topology.
  return parts.map(p => ({
    ...structuredClone(p),
    stage: p.stage === from ? to : p.stage === to ? from : p.stage
  }));
}
