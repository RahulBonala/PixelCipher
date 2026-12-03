import { messageCapacity } from './steganography.js';

export const MAX_IMAGE_EDGE = 4096;
export const MAX_IMAGE_PIXELS = 12_000_000;
export const MAX_COVER_BYTES = 16_000_000;
export const MAX_PNG_BYTES = 52_000_000;

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const JPEG_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const IMAGE_MIME = { PNG: 'image/png', JPEG: 'image/jpeg', WebP: 'image/webp' };
const invalidImage = 'This image could not be opened. Choose another file.';

function fourCC(bytes, start) {
  return String.fromCharCode(...bytes.subarray(start, start + 4));
}

function imageType(bytes) {
  if (PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return 'PNG';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'JPEG';
  if (fourCC(bytes, 0) === 'RIFF' && fourCC(bytes, 8) === 'WEBP') return 'WebP';
  return '';
}

function checkDimensions(width, height) {
  if (!width || !height || width > MAX_IMAGE_EDGE || height > MAX_IMAGE_EDGE || width * height > MAX_IMAGE_PIXELS) {
    throw new Error('Choose an image up to 4,096 px per side and 12 megapixels.');
  }
}

async function fileBytes(blob) {
  try {
    return await blob.arrayBuffer();
  } catch {
    throw new Error('This file could not be read. Choose it again or try another file.');
  }
}

function jpegDimensions(buffer) {
  const view = new DataView(buffer);
  let offset = 2;
  while (offset < view.byteLength && view.getUint8(offset++) === 0xff) {
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset++;
    if (offset >= view.byteLength) break;
    const marker = view.getUint8(offset++);
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01) continue;
    if (offset + 2 > view.byteLength) break;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > view.byteLength) break;
    if (JPEG_FRAME_MARKERS.has(marker) && length >= 8) {
      return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
    }
    offset += length;
  }
  throw new Error(invalidImage);
}

function webpDimensions(bytes) {
  const view = new DataView(bytes.buffer);
  const payload = fourCC(bytes, 12);
  if (payload === 'VP8X' && bytes.length >= 30) {
    const readDimension = (offset) => 1 + view.getUint16(offset, true) + (bytes[offset + 2] << 16);
    return [readDimension(24), readDimension(27)];
  }
  if (payload === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
    const frames = view.getUint32(21, true);
    return [(frames & 0x3fff) + 1, ((frames >>> 14) & 0x3fff) + 1];
  }
  if (payload === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
    return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
  }
  throw new Error(invalidImage);
}

function pngDimensions(bytes) {
  if (bytes.length < 33 || fourCC(bytes, 12) !== 'IHDR') throw new Error(invalidImage);
  const view = new DataView(bytes.buffer);
  if (view.getUint32(8) !== 13) throw new Error(invalidImage);
  return [view.getUint32(16), view.getUint32(20)];
}

function makeCanvas(width, height, options) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', options);
  if (!context) throw new Error('This browser could not prepare the image. Try again, or use another browser.');
  return { canvas, context };
}

function canvasPng(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('The PNG could not be created. Try again.'));
    }, 'image/png');
  });
}

async function previewPng(source, width, height) {
  const scale = Math.min(1, 1200 / Math.max(width, height));
  if (scale === 1) return canvasPng(source);
  const size = [width, height].map((side) => Math.max(1, Math.round(side * scale)));
  const { canvas, context } = makeCanvas(...size);
  context.drawImage(source, 0, 0, ...size);
  return canvasPng(canvas);
}

export async function readImage(file, mode, makePreview = true) {
  const decoding = mode === 'decode';
  const maxBytes = decoding ? MAX_PNG_BYTES : MAX_COVER_BYTES;
  if (!file.size) throw new Error('The selected file is empty. Choose another file.');
  if (file.size > maxBytes) throw new Error(`Choose an image up to ${maxBytes / 1_000_000} MB.`);

  const header = new Uint8Array(await fileBytes(file.slice(0, 33)));
  const format = imageType(header);
  if (!format || (decoding && format !== 'PNG')) {
    throw new Error(decoding ? 'Choose the original encoded PNG.' : 'Choose a PNG, JPEG, or WebP image.');
  }
  if (format === 'PNG') checkDimensions(...pngDimensions(header));
  if (format === 'JPEG') checkDimensions(...jpegDimensions(await fileBytes(file)));
  if (format === 'WebP') checkDimensions(...webpDimensions(header));

  let bitmap;
  try {
    bitmap = await createImageBitmap(file.slice(0, file.size, IMAGE_MIME[format]));
  } catch {
    throw new Error(invalidImage);
  }

  const { width, height } = bitmap;
  try {
    checkDimensions(width, height);
    const { canvas, context } = makeCanvas(width, height, { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    const preview = makePreview ? await previewPng(canvas, width, height) : null;
    return { width, height, data, capacity: messageCapacity(data), format, preview };
  } finally {
    bitmap.close();
  }
}

export function writePng(data, width, height) {
  const { canvas, context } = makeCanvas(width, height);
  context.putImageData(new ImageData(data, width, height), 0, 0);
  return canvasPng(canvas);
}

export function encodedFilename(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^[.-]+|[.-]+$/g, '');
  return `${Array.from(base).slice(0, 60).join('') || 'image'}-pixelcipher.png`;
}
