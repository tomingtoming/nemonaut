import {randomId} from './random-id.js';
import {grainsOf} from './grain-power.js';
import {usesGrains} from './light-drive.js';
import {isPartType, spec, typeOnly, type Part, type PartType} from './catalog.js';
type Vector3 = import('three').Vector3;
export type FailureCause = 'impact' | 'thermal' | 'structural' | 'scrape';
const CAUSES: readonly string[] = ['impact', 'thermal', 'structural', 'scrape'];
export type FailureEffect = 'fuel-burst' | 'fragments';
/** Who did it, where that was not the ground, the air or the craft itself (stage-ram.ts). */
export interface FailureOrigin {
  /** A stage let go that ran into it, the jet of an engine that burnt too near, or a drive's light (light-burns.ts). */
  by: 'stage' | 'plume' | 'light';
  /** By the explosion that followed. */
  blast?: boolean;
}
export interface FailureEvent {
  id: string;
  partId: string;
  type: PartType;
  cause: FailureCause;
  time: number;
  position: number[];
  velocity: number[];
  speed: number;
  fuel: number;
  temperature: number;
  effect: FailureEffect;
  origin?: FailureOrigin;
}
export interface FailureRecorder {
  failureEvents?: FailureEvent[];
  fuel: ReadonlyMap<string, number>;
  thermal: ReadonlyMap<string, {temperature?: number}>;
  universalTime: number;
  pos: Vector3;
  vel: Vector3;
}

/** Grains (kg) in tanks that heat or light has burnt open since they were last asked for: they go off (grain-blast.ts). */
const burnt = new WeakMap<FailureRecorder, {partId: string; grains: number; at: Vector3}[]>();
export const hasBurntGrains = (f: FailureRecorder): boolean => !!burnt.get(f)?.length;
export function takeBurntGrains(f: FailureRecorder): {partId: string; grains: number; at: Vector3}[] {
  const all = burnt.get(f) ?? [];
  burnt.delete(f);
  return all;
}
export const FAILURE_EVENT_LIMIT = 64;
/** `part`: which one it was, where that is known better than by the name of its kind. */
export function failureCaption(
  e: Pick<FailureEvent, 'type' | 'cause' | 'effect' | 'origin'>,
  part?: string | null
): string {
  return (
    // The part's name, not its catalogue code: "CP-1" says nothing to a new player.
    (part ?? spec(typeOnly(e.type))?.name ?? e.type) +
    ' · ' +
    (e.origin?.blast
      ? '爆発で破損'
      : ({impact: '衝突で破損', thermal: '熱損傷', structural: '荷重で破断', scrape: '地面で擦り切れ'}[
          e.cause
        ] ?? '破損')) +
    (e.effect === 'fuel-burst' ? ' · 推進剤破裂' : '')
  );
}
// History is simulation data. Rendering must never invent a failure or consume fuel.
export function recordFailure(
  f: FailureRecorder,
  part: Pick<Part, 'id' | 'type' | 'shape'> | null | undefined,
  cause: FailureCause,
  {
    speed = 0,
    position,
    spilt = false,
    origin
  }: {
    speed?: number;
    position?: Vector3 | null;
    /** Its propellant runs out without a fire. */
    spilt?: boolean;
    origin?: FailureOrigin;
  } = {}
): FailureEvent | null {
  if (!part || !CAUSES.includes(cause)) throw Error('Invalid failure cause');
  f.failureEvents ??= [];
  if (f.failureEvents.some(e => e.partId === part.id)) return null;
  const d = spec(part),
    grains = grainsOf(part, f.fuel.get(part.id)),
    // (Grains that nobody lights only scatter.)
    fuel = spilt || usesGrains(part) ? 0 : Math.max(0, f.fuel.get(part.id) || 0);
  const event: FailureEvent = {
    id: randomId(),
    partId: part.id,
    type: part.type,
    cause,
    time: f.universalTime,
    position: position?.toArray() ?? f.pos.toArray(),
    velocity: f.vel.toArray(),
    speed: Math.max(0, speed),
    fuel,
    temperature: f.thermal.get(part.id)?.temperature ?? 288.15,
    effect: fuel > 0 && (d.fuel || d.monoprop) ? 'fuel-burst' : 'fragments',
    ...(origin && {origin})
  };
  if (grains > 0 && cause === 'thermal')
    burnt.set(f, [
      ...(burnt.get(f) ?? []),
      {partId: part.id, grains, at: position?.clone() ?? f.pos.clone()}
    ]);
  f.failureEvents.push(event);
  if (f.failureEvents.length > FAILURE_EVENT_LIMIT) f.failureEvents.shift();
  return event;
}
export function validateFailureEvents(value: unknown): FailureEvent[] {
  if (value === undefined) return [];
  if (!isFailureEventList(value)) throw Error('破損履歴が不正です');
  return structuredClone(value);
}
// The checks run on untrusted save data; the elements are typed only once every check passes.
function isFailureEventList(value: unknown): value is FailureEvent[] {
  const ids = new Set<string>();
  if (!Array.isArray(value) || value.length > FAILURE_EVENT_LIMIT) return false;
  let last = -1;
  for (const e of value) {
    if (
      !e ||
      typeof e.id !== 'string' ||
      !e.id.length ||
      e.id.length > 200 ||
      ids.has(e.id) ||
      typeof e.partId !== 'string' ||
      !e.partId.length ||
      e.partId.length > 200 ||
      !isPartType(e.type) ||
      !CAUSES.includes(e.cause)
    )
      return false;
    ids.add(e.id);
    if (
      !(['time', 'speed', 'fuel', 'temperature'] as const).every(
        k => Number.isFinite(e[k]) && e[k] >= 0 && e[k] <= 1e12
      ) ||
      e.time < last
    )
      return false;
    last = e.time;
    for (const k of ['position', 'velocity'] as const)
      if (
        !Array.isArray(e[k]) ||
        e[k].length !== 3 ||
        e[k].some((n: unknown) => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 1e12)
      )
        return false;
    if (e.origin !== undefined && !['stage', 'plume', 'light'].includes(e.origin?.by)) return false;
    // What a part with its own shape held is not in the record: only stock parts have a known limit.
    const d = spec(typeOnly(e.type)),
      most = d.shape ? Infinity : d.fuel || d.monoprop || 0;
    if (e.fuel > most || e.effect !== (e.fuel > 0 && most ? 'fuel-burst' : 'fragments')) return false;
  }
  return true;
}
