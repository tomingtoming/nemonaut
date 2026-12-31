import * as T from 'three';
import type {AeroPart, MassPart} from './aero.js';
import {centerOfMass, type MassCenteredVessel} from './center-of-mass.js';
// The centre of a vessel is its centre of mass; the older name stays for its importers.
export {centerOfMass as centerOfVessel} from './center-of-mass.js';
import {spec} from './catalog.js';
import {fleet} from './fleet.js';
import {keepWorld} from './world-target.js';
export interface NavigationPart extends AeroPart, MassPart {
  id: string;
  dockPartner?: string;
}
export interface DockingPortPair {
  own: string;
  target: string;
}
export interface CenteredVessel extends MassCenteredVessel {
  parts: readonly NavigationPart[];
  fuel?: import('./resources.js').FuelMap | number;
  ballast?: number;
  thermal?: ReadonlyMap<string, {ablator?: number}> | null;
}
export interface MovingVessel extends CenteredVessel {
  vel: T.Vector3;
}
export interface NavigationVessel extends MovingVessel {
  detached: NavigationVessel[];
  navigationTarget?: NavigationVessel | null;
  targetPartId?: string | null;
  dockingPorts?: DockingPortPair | null;
  portTranslationEnabled?: boolean;
  sasMode: string;
  holdQ?: T.Quaternion;
}
export interface RelativeState {
  distance: number;
  speed: number;
  closing: number;
  direction: T.Vector3 | null;
  braking: T.Vector3 | null;
  offset: T.Vector3;
  velocity: T.Vector3;
}
export interface ResolveTargetOptions {
  strict?: boolean;
}
export const TARGET_MODES: string[] = ['target', 'relativeRetrograde', 'dock'];
export function relativeState(
  v: MovingVessel,
  target: MovingVessel | null | undefined
): RelativeState | null {
  if (!target || v === target) return null;
  const offset = centerOfMass(target).sub(centerOfMass(v)),
    velocity = target.vel.clone().sub(v.vel),
    distance = offset.length(),
    speed = velocity.length(),
    direction = distance > 1e-6 ? offset.clone().divideScalar(distance) : null;
  return {
    distance,
    speed,
    closing: direction ? -velocity.dot(direction) : 0,
    direction,
    braking: speed > 0.01 ? velocity.clone().divideScalar(speed) : null,
    offset,
    velocity
  };
}
export function setTarget(
  root: NavigationVessel,
  v: NavigationVessel,
  target: NavigationVessel | null | undefined
): void {
  const vessels = fleet(root);
  if (!vessels.includes(v) || target === v || (target && !vessels.includes(target)))
    throw Error('目標は同じ飛行に属する他の機体を選んでください');
  if (v.navigationTarget !== target) {
    v.dockingPorts = null;
    v.portTranslationEnabled = false;
  }
  v.targetPartId = target ? (target.parts.find(p => spec(p).control) || target.parts[0]).id : null;
  v.navigationTarget = target || null;
  // (One target: a craft takes the place of a world, and clearing it clears either.)
  keepWorld(v, null);
  if (!target && TARGET_MODES.includes(v.sasMode)) {
    v.sasMode = 'hold';
    v.holdQ = v.q.clone();
  }
}
// A part ID survives vessel re-rooting and follows the correct branch on staging.
export function resolveTargets(root: NavigationVessel, options: ResolveTargetOptions = {}): void {
  return resolveWorldTargets(fleet(root), options);
}
export function resolveWorldTargets(
  vessels: readonly NavigationVessel[],
  {strict = false}: ResolveTargetOptions = {}
): void {
  const owners = new Map<string, NavigationVessel>(
    vessels.flatMap(v => v.parts.map((p): [string, NavigationVessel] => [p.id, v]))
  );
  for (const v of vessels) {
    const target = v.targetPartId ? owners.get(v.targetPartId) : null;
    if (v.targetPartId && (!target || target === v)) {
      if (strict) throw Error('保存された目標が存在しないか自機を指しています');
      v.targetPartId = null;
    }
    v.navigationTarget = target && target !== v ? target : null;
    if (!v.navigationTarget && TARGET_MODES.includes(v.sasMode)) {
      if (strict) throw Error('目標なしの相対SASは復帰できません');
      v.sasMode = 'hold';
      v.holdQ = v.q.clone();
    }
    const ports = v.dockingPorts;
    if (ports) {
      const a = v.parts.find(p => p.id === ports.own),
        b = v.navigationTarget?.parts.find(p => p.id === ports.target);
      if (!a || !b || !spec(a).docking || !spec(b).docking || a.dockPartner || b.dockPartner) {
        if (strict) throw Error('保存されたポート選択が不正です');
        v.dockingPorts = null;
        v.portTranslationEnabled = false;
      }
    }
    if (!v.dockingPorts && (v.sasMode === 'dock' || v.portTranslationEnabled)) {
      if (strict) throw Error('ポートなしの誘導は復帰できません');
      v.sasMode = 'hold';
      v.holdQ = v.q.clone();
      v.portTranslationEnabled = false;
    }
  }
}

// Both the part windows and the navigation panel use the same pair transition.
export function selectDockingPorts(
  v: NavigationVessel,
  ownId: string | null | undefined,
  targetId: string | null | undefined
): boolean {
  const clear = ownId == null && targetId == null;
  const own = v.parts.find(p => p.id === ownId),
    target = v.navigationTarget?.parts.find(p => p.id === targetId);
  if (
    !clear &&
    (!own || !target || !spec(own).docking || !spec(target).docking || own.dockPartner || target.dockPartner)
  )
    return false;
  const changed = clear
    ? !!v.dockingPorts
    : v.dockingPorts?.own !== ownId || v.dockingPorts?.target !== targetId;
  if (changed) {
    v.portTranslationEnabled = false;
    if (v.sasMode === 'dock') {
      v.sasMode = 'hold';
      v.holdQ = v.q.clone();
    }
  }
  if (clear) v.dockingPorts = null;
  else {
    if (!own || !target) throw Error('選択したポートが見つかりません');
    v.dockingPorts = {own: own.id, target: target.id};
    v.targetPartId = targetId;
  }
  return true;
}
