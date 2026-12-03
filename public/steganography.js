const utf8 = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const MAGIC = utf8.encode('PXCP');
const VERSION = 1;
const MAGIC_OFFSET = 0;
const VERSION_OFFSET = 4;
const LENGTH_OFFSET = 5;
const SALT_OFFSET = 9;
const IV_OFFSET = 25;
const HEADER_BYTES = 37;
const TAG_BYTES = 16;
const OVERHEAD = HEADER_BYTES + TAG_BYTES;
const ITERATIONS = 600_000;
export const MIN_KEY_LENGTH = 16;
export const MAX_KEY_LENGTH = 512;
export const KEY_LENGTH_ERROR = 'Use a recovery key of 16–512 characters or generate one.';
export const DECODE_KEY_ERROR = 'Enter the original recovery key (up to 512 characters).';

export class SteganographyError extends Error {}

export function messageBytes(message) {
  return utf8.encode(message).length;
}

export function generateKey() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_');
}

export function validRecoveryKey(key) {
  return Array.from(key.trim()).length >= MIN_KEY_LENGTH && key.length <= MAX_KEY_LENGTH;
}

// New keys need 16+ characters. Decoding accepts any key the v1 format can hold,
// so PNGs made before that minimum existed stay recoverable.
export function validDecodeKey(key) {
  return key.length > 0 && key.length <= MAX_KEY_LENGTH;
}

export function messageCapacity(pixels) {
  let opaquePixels = 0;
  for (let alpha = 3; alpha < pixels.length; alpha += 4) {
    if (pixels[alpha] === 255) opaquePixels++;
  }
  return Math.max(0, Math.floor(opaquePixels * 3 / 8) - OVERHEAD);
}

async function deriveKey(recoveryKey, salt, usage) {
  const decoding = usage === 'decrypt';
  if (!(decoding ? validDecodeKey : validRecoveryKey)(recoveryKey)) {
    throw new SteganographyError(decoding ? DECODE_KEY_ERROR : KEY_LENGTH_ERROR);
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new SteganographyError('Open PixelCipher through localhost or HTTPS to use encryption.');
  }
  const keyMaterial = await subtle.importKey('raw', utf8.encode(recoveryKey), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

// Advance through red, green and blue channels of fully opaque pixels in row order.
class PixelBits {
  constructor(pixels) {
    this.pixels = pixels;
    this.channel = 0;
  }

  nextChannel() {
    while (this.channel < this.pixels.length) {
      const index = this.channel;
      const component = index % 4;
      if (component !== 3 && this.pixels[index + 3 - component] === 255) {
        this.channel++;
        return index;
      }
      this.channel += 4 - component;
    }
    throw new SteganographyError('The hidden message is cut short. Open the original PNG.');
  }

  read(length) {
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index++) {
      for (let bit = 0; bit < 8; bit++) {
        bytes[index] = (bytes[index] << 1) | (this.pixels[this.nextChannel()] & 1);
      }
    }
    return bytes;
  }

  write(bytes) {
    for (const byte of bytes) {
      for (let bit = 7; bit >= 0; bit--) {
        const channel = this.nextChannel();
        this.pixels[channel] = (this.pixels[channel] & 0xfe) | ((byte >> bit) & 1);
      }
    }
  }
}

export async function embedMessage(pixels, message, recoveryKey) {
  const plaintext = utf8.encode(message);
  if (plaintext.length === 0) throw new SteganographyError('Enter a message to hide.');
  if (plaintext.length > messageCapacity(pixels)) {
    throw new SteganographyError('The message is too large for this image.');
  }

  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC, MAGIC_OFFSET);
  header[VERSION_OFFSET] = VERSION;
  new DataView(header.buffer).setUint32(LENGTH_OFFSET, plaintext.length + TAG_BYTES);
  const salt = globalThis.crypto.getRandomValues(header.subarray(SALT_OFFSET, IV_OFFSET));
  const iv = globalThis.crypto.getRandomValues(header.subarray(IV_OFFSET));
  const key = await deriveKey(recoveryKey, salt, 'encrypt');
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: header, tagLength: TAG_BYTES * 8 },
    key,
    plaintext,
  );

  const output = new Uint8ClampedArray(pixels);
  const stream = new PixelBits(output);
  stream.write(header);
  stream.write(new Uint8Array(ciphertext));
  return output;
}

// onStage is awaited before each real step ('read', 'derive', 'decrypt') so a UI
// can show progress that follows the actual work.
export async function extractMessage(pixels, recoveryKey, onStage = async () => {}) {
  if (!validDecodeKey(recoveryKey)) throw new SteganographyError(DECODE_KEY_ERROR);
  await onStage('read');
  const capacity = messageCapacity(pixels);
  const missingPayload = 'No PixelCipher message found. Choose the original encoded PNG.';
  if (capacity === 0) throw new SteganographyError(missingPayload);

  const stream = new PixelBits(pixels);
  const header = stream.read(HEADER_BYTES);
  if (!MAGIC.every((byte, index) => header[MAGIC_OFFSET + index] === byte)) {
    throw new SteganographyError(missingPayload);
  }
  if (header[VERSION_OFFSET] !== VERSION) {
    throw new SteganographyError('This PNG uses an unsupported PixelCipher format. Ask the sender to encode it again.');
  }

  const length = new DataView(header.buffer).getUint32(LENGTH_OFFSET);
  if (length <= TAG_BYTES || length > capacity + TAG_BYTES) {
    throw new SteganographyError('The hidden message is incomplete or damaged. Open the original PNG, not a copy from a chat app.');
  }
  const ciphertext = stream.read(length);
  const salt = header.subarray(SALT_OFFSET, IV_OFFSET);
  const iv = header.subarray(IV_OFFSET);
  await onStage('derive');
  const key = await deriveKey(recoveryKey, salt, 'decrypt');

  await onStage('decrypt');
  try {
    const plaintext = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: header, tagLength: TAG_BYTES * 8 },
      key,
      ciphertext,
    );
    return textDecoder.decode(plaintext);
  } catch {
    throw new SteganographyError('The recovery key is incorrect or the image was altered. Check the key, or open the original PNG.');
  }
}
