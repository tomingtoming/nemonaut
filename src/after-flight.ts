// A craft that has flown and come home whole: the hall invites once to give it a name (first-build.ts). Pure but for what it
// remembers of this visit.
let whole: ReadonlySet<string> | null = null;
const asked = new Set<string>();
export function cameHome(parts: readonly {id: string}[]): void {
  whole = new Set(parts.map(p => p.id));
}
/** The name a craft has while nobody has given it one. */
const UNNAMED = /^\s*(Untitled\b.*)?$/;
/** Whether to ask for a name now: for the craft that has just come home, once, while it has none. */
export const wantsName = (parts: readonly {id: string}[], name: string): boolean =>
  !!whole && UNNAMED.test(name) && parts.some(p => whole?.has(p.id) && !asked.has(p.id));
export function nameAsked(): void {
  for (const id of whole ?? []) asked.add(id);
  whole = null;
}
