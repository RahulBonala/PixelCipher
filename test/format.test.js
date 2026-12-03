import assert from 'node:assert/strict';
import test from 'node:test';
import { embedMessage, extractMessage, messageCapacity, validDecodeKey } from '../public/steganography.js';
import { pixelate, pixelateInSlices, tileSize } from '../public/pixelate.js';

const utf8 = new TextEncoder();

// Writes a v1 payload exactly as README.md documents it, independent of the app's
// encoder: PXCP, version 1, length, salt, IV, AES-GCM with the header as AAD,
// PBKDF2-HMAC-SHA-256 at 600,000 iterations, RGB LSBs of opaque pixels, MSB first.
async function documentedV1(pixels, message, key) {
  const plaintext = utf8.encode(message);
  const header = new Uint8Array(37);
  header.set(utf8.encode('PXCP'));
  header[4] = 1;
  new DataView(header.buffer).setUint32(5, plaintext.length + 16);
  crypto.getRandomValues(header.subarray(9, 37));
  const material = await crypto.subtle.importKey('raw', utf8.encode(key), 'PBKDF2', false, ['deriveKey']);
  const aes = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: header.slice(9, 25), iterations: 600_000 },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt'],
  );
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: header.slice(25, 37), additionalData: header, tagLength: 128 }, aes, plaintext,
  ));
  const out = new Uint8ClampedArray(pixels);
  const channels = [];
  for (let i = 0; i < out.length; i++) if (i % 4 !== 3 && out[i - (i % 4) + 3] === 255) channels.push(i);
  let bit = 0;
  for (const byte of [...header, ...sealed]) {
    for (let shift = 7; shift >= 0; shift--) {
      const channel = channels[bit++];
      out[channel] = (out[channel] & 254) | ((byte >> shift) & 1);
    }
  }
  return out;
}

const opaque = (count, seed = 71) => Uint8ClampedArray.from({ length: count * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * seed) % 256);

test('payloads written from the documented v1 layout decode, including short legacy keys', async () => {
  const cover = opaque(600);
  cover[3] = 0;
  const legacy = await documentedV1(cover, 'hello', 'short-k3y');
  assert.equal(await extractMessage(legacy, 'short-k3y'), 'hello');
  const current = await documentedV1(cover, 'Ünïcødé 🌊', 'a long enough private phrase');
  assert.equal(await extractMessage(current, 'a long enough private phrase'), 'Ünïcødé 🌊');
  await assert.rejects(extractMessage(legacy, ''), /original recovery key/);
  await assert.rejects(extractMessage(legacy, 'x'.repeat(513)), /original recovery key/);
  await assert.rejects(extractMessage(legacy, 'short-k3x'), /incorrect or the image was altered/);
  assert.equal(validDecodeKey('k'), true);
  await assert.rejects(embedMessage(cover, 'hello', 'short-k3y'), /16–512/);
});

test('decode stages run in order and stop where the work stops', async () => {
  const cover = opaque(600);
  const key = 'stage order recovery phrase';
  const encoded = await embedMessage(cover, 'hello', key);
  const seen = [];
  assert.equal(await extractMessage(encoded, key, async (stage) => { seen.push(stage); }), 'hello');
  assert.deepEqual(seen, ['read', 'derive', 'decrypt']);
  seen.length = 0;
  await assert.rejects(extractMessage(encoded, 'a wrong but long recovery phrase', async (s) => { seen.push(s); }), /incorrect/);
  assert.deepEqual(seen, ['read', 'derive', 'decrypt']);
  seen.length = 0;
  await assert.rejects(extractMessage(cover, key, async (s) => { seen.push(s); }), /No PixelCipher message/);
  assert.deepEqual(seen, ['read']);
});

test('pixelation flattens tiles, keeps alpha and capacity, and survives embedding', async () => {
  assert.equal(tileSize(1536, 1024), 16);
  assert.equal(tileSize(40, 40), 2);
  assert.equal(tileSize(4096, 2928), 43);
  const width = 37;
  const height = 21;
  const cover = opaque(width * height, 113);
  for (let i = 3; i < cover.length; i += 28) cover[i] = 0;
  for (let i = 7; i < cover.length; i += 44) cover[i] = 128;
  const tile = 4;
  const flat = pixelate(cover, width, height, tile);
  assert.deepEqual(await pixelateInSlices(cover, width, height, tile, async () => {}), flat);
  for (let i = 3; i < cover.length; i += 4) assert.equal(flat[i], cover[i], 'alpha preserved');
  assert.equal(messageCapacity(flat), messageCapacity(cover));

  const tileOf = (index) => {
    const pixel = index / 4;
    return `${Math.floor((pixel % width) / tile)},${Math.floor(Math.floor(pixel / width) / tile)}`;
  };
  const key = 'pixelation recovery phrase!';
  const encoded = await embedMessage(flat, 'hello', key);
  const colours = new Map();
  for (let i = 0; i < encoded.length; i += 4) {
    if (cover[i + 3] === 0) continue;
    const reference = colours.get(tileOf(i)) ?? colours.set(tileOf(i), [...flat.subarray(i, i + 3)]).get(tileOf(i));
    for (let c = 0; c < 3; c++) {
      assert.equal(flat[i + c], reference[c], 'every visible pixel in a tile shares one colour');
      assert.ok(Math.abs(encoded[i + c] - reference[c]) <= 1, 'embedding changes at most the LSB');
    }
  }
  assert.equal(await extractMessage(encoded, key), 'hello');

  const clear = new Uint8ClampedArray(16 * 4).fill(9);
  for (let i = 3; i < clear.length; i += 4) clear[i] = 0;
  assert.deepEqual(pixelate(clear, 4, 4, 2), clear, 'fully transparent tiles are untouched');
});
