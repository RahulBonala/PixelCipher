// Display-only animations. They draw on canvas overlays above the real elements,
// use only cover colours and random positions (never message or key data), and
// can be cancelled at any time. Control flow uses timers, so a hidden tab never
// stalls encoding or decoding; requestAnimationFrame only paints.

// Effect colours follow the page theme (light or dark), read when each effect starts.
let ACCENT = '36,70,212';
let BACKDROP = '#e7e5df';
function readTheme() {
  const style = getComputedStyle(document.documentElement);
  ACCENT = style.getPropertyValue('--fx-rgb').trim() || ACCENT;
  BACKDROP = style.getPropertyValue('--stage').trim() || BACKDROP;
}
const active = new Set();

export const prefersReducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function wait(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) return resolve();
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(id);
      resolve();
    }, { once: true });
  });
}

// Resolve after the browser has had a chance to paint, without depending on
// requestAnimationFrame alone (it pauses in background tabs).
export function yieldToPaint() {
  return new Promise((resolve) => {
    const fallback = setTimeout(resolve, 50);
    requestAnimationFrame(() => {
      clearTimeout(fallback);
      setTimeout(resolve, 0);
    });
  });
}

// Animation tile edge in image pixels: about 96 tiles along the longer side, never
// below 2. Display only: the exported PNG keeps every pixel of the cover.
export function tileSize(width, height) {
  return Math.max(2, Math.round(Math.max(width, height) / 96));
}

export function cancelEffects() {
  for (const layer of [...active]) layer.destroy();
}

const ease = (t) => 1 - (1 - t) ** 3;
const clamp = (value) => Math.min(1, Math.max(0, value));

class Layer {
  constructor(host, before = null, className = 'fx-layer') {
    this.host = host;
    this.canvas = document.createElement('canvas');
    this.canvas.className = className;
    this.canvas.setAttribute('aria-hidden', 'true');
    host.insertBefore(this.canvas, before);
    this.context = this.canvas.getContext('2d');
    this.controller = new AbortController();
    this.signal = this.controller.signal;
    this.frame = 0;
    this.resize();
    active.add(this);
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
    this.width = box.width;
    this.height = box.height;
    this.canvas.width = Math.max(1, Math.round(box.width * ratio));
    this.canvas.height = Math.max(1, Math.round(box.height * ratio));
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  run(draw) {
    const tick = (now) => {
      if (this.signal.aborted) return;
      draw(now);
      this.frame = requestAnimationFrame(tick);
    };
    draw(performance.now());
    this.frame = requestAnimationFrame(tick);
  }

  async fadeOut(ms) {
    if (this.signal.aborted) return;
    this.canvas.style.transition = `opacity ${ms}ms ease`;
    this.canvas.style.opacity = '0';
    await wait(ms, this.signal);
    this.destroy();
  }

  destroy() {
    if (this.signal.aborted) return;
    this.controller.abort();
    cancelAnimationFrame(this.frame);
    this.canvas.remove();
    active.delete(this);
  }
}

// Where an image of width × height is drawn inside a box, matching object-fit.
function fitRect(boxWidth, boxHeight, width, height, fit = 'contain', position = [0.5, 0.5]) {
  const scale = (fit === 'cover' ? Math.max : Math.min)(boxWidth / width, boxHeight / height);
  const w = width * scale;
  const h = height * scale;
  return { x: (boxWidth - w) * position[0], y: (boxHeight - h) * position[1], w, h };
}

function imageFit(img) {
  const style = getComputedStyle(img);
  const position = style.objectPosition.split(' ').map((part) => part.endsWith('%') ? parseFloat(part) / 100 : 0.5);
  return { fit: style.objectFit, position: [position[0] ?? 0.5, position[1] ?? 0.5] };
}

// Tile grid for an image, merged so the overlay never draws more than ~120 columns.
function tileGrid(width, height, tile) {
  const merge = Math.max(1, Math.ceil(Math.ceil(width / tile) / 120));
  const edge = tile * merge;
  return { columns: Math.ceil(width / edge), rows: Math.ceil(height / edge), edge };
}

// Average cover colour per tile, read from the on-screen preview.
function sampleColours(source, columns, rows) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = columns;
    canvas.height = rows;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, columns, rows);
    return context.getImageData(0, 0, columns, rows).data;
  } catch {
    return null;
  }
}

const none = { settle: async () => {}, success: async () => {}, cancel() {} };

// Encode: a small cluster of glowing dots merges, scatters into the tile grid and
// rebuilds the cover as a mosaic of its tile colours. settle() waits for the
// minimum play time, then fades the overlay to reveal the real encoded PNG.
export function encodeEffect(host, { source, width, height, tile, before }) {
  if (prefersReducedMotion()) return none;
  readTheme();
  const layer = new Layer(host, before);
  const { columns, rows, edge } = tileGrid(width, height, tile);
  // Same geometry as the preview element, so the mosaic lands exactly where the
  // encoded PNG appears when the overlay fades.
  const { fit, position } = imageFit(source);
  const rect = fitRect(layer.width, layer.height, width, height, fit, position);
  const cellW = rect.w * edge / width;
  const cellH = rect.h * edge / height;
  const colours = sampleColours(source, columns, rows);
  const start = performance.now();
  const BUILD_START = 240;
  const BUILD_SPREAD = 460;
  const CELL_IN = 150;
  const MIN_PLAY = BUILD_START + BUILD_SPREAD + CELL_IN + 60;

  const cells = new Array(columns * rows);
  for (let index = 0; index < cells.length; index++) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const diagonal = (column / columns + row / rows) / 2;
    const offset = index * 4;
    const colour = colours
      ? `rgba(${colours[offset]},${colours[offset + 1]},${colours[offset + 2]},${(colours[offset + 3] / 255).toFixed(3)})`
      : `rgb(${ACCENT})`;
    cells[index] = {
      x: rect.x + column * cellW,
      y: rect.y + row * cellH,
      delay: BUILD_START + BUILD_SPREAD * (0.55 * diagonal + 0.45 * Math.random()),
      colour,
    };
  }
  cells.sort((a, b) => a.delay - b.delay);

  const centre = { x: layer.width / 2, y: layer.height / 2 };
  const cluster = Array.from({ length: 28 }, () => {
    const angle = Math.random() * Math.PI * 2;
    const radius = 10 + Math.random() * 26;
    const target = cells[Math.floor(Math.random() * cells.length)];
    return { angle, radius, tx: target.x + cellW / 2, ty: target.y + cellH / 2, size: 2 + Math.random() * 2.5 };
  });

  // Finished tiles are drawn once into a mosaic buffer.
  const mosaic = document.createElement('canvas');
  mosaic.width = layer.canvas.width;
  mosaic.height = layer.canvas.height;
  const mosaicContext = mosaic.getContext('2d');
  mosaicContext.setTransform(layer.context.getTransform());
  let committed = 0;

  layer.run((now) => {
    const t = now - start;
    const context = layer.context;
    context.clearRect(0, 0, layer.width, layer.height);
    context.globalAlpha = ease(clamp(t / 520));
    context.fillStyle = BACKDROP;
    context.fillRect(rect.x, rect.y, rect.w, rect.h);
    context.globalAlpha = 1;

    while (committed < cells.length && t >= cells[committed].delay + CELL_IN) {
      const cell = cells[committed++];
      mosaicContext.fillStyle = cell.colour;
      mosaicContext.fillRect(cell.x, cell.y, cellW + 0.5, cellH + 0.5);
    }
    context.drawImage(mosaic, 0, 0, layer.width, layer.height);

    // Tiles mid-arrival: a glow dot that opens into the tile colour.
    for (let index = committed; index < cells.length && cells[index].delay <= t; index++) {
      const cell = cells[index];
      const p = ease(clamp((t - cell.delay) / CELL_IN));
      const w = cellW * p;
      const h = cellH * p;
      context.fillStyle = `rgba(${ACCENT},${(0.85 * (1 - p)).toFixed(3)})`;
      context.fillRect(cell.x + (cellW - w) / 2 - 1, cell.y + (cellH - h) / 2 - 1, w + 2, h + 2);
      context.fillStyle = cell.colour;
      context.fillRect(cell.x + (cellW - w) / 2, cell.y + (cellH - h) / 2, w, h);
    }

    // The abstract cluster: drifts together, then each dot flies into the grid.
    const gather = ease(clamp(t / 240));
    const fly = ease(clamp((t - 200) / 360));
    if (fly < 1) {
      for (const dot of cluster) {
        const spin = dot.angle + t / 900;
        const r = dot.radius * (1 - 0.65 * gather);
        const x0 = centre.x + Math.cos(spin) * r;
        const y0 = centre.y + Math.sin(spin) * r;
        const x = x0 + (dot.tx - x0) * fly;
        const y = y0 + (dot.ty - y0) * fly;
        context.fillStyle = `rgba(${ACCENT},${(0.95 * (1 - fly * fly)).toFixed(3)})`;
        context.fillRect(x - dot.size / 2, y - dot.size / 2, dot.size, dot.size);
      }
    }

    // While the cryptography is still running, a few tiles glint.
    if (t > MIN_PLAY) {
      context.fillStyle = `rgba(${ACCENT},0.16)`;
      for (let i = 0; i < Math.max(2, cells.length / 140); i++) {
        const cell = cells[Math.floor(Math.random() * cells.length)];
        context.fillRect(cell.x, cell.y, cellW, cellH);
      }
    }
  });

  return {
    async settle() {
      await wait(start + MIN_PLAY - performance.now(), layer.signal);
      await layer.fadeOut(300);
    },
    cancel: () => layer.destroy(),
  };
}

// Decode: a faint scan of dots while the payload is read and verified. On
// success, the PNG depixelates: coarse blocks refine step by step into the sharp
// image itself, then the overlay fades onto the real PNG underneath.
export function decodeEffect(host, { image, width, height, tile, before }) {
  if (prefersReducedMotion()) return none;
  readTheme();
  const layer = new Layer(host, before);
  const { fit, position } = imageFit(image);
  const rect = fitRect(layer.width, layer.height, width, height, fit, position);
  const tileDisplay = Math.max(2, rect.w * tile / width);
  const start = performance.now();
  let refineStart = 0;
  const buffers = new Map();

  function blocks(level) {
    if (!buffers.has(level)) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(rect.w / level));
      canvas.height = Math.max(1, Math.round(rect.h / level));
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      buffers.set(level, canvas);
    }
    return buffers.get(level);
  }

  layer.run((now) => {
    const context = layer.context;
    context.clearRect(0, 0, layer.width, layer.height);
    if (!refineStart) {
      const t = now - start;
      context.globalAlpha = 0.55 * ease(clamp(t / 300));
      context.fillStyle = BACKDROP;
      context.fillRect(rect.x, rect.y, rect.w, rect.h);
      context.globalAlpha = 1;
      const scan = rect.y + ((t / 1500) % 1) * (rect.h + 80) - 40;
      const gap = 9;
      for (let y = rect.y + gap / 2; y < rect.y + rect.h; y += gap) {
        const glow = Math.exp(-(((y - scan) / 30) ** 2));
        const alpha = 0.08 + 0.6 * glow;
        context.fillStyle = `rgba(${ACCENT},${alpha.toFixed(3)})`;
        const size = 1.2 + glow * 0.9;
        for (let x = rect.x + gap / 2; x < rect.x + rect.w; x += gap) {
          context.fillRect(x - size / 2, y - size / 2, size, size);
        }
      }
      return;
    }
    const t = Math.max(0, now - refineStart);   // frame time can precede refineStart
    const steps = [[0, 6], [140, 3], [260, 1.5], [370, 0]];
    const level = steps.findLast(([from]) => t >= from)[1];
    context.imageSmoothingEnabled = level === 0;
    // The last step is the image itself at full resolution, not a softened copy.
    context.drawImage(level === 0 ? image : blocks(tileDisplay * level), rect.x, rect.y, rect.w, rect.h);
    const flash = 1 - clamp(t / 420);
    if (flash > 0) {
      context.fillStyle = `rgba(${ACCENT},${(0.12 * flash).toFixed(3)})`;
      context.fillRect(rect.x, rect.y, rect.w, rect.h);
    }
  });

  return {
    async success() {
      if (layer.signal.aborted) return;
      refineStart = performance.now();
      await wait(620, layer.signal);
      await layer.fadeOut(300);
    },
    cancel: () => layer.destroy(),
  };
}

// First load: the sample photo resolves from coarse blocks to the real image, then the
// overlay fades. Canvas only; nothing on the page itself is animated.
export function revealImage(host, { image, width, height }) {
  if (prefersReducedMotion()) return Promise.resolve();
  readTheme();
  const layer = new Layer(host);
  const { fit, position } = imageFit(image);
  const rect = fitRect(layer.width, layer.height, width, height, fit, position);
  const buffers = new Map();
  const blocks = (size) => {
    if (!buffers.has(size)) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(rect.w / size));
      canvas.height = Math.max(1, Math.round(rect.h / size));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      buffers.set(size, canvas);
    }
    return buffers.get(size);
  };
  const steps = [[0, 32], [100, 16], [200, 8], [300, 4]];
  const start = performance.now();
  layer.run((now) => {
    // A frame's timestamp can precede the start time captured just before it.
    const t = Math.max(0, now - start);
    const context = layer.context;
    context.clearRect(0, 0, layer.width, layer.height);
    context.imageSmoothingEnabled = false;
    context.drawImage(blocks(steps.findLast(([from]) => t >= from)[1]), rect.x, rect.y, rect.w, rect.h);
  });
  return wait(400, layer.signal).then(() => layer.fadeOut(150));
}

// Recovered text: abstract tiles cover the field and dissolve left to right.
// The text is already in the field underneath, so it stays selectable.
export function revealText(field) {
  if (prefersReducedMotion()) return Promise.resolve();
  readTheme();
  const host = field.parentElement;
  const layer = new Layer(host, null, 'fx-layer fx-text');
  const cell = 6;
  const columns = Math.ceil(layer.width / cell);
  const rows = Math.ceil(layer.height / cell);
  const fill = getComputedStyle(field).backgroundColor;
  const DURATION = 620;
  const FADE = 140;
  const tiles = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      tiles.push({ x: column * cell, y: row * cell, at: (DURATION - FADE) * (0.6 * column / columns + 0.4 * Math.random()), spark: Math.random() });
    }
  }
  const start = performance.now();
  layer.run((now) => {
    const t = now - start;
    const context = layer.context;
    context.clearRect(0, 0, layer.width, layer.height);
    for (const tile of tiles) {
      const p = clamp((t - tile.at) / FADE);
      if (p >= 1) continue;
      context.globalAlpha = 1 - p;
      context.fillStyle = fill;
      context.fillRect(tile.x, tile.y, cell, cell);
      const glow = 0.25 + 0.5 * Math.abs(Math.sin(tile.spark * 9 + t / 90));
      context.fillStyle = `rgba(${ACCENT},${(glow * (1 - p) * (p > 0 ? 1.4 : 1)).toFixed(3)})`;
      context.fillRect(tile.x + 2, tile.y + 2, 2, 2);
    }
    context.globalAlpha = 1;
  });
  return wait(DURATION + 40, layer.signal).then(() => layer.destroy());
}
