// The one verdict on a design: what the checks of the 機体 panel (info-hub.ts) and the figures beside it (craft-will.ts)
// have found, the worst first. Nothing says "ready" while either has a complaint. Pure but for the two lists it keeps.
export interface Finding {
  text: string;
  /** How bad: 100 cannot be flown at all, 50 will go wrong, 20 worth knowing. */
  grave: number;
  /** It is about where the wheels stand: the strip shows where they may. */
  gear?: true;
  /** The parts it speaks of, to be shown on the craft. */
  parts?: readonly string[];
}
export type Source = 'checks' | 'will';
const found: Record<Source, readonly Finding[]> = {checks: [], will: []};
let listener: () => void = () => {};
export function onFindings(then: () => void): void {
  listener = then;
}
export function tellFindings(source: Source, list: readonly Finding[]): void {
  const same = JSON.stringify(list) === JSON.stringify(found[source]);
  found[source] = list;
  if (!same) listener();
}
export const worstFirst = (all: readonly Finding[]): Finding[] =>
  all
    .map((f, i) => ({f, i}))
    .sort((a, b) => b.f.grave - a.f.grave || a.i - b.i)
    .map(({f}) => f);
export const findings = (): Finding[] => worstFirst([...found.checks, ...found.will]);
