import {PARTS} from '../../dist/catalog.js';
/** The parts still aboard after the stages up to `stage` have fired: what hangs on their separators is gone. */
export function removeFor(parts, stage) {
  const gone = new Set(
    parts.filter(p => p.parent && PARTS[p.type].decoupler && p.stage <= stage).map(p => p.id)
  );
  for (let size = -1; size !== gone.size;) {
    size = gone.size;
    for (const p of parts) if (p.parent && gone.has(p.parent)) gone.add(p.id);
  }
  return parts.filter(p => !gone.has(p.id));
}
