// `?perf` in the page URL turns on the on-screen performance readout. Only this flag is read at start;
// the readout itself (perf-overlay.ts) is imported when the flag is set and is left out of the module
// preload list, so without the flag it is neither fetched nor run. `?perf=0` and `?perf=off` count as off.
export function perfRequested(search: string): boolean {
  const params = new URLSearchParams(search);
  if (!params.has('perf')) return false;
  const value = (params.get('perf') ?? '').toLowerCase();
  return value !== '0' && value !== 'off' && value !== 'false';
}
