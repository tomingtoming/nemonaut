// Naming a craft that already flies (KSP: "Rename Vessel"): what a typed name becomes, and where a craft
// carries its name. Pure; the field one types in is name-field.ts, its places are craft-rename.ts.

/** The longest name a save takes (flight-save.ts, world-save.ts, core.ts). */
export const NAME_LIMIT = 80;
/** Controls and line ends, and the marks that turn the reading direction of everything after them. */
const UNPRINTED = /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu,
  /** Spaces and characters without a picture: a name of nothing else cannot be seen or pressed. */
  BLANK = /^[\p{Z}\p{C}]*$/u;
/** The first `length` UTF-16 units of a text, never half of a character that takes two (an emoji). */
export function cutText(text: string, length: number): string {
  const cut = text.slice(0, length);
  return cut.length < text.length && /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
}
/** What was typed as a name on one line within the limit; `old` when nothing is left of it. */
export function cleanName(typed: string, old: string): string {
  const name = cutText(typed.replace(UNPRINTED, ' ').trim(), NAME_LIMIT).trim();
  return BLANK.test(name) ? old : name;
}
interface Origin {
  name: string;
  epoch: number;
}
/** A flown vessel or one of a saved world: both keep the name in the same places. */
export interface NamedCraft {
  vesselName?: string;
  parts: {missionOrigin?: Origin}[];
}
/**
 * Gives a craft its new name. Stages it drops from now on are named after it (separation-name.ts); what it
 * has dropped keeps its name. Once docked, parts remember the name of the craft they came with and give
 * it back when it undocks (docking.ts). A docked whole goes by the name of the craft that was flown at the
 * docking, whose parts lead: the new name is that craft's too, so it survives the undocking, and the
 * craft docked to it keep their own.
 */
export function renameCraft(craft: NamedCraft, name: string): void {
  const lead = craft.parts.find(p => p.missionOrigin)?.missionOrigin;
  craft.vesselName = name;
  if (!lead) return;
  const {name: old, epoch} = lead;
  for (const p of craft.parts)
    if (p.missionOrigin?.name === old && p.missionOrigin.epoch === epoch) p.missionOrigin = {name, epoch};
}
