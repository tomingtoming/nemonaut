// Fetches a model, again after a short wait where the line failed: over a weak one, or in a browser that has too many requests
// open, one of two hundred lost models kept the whole game from starting. One that merely stays away is asked for again by
// steady-fetch.ts. The models come packed (gzip), a third of their size: nobody on the way does it for this kind of file. The
// packed file is named after its content (tools/build.mjs), so a browser keeps it. No import-time side effects.
import {DefaultLoadingManager, LoaderUtils} from 'three';
import {GLTFLoader, type GLTF} from 'three/addons/loaders/GLTFLoader.js';
import {MODEL_FILES} from './model-files.js';
import {steadyBytes} from './steady-fetch.js';

/** Waits (ms) before the second, third, … try; each a little longer or shorter, so that many do not come back at once. */
export const WAITS: readonly number[] = [400, 1200, 3000, 6000];
/** Whether another try can help: a line that broke, a server that is busy; not a file that is not there or is no model. */
export function worthAgain(error: unknown): boolean {
  if (
    typeof error === 'object' &&
    error !== null &&
    'response' in error &&
    error.response instanceof Response
  )
    return error.response.status >= 500 || error.response.status === 429 || error.response.status === 408;
  // (What fetch() throws for a line that broke.)
  return error instanceof TypeError || (error instanceof DOMException && error.name === 'NetworkError');
}
export async function tryAgain<V>(
  get: () => Promise<V>,
  wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))
): Promise<V> {
  for (const ms of WAITS)
    try {
      return await get();
    } catch (error) {
      if (!worthAgain(error)) throw error;
      await wait(ms * (0.75 + 0.5 * Math.random()));
    }
  return get();
}
const fetched = (url: string): Promise<ArrayBuffer> =>
  tryAgain(() => steadyBytes(DefaultLoadingManager.resolveURL(url)));
/** Unpacks gzip; what is none (a server may have unpacked it on the way) stays as it is. */
export async function unpacked(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const [a, b] = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (a !== 0x1f || b !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
async function modelBytes(url: string): Promise<ArrayBuffer> {
  const packed = MODEL_FILES[url.replace(/^\.\//, '')];
  if (packed && typeof DecompressionStream === 'function')
    try {
      return await unpacked(await fetched('./' + packed));
    } catch (error) {
      // (A page from before the site was replaced: the model itself keeps its name.)
      if (!(typeof error === 'object' && error !== null && 'response' in error)) throw error;
    }
  return fetched(url);
}
const ahead = new Map<string, Promise<ArrayBuffer>>();
/** Fetches a model that loadModel() will be asked for; the promise is for who wants to know when it is here. */
export function fetchAhead(url: string): Promise<ArrayBuffer> {
  let bytes = ahead.get(url);
  if (!bytes) {
    bytes = modelBytes(url);
    // (Who takes it hears of a failure.)
    bytes.catch(() => {});
    ahead.set(url, bytes);
  }
  return bytes;
}
let loader: GLTFLoader | null = null;
export async function loadModel(url: string): Promise<GLTF> {
  const before = ahead.get(url);
  ahead.delete(url);
  const bytes = await (before ? before.catch(() => modelBytes(url)) : modelBytes(url));
  return (loader ??= new GLTFLoader()).parseAsync(bytes, LoaderUtils.extractUrlBase(url));
}
