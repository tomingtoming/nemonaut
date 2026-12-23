import {preset} from '../../dist/catalog.js';
/** The cargo aircraft as it was up to v22: the payload under the middle of the bay's ceiling, without a rack. */
export function hungHigh() {
  const parts = preset('transport-cargo'),
    bay = parts.find(p => p.type === 'cargoBay'),
    ring = parts.find(p => p.type === 'decoupler'),
    rack = new Set(parts.filter(p => p.type === 'truss').map(p => p.id)),
    payload = new Set([ring.id]);
  for (const p of parts) if (payload.has(p.parent)) payload.add(p.id);
  ring.parent = bay.id;
  ring.attachment = {mode: 'node', parentNode: 6, ownNode: 1};
  for (const p of parts)
    if (payload.has(p.id)) {
      p.p[1] += 3;
      p.p[2] -= 3;
    }
  return parts.filter(p => !rack.has(p.id));
}
