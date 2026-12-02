// Catalogue thumbnails kept across visits in IndexedDB, so a returning player renders none. One store,
// keys "<build id>:<part type>", values PNG blobs; entries of other builds are dropped when the store is
// opened. A development build ("dev") is never cached: its parts change without the id changing. Every
// failure (private mode, quota, a blocked upgrade) just means "not cached".
const DATABASE = 'nemonaut-thumbnails',
  STORE = 'thumbnails';
const request = <V>(r: IDBRequest<V>): Promise<V> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? Error('IndexedDB'));
  });
export interface ThumbnailCache {
  /** Cached images of this build by part type. */
  entries: Map<string, Blob>;
  put(type: string, image: Blob): void;
}
const none: ThumbnailCache = {entries: new Map(), put() {}};
export async function openThumbnailCache(build: string): Promise<ThumbnailCache> {
  if (build === 'dev' || typeof indexedDB === 'undefined') return none;
  try {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    const db = await request(open),
      prefix = build + ':',
      store = db.transaction(STORE, 'readwrite').objectStore(STORE),
      keys = await request(store.getAllKeys()),
      entries = new Map<string, Blob>();
    for (const key of keys) {
      if (typeof key !== 'string' || !key.startsWith(prefix)) {
        store.delete(key);
        continue;
      }
      const value: unknown = await request(store.get(key));
      if (value instanceof Blob) entries.set(key.slice(prefix.length), value);
    }
    return {
      entries,
      put(type, image) {
        try {
          db.transaction(STORE, 'readwrite')
            .objectStore(STORE)
            .put(image, prefix + type);
        } catch {
          // Not cached; nothing else depends on it.
        }
      }
    };
  } catch {
    return none;
  }
}
