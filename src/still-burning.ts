// Whether the next stage lets go of engines that still push: then the stage that falls behind runs into the one above
// (stage-ram.ts). Said beside the stage button, never held against the press.
import {spec, type Part} from './catalog.js';

export interface BurningCraft {
  started: boolean;
  stage: number;
  parts: readonly Part[];
  engineThrust: ReadonlyMap<string, number>;
}
/** What burns in the parts the next press drops: 'solid' where a motor among them cannot be shut down. */
export function nextDropBurns(f: BurningCraft): 'liquid' | 'solid' | null {
  if (!f.started) return null;
  const gone = new Set(
    f.parts.filter(p => p.parent && spec(p).decoupler && p.stage === f.stage + 1).map(p => p.id)
  );
  if (!gone.size) return null;
  for (let size = -1; size !== gone.size;) {
    size = gone.size;
    for (const p of f.parts) if (p.parent && gone.has(p.parent)) gone.add(p.id);
  }
  let found: 'liquid' | null = null;
  for (const p of f.parts) {
    if (!gone.has(p.id) || !((f.engineThrust.get(p.id) ?? 0) > 0)) continue;
    if (spec(p).solidMotor) return 'solid';
    found = 'liquid';
  }
  return found;
}
/** The line under the stage button; '' while there is nothing to warn of. */
export function burningWarning(f: BurningCraft, touch: boolean): string {
  const burns = nextDropBurns(f);
  return burns === 'solid'
    ? 'まだ燃えています。燃え尽きてから切り離す'
    : burns
      ? touch
        ? '噴射中 · 燃えつきるまで待つ'
        : '噴射中 · 燃えつきるまで待つ（すぐ切り離すなら、先にX）'
      : '';
}
