// The pictures of the parts are files now (tools/part-pictures.mjs). Until version 25 December 2026 each browser took them itself and
// kept them in a store of its own, some megabytes of it: that is given back.
export function dropThumbnailStore(): void {
  try {
    if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase('nemonaut-thumbnails');
  } catch {
    // (A private window without a store has nothing to give back.)
  }
}
