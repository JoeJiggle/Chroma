import { recolorPixels } from './recolor.js';
import { encodePng } from './recolor-png.js';

export class PixelProcessor {
  constructor() {
    this.pending = new Map();
    this.nextId = 0;
    try {
      this.worker = new Worker(new URL('./recolor-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => {
        const task = this.pending.get(data.id);
        if (!task) return;
        this.pending.delete(data.id);
        if (data.error) task.reject(new Error(data.error));
        else task.resolve(data.pixels);
      };
      this.worker.onerror = () => this.dispose(new Error('Bildverarbeitung im Hintergrund fehlgeschlagen.'));
    } catch {
      this.worker = null;
    }
  }

  process(pixels, settings, masks) {
    const colorSettings = { preserve: settings.preserve, rules: settings.rules.map(({ source, target, tolerance }) => ({ source, target, tolerance })) };
    if (!this.worker) return Promise.resolve(recolorPixels(pixels, colorSettings, masks));
    const id = ++this.nextId;
    const transfers = [pixels.buffer, ...masks.filter(Boolean).map(mask => mask.buffer)];
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.worker.postMessage({ id, pixels, settings: colorSettings, masks }, transfers); }
      catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  dispose(error = new DOMException('Abgebrochen', 'AbortError')) {
    this.worker?.terminate();
    this.worker = null;
    for (const task of this.pending.values()) task.reject(error);
    this.pending.clear();
  }
}

// Brush strokes use normalized image coordinates and a width relative to the
// shorter image edge. This draws exactly the same selection at preview/export scale.
export function drawMask(ctx, strokes, imageWidth, imageHeight, offsetX = 0, offsetY = 0) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.save();
  ctx.translate(-offsetX, -offsetY);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  for (const stroke of strokes) {
    if (!stroke.points.length) continue;
    const size = stroke.size * Math.min(imageWidth, imageHeight);
    ctx.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over';
    const first = stroke.points[0];
    ctx.beginPath();
    if (stroke.points.length === 1) {
      ctx.arc(first.x * imageWidth, first.y * imageHeight, size / 2, 0, 2 * Math.PI);
      ctx.fill();
    } else {
      ctx.lineWidth = size;
      ctx.moveTo(first.x * imageWidth, first.y * imageHeight);
      for (let i = 1; i < stroke.points.length; i++) {
        const point = stroke.points[i];
        ctx.lineTo(point.x * imageWidth, point.y * imageHeight);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function rasterMasks(rules, width, height, imageWidth = width, imageHeight = height, offsetX = 0, offsetY = 0) {
  if (rules.every(rule => rule.mask === null)) return rules.map(() => null);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const masks = rules.map(rule => {
    if (rule.mask === null) return null;
    drawMask(ctx, rule.mask, imageWidth, imageHeight, offsetX, offsetY);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const alpha = new Uint8Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
    return alpha;
  });
  canvas.width = canvas.height = 1;
  return masks;
}

export async function exportRecoloredImage(source, settings, name, onProgress, signal) {
  const width = source.naturalWidth;
  const height = source.naturalHeight;
  if (!width || !height) throw new Error('Das Originalbild ist nicht verfügbar.');
  const processor = new PixelProcessor();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  const rowsPerStrip = Math.max(1, Math.min(256, Math.floor(400000 / width)));
  const stop = () => processor.dispose();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    // A PNG is assembled in horizontal strips. Even a 48-megapixel photo never
    // needs a full-resolution output canvas or an equally large uncompressed array.
    const blob = await encodePng(width, height, async (top, rows) => {
      const strip = new Uint8ClampedArray(width * rows * 4);
      for (let left = 0; left < width; left += 2048) {
        signal?.throwIfAborted();
        const tileWidth = Math.min(2048, width - left);
        canvas.width = tileWidth;
        canvas.height = rows;
        ctx.drawImage(source, left, top, tileWidth, rows, 0, 0, tileWidth, rows);
        const runTile = () => {
          const pixels = ctx.getImageData(0, 0, tileWidth, rows).data;
          const masks = rasterMasks(settings.rules, tileWidth, rows, width, height, left, top);
          return processor.process(pixels, settings, masks);
        };
        let result;
        try { result = await runTile(); }
        catch (error) {
          signal?.throwIfAborted();
          if (processor.worker) throw error;
          result = await runTile();
        }
        signal?.throwIfAborted();
        for (let row = 0; row < rows; row++) {
          strip.set(result.subarray(row * tileWidth * 4, (row + 1) * tileWidth * 4), (row * width + left) * 4);
        }
      }
      return strip;
    }, { rowsPerStrip, onProgress, signal });
    const filename = name.trim().replace(/[^\p{L}\p{N}\- _]/gu, '').replace(/\s+/g, '-').slice(0, 60) || 'chroma-variante';
    return new File([blob], `${filename}.png`, { type: 'image/png' });
  } finally {
    signal?.removeEventListener('abort', stop);
    processor.dispose();
    canvas.width = canvas.height = 1;
  }
}
