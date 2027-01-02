// What the screenshot tools share (shots.mjs: rendering scenes and frame times; ui-shots.mjs: UI states):
// a static server for dist on a free port, a headless Chromium on the real GPU, and the renderer check.
// NODE_PATH must reach a `playwright` package (it is not a dependency of this repository).
import http from 'node:http';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.glb': 'model/gltf-binary',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain'
};
/** Serves `dir` on a port the system picks (127.0.0.1); resolves with the listening server. */
export function serve(dir) {
  const server = http.createServer(async (req, res) => {
    try {
      let p = path.resolve(dir, '.' + decodeURIComponent(new URL(req.url, 'http://local').pathname));
      if (p === dir) p = path.join(dir, 'index.html');
      if (!p.startsWith(dir + path.sep)) throw Error();
      const body = await readFile(p);
      res.writeHead(200, {'Content-Type': mime[path.extname(p)] || 'application/octet-stream'});
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}
/** Headless Chromium on the GPU. `uncapped` turns vsync and the frame-rate limit off (frame times). */
export function launchBrowser({uncapped = false} = {}) {
  const {chromium} = createRequire(import.meta.url)('playwright');
  return chromium.launch({
    args: [
      '--enable-gpu',
      '--use-angle=vulkan',
      '--enable-features=Vulkan',
      ...(uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio'
    ]
  });
}
/** Waits for the models that the game brings beside its start (src/asset-loader.ts): a picture or a count wants them all. */
export const allModels = page =>
  page.evaluate(async () => {
    const {wantModels} = await import('./asset-loader.js');
    await wantModels(null);
  });
/** The WebGL renderer the page got; throws on a software renderer unless `allowSoftware`. */
export async function checkRenderer(page, allowSoftware) {
  const gl = await page.evaluate(() => {
    const c = document.createElement('canvas').getContext('webgl2'),
      e = c?.getExtension('WEBGL_debug_renderer_info');
    return c && e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'no-webgl';
  });
  console.log('gl: ' + gl);
  if (/SwiftShader|llvmpipe|no-webgl/i.test(gl) && !allowSoftware)
    throw Error('software renderer: frame times would be meaningless (pass --allow-software to go on)');
  return gl;
}
