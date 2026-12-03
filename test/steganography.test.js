import assert from 'node:assert/strict';
import test from 'node:test';
import {
  embedMessage, extractMessage, generateKey, messageBytes, messageCapacity, validRecoveryKey,
} from '../public/steganography.js';
import { encodedFilename, readImage } from '../public/images.js';

const key = 'a clear but private recovery phrase';
const makePixels = (count) => Uint8ClampedArray.from(
  { length: count * 4 },
  (_, index) => index % 4 === 3 ? 255 : (index * 71) % 256,
);

function flip(pixels, bit) {
  const copy = new Uint8ClampedArray(pixels);
  copy[Math.floor(bit / 3) * 4 + (bit % 3)] ^= 1;
  return copy;
}

test('round trip preserves Unicode, a leading BOM, whitespace, and the cover pixels', async () => {
  const cover = makePixels(900);
  cover[3] = 0;
  cover[7] = 127;
  const original = cover.slice();
  const cleartext = '\uFEFF  नमस्ते, 世界 🌊\nA second line.\t ';
  const encoded = await embedMessage(cover, cleartext, key);
  assert.equal(await extractMessage(encoded, key), cleartext);
  assert.deepEqual(cover, original);
  assert.deepEqual(encoded.slice(0, 8), original.slice(0, 8));
  for (let channel = 0; channel < encoded.length; channel++) {
    if (channel % 4 === 3) assert.equal(original[channel], encoded[channel]);
    else assert.equal(original[channel] & 254, encoded[channel] & 254);
  }
  assert.equal(messageBytes('🌊'), 4);
});

test('maximum capacity includes the header and authentication tag', async () => {
  const cover = makePixels(160);
  assert.equal(messageCapacity(cover), 7);
  assert.equal(await extractMessage(await embedMessage(cover, '✨text', key), key), '✨text');
  await assert.rejects(embedMessage(cover, '12345678', key), /too large/);
  await assert.rejects(embedMessage(cover, '', key), /Enter a message/);
  cover.fill(0);
  assert.equal(messageCapacity(cover), 0);
  await assert.rejects(embedMessage(cover, 's', key), /too large/);
});

test('wrong keys, untouched covers, changed headers, and corrupt payloads fail closed', async () => {
  const cover = makePixels(500);
  const encoded = await embedMessage(cover, 'hello world', key);
  await assert.rejects(extractMessage(cover, key), /No PixelCipher message/);
  await assert.rejects(extractMessage(encoded, 'a different private recovery phrase'), /incorrect or the image was altered/);
  await assert.rejects(extractMessage(flip(encoded, 4 * 8 + 7), key), /unsupported/);
  await assert.rejects(extractMessage(flip(encoded, 5 * 8), key), /damaged/);
  await assert.rejects(extractMessage(flip(encoded, 9 * 8), key), /incorrect or the image was altered/);
  await assert.rejects(extractMessage(flip(encoded, 37 * 8), key), /incorrect or the image was altered/);
});

test('keys are strong by default and encryption is randomized', async () => {
  const generated = generateKey();
  assert.match(generated, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(generated, generateKey());
  assert.equal(validRecoveryKey(' '.repeat(40)), false);
  assert.equal(validRecoveryKey('🍀'.repeat(8)), false);
  assert.equal(validRecoveryKey('🍀'.repeat(16)), true);
  assert.equal(validRecoveryKey('x'.repeat(513)), false);
  const cover = makePixels(500);
  await assert.rejects(embedMessage(cover, 'same', '123'), /16–512/);
  assert.notDeepEqual(await embedMessage(cover, 'same', generated), await embedMessage(cover, 'same', generated));
});

test('preflight rejects unsupported, empty, oversized, and malformed inputs before decoding', async () => {
  await assert.rejects(readImage(new Blob(), 'encode'), /empty/);
  const invalid = new File(['<em>Not an image</em>'], 'mislabeled.png', { type: 'image/png' });
  await assert.rejects(readImage(invalid, 'encode'), /PNG, JPEG, or WebP/);
  await assert.rejects(readImage(invalid, 'decode'), /original encoded PNG/);
  const oversized = new Blob([new Uint8Array(16_000_001)]);
  await assert.rejects(readImage(oversized, 'encode'), /16 MB/);
  const corrupt = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  await assert.rejects(readImage(new Blob([corrupt]), 'decode'), /could not be opened/);

  const png = new Uint8Array(33);
  png.set(corrupt);
  png.set([0, 0, 0, 13, 73, 72, 68, 82], 8);
  const dimensions = new DataView(png.buffer);
  dimensions.setUint32(16, 4096);
  dimensions.setUint32(20, 4096);
  await assert.rejects(readImage(new Blob([png]), 'encode'), /12 megapixels/);
  const jpeg = Uint8Array.of(255, 216, 255, 192, 0, 8, 8, 0, 1, 16, 1, 1);
  await assert.rejects(readImage(new Blob([jpeg]), 'encode'), /4,096 px/);
});

test('downloads have portable names with a PNG extension', () => {
  assert.equal(encodedFilename('sunset.jpeg'), 'sunset-pixelcipher.png');
  assert.equal(encodedFilename('../../!cover.svg'), 'cover-pixelcipher.png');
  assert.equal(encodedFilename('☀.png'), 'image-pixelcipher.png');
  assert.ok(messageBytes(encodedFilename('界'.repeat(100) + '.jpg')) < 255);
});
