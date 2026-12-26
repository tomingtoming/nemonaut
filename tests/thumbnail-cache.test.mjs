import test from 'node:test';
import assert from 'node:assert/strict';
import {dropThumbnailStore} from '../dist/thumbnail-cache.js';

test('the store of pictures that browsers once took themselves is given back, where there is one', () => {
  dropThumbnailStore();
  const dropped = [];
  globalThis.indexedDB = {deleteDatabase: name => dropped.push(name)};
  dropThumbnailStore();
  assert.deepEqual(dropped, ['nemonaut-thumbnails']);
  globalThis.indexedDB = {
    deleteDatabase() {
      throw Error('denied');
    }
  };
  dropThumbnailStore();
  delete globalThis.indexedDB;
});
