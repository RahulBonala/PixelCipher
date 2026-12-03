// Visual pixelation of the cover, applied before the payload is embedded so the
// exported PNG keeps both the blocky look and every hidden bit.

const TILES_ACROSS = 96;
const SLICE_PIXELS = 1_000_000;

// Tile edge in image pixels: about 96 tiles along the longer side, never below 2.
export function tileSize(width, height) {
  return Math.max(2, Math.round(Math.max(width, height) / TILES_ACROSS));
}

// Average the colour of each tile, weighted by alpha so transparent pixels do not
// darken their neighbours. Alpha stays exactly as it was, which keeps the set of
// opaque pixels, and so the message capacity, unchanged.
function pixelateRows(source, output, width, height, tile, firstRow, lastRow) {
  for (let row = firstRow; row < lastRow; row++) {
    const top = row * tile;
    const bottom = Math.min(top + tile, height);
    for (let left = 0; left < width; left += tile) {
      const right = Math.min(left + tile, width);
      let red = 0;
      let green = 0;
      let blue = 0;
      let weight = 0;
      for (let y = top; y < bottom; y++) {
        for (let i = (y * width + left) * 4, end = (y * width + right) * 4; i < end; i += 4) {
          const alpha = source[i + 3];
          red += source[i] * alpha;
          green += source[i + 1] * alpha;
          blue += source[i + 2] * alpha;
          weight += alpha;
        }
      }
      if (weight === 0) continue;
      red = Math.round(red / weight);
      green = Math.round(green / weight);
      blue = Math.round(blue / weight);
      for (let y = top; y < bottom; y++) {
        for (let i = (y * width + left) * 4, end = (y * width + right) * 4; i < end; i += 4) {
          output[i] = red;
          output[i + 1] = green;
          output[i + 2] = blue;
        }
      }
    }
  }
}

export function pixelate(source, width, height, tile = tileSize(width, height)) {
  const output = new Uint8ClampedArray(source);
  pixelateRows(source, output, width, height, tile, 0, Math.ceil(height / tile));
  return output;
}

// Same result as pixelate(), processed in slices with a pause between them so a
// 12-megapixel cover does not freeze the page.
export async function pixelateInSlices(source, width, height, tile = tileSize(width, height), pause = async () => {}) {
  const output = new Uint8ClampedArray(source);
  const rows = Math.ceil(height / tile);
  const band = Math.max(1, Math.floor(SLICE_PIXELS / (width * tile)));
  for (let row = 0; row < rows; row += band) {
    pixelateRows(source, output, width, height, tile, row, Math.min(rows, row + band));
    if (row + band < rows) await pause();
  }
  return output;
}
