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
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
interface Decoded {
  width: number;
  height: number;
  close(): void;
}
/**
 * Whether a cached entry is a PNG of the thumbnail's size that the browser can decode. Anything else (a
 * damaged or foreign value under the right key) is rendered again and replaced instead of showing broken.
 */
export async function usableThumbnail(
  image: Blob,
  width: number,
  height: number,
  decode: ((image: Blob) => Promise<Decoded>) | undefined = globalThis.createImageBitmap
): Promise<boolean> {
  try {
    if (image.type !== 'image/png') return false;
    const head = new DataView(await image.slice(0, 24).arrayBuffer());
    if (head.byteLength < 24 || PNG_SIGNATURE.some((b, i) => head.getUint8(i) !== b)) return false;
    if (head.getUint32(16) !== width || head.getUint32(20) !== height) return false;
    if (!decode) return true;
    const bitmap = await decode(image),
      fits = bitmap.width === width && bitmap.height === height;
    bitmap.close();
    return fits;
  } catch {
    return false;
  }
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
