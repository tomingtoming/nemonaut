// Fetches a model, again after a short wait where the line failed: over a weak one, or in a browser that has too many requests
// open, one of two hundred lost models kept the whole game from starting. One that merely stays away is asked for again by
// steady-fetch.ts. No import-time side effects.
import {DefaultLoadingManager, LoaderUtils} from 'three';
import {GLTFLoader, type GLTF} from 'three/addons/loaders/GLTFLoader.js';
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
let loader: GLTFLoader | null = null;
export const loadModel = (url: string): Promise<GLTF> =>
  tryAgain(() => steadyBytes(DefaultLoadingManager.resolveURL(url))).then(bytes =>
    (loader ??= new GLTFLoader()).parseAsync(bytes, LoaderUtils.extractUrlBase(url))
  );
