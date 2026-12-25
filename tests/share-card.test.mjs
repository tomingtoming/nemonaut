import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('a shared link has a title, a text and a picture that is there, in the size it says', () => {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8'),
    tag = name => html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]+)">`))?.[1];
  for (const name of ['description', 'og:title', 'og:description', 'og:url', 'og:image:alt'])
    assert.ok(tag(name), name);
  assert.equal(tag('twitter:card'), 'summary_large_image');
  const home = tag('og:url'),
    image = tag('og:image');
  assert.ok(image.startsWith(home), 'an absolute address on the same site');
  const file = readFileSync(new URL('../dist/' + image.slice(home.length), import.meta.url));
  // The frame header of a JPEG holds height and width.
  let at = 2;
  while (!(file[at + 1] >= 0xc0 && file[at + 1] <= 0xc3)) at += 2 + file.readUInt16BE(at + 2);
  assert.equal(String(file.readUInt16BE(at + 7)), tag('og:image:width'));
  assert.equal(String(file.readUInt16BE(at + 5)), tag('og:image:height'));
  assert.ok(file.length < 1e6);
});
