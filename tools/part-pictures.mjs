// Takes the pictures of the parts library and writes them to src/assets/cards/, with what they were taken from in
// tools/part-pictures.json. To be run after a change of a part's model, size or shape, or of the paint and the light of parts.
// Usage: node tools/build.mjs --quiet && node tools/part-pictures.mjs [name ...]   (names as the files, without ending; all if none)
// (NODE_PATH must reach playwright, as for tools/shots.mjs; a machine with a graphics card.)
import {mkdirSync, writeFileSync} from 'node:fs';
import {pictureKeys} from './part-picture-keys.mjs';
import {checkRenderer, launchBrowser, serve} from './shots-common.mjs';

/** As they are shipped: a card is 150 by 78 at most, on a phone with two and a half pixels to one. */
const WIDE = 300,
  HIGH = 200,
  QUALITY = 0.8;
const only = process.argv.slice(2),
  root = new URL('../', import.meta.url),
  out = new URL('src/assets/cards/', root),
  site = await serve(new URL('dist', root).pathname),
  browser = await launchBrowser();
let bytes = 0,
  count = 0;
try {
  const page = await browser.newPage({viewport: {width: 1280, height: 800}});
  await page.goto(`http://127.0.0.1:${site.address().port}/?quality=high`);
  await checkRenderer(page, false);
  await page.waitForFunction(() => document.getElementById('boot')?.classList.contains('done'), null, {
    timeout: 120000
  });
  // The shape cards are taken in the light of the hall.
  await page.click('#enterVAB');
  await page.waitForTimeout(4000);
  mkdirSync(out, {recursive: true});
  await page.exposeFunction('keepPicture', (name, data) => {
    if (only.length && !only.includes(name)) return;
    const image = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
    if (!data.startsWith('data:image/webp')) throw Error('no WebP: ' + name);
    writeFileSync(new URL(name + '.webp', out), image);
    bytes += image.length;
    count++;
  });
  await page.evaluate(
    async ([w, h, q]) => {
      const {takeParts, takeShapes} = await import('/part-studio.js'),
        small = document.createElement('canvas'),
        pen = small.getContext('2d');
      small.width = w;
      small.height = h;
      const keep = async (name, picture) => {
        pen.clearRect(0, 0, w, h);
        pen.imageSmoothingQuality = 'high';
        pen.drawImage(picture, 0, 0, w, h);
        await window.keepPicture(name, small.toDataURL('image/webp', q));
      };
      await takeParts((type, sheet) => keep('part-' + type, sheet));
      for await (const {id, picture} of takeShapes()) {
        const image = new Image();
        image.src = picture;
        await image.decode();
        await keep('shape-' + id, image);
      }
    },
    [WIDE, HIGH, QUALITY]
  );
  const keys = pictureKeys(),
    missing = only.filter(name => !keys[name]);
  if (missing.length) throw Error('no such picture: ' + missing);
  writeFileSync(new URL('tools/part-pictures.json', root), JSON.stringify(keys, null, 1) + '\n');
  console.log(`${count} pictures, ${(bytes / 1024).toFixed(0)} kB`);
} finally {
  await browser.close();
  site.close();
}
