import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { rgbToLab, labToRgb, rgbToHex, rgbToHsl, extractColors, makePercentages, contrastText } from './palette.js';
import { asePalette, svgPalette, exportFile } from './exports.js';
import { newRule, normalizeHex, recolorPixels } from './recolor.js';
import { encodePng } from './recolor-png.js';
import { inflateSync } from 'node:zlib';
import { english, translate } from './i18n.js';

const color = (rgb, fraction = null) => ({ rgb, fraction });
const palette = { name: 'Wald & Meer <3', colors: [color([16, 100, 33], 0.6), color([255, 0, 0], 0.4)] };
const pixels = (...runs) => new Uint8ClampedArray(runs.flatMap(([rgba, count]) => Array.from({ length: count }, () => rgba).flat()));

test('sRGB/OKLab round trips preserve common colors', () => {
  for (const rgb of [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255], [170, 121, 103], [12, 88, 176]]) {
    assert.deepEqual(labToRgb(rgbToLab(rgb)), rgb);
  }
  assert.equal(rgbToHex([0, 16, 255]), '#0010FF');
  assert.deepEqual(rgbToHsl([255, 0, 0]), [0, 100, 50]);
  assert.deepEqual(rgbToHsl([255, 255, 255]), [0, 0, 100]);
  assert.equal(contrastText([0, 0, 0]), '#FFFFFF');
});

test('dominant colors and exact relative weights, ignoring fully transparent pixels', () => {
  const data = pixels([[255, 0, 0, 255], 60], [[0, 0, 255, 255], 30], [[0, 255, 0, 255], 10], [[255, 255, 255, 0], 100]);
  const colors = extractColors(data, 5);
  assert.deepEqual(colors.map(item => rgbToHex(item.rgb)), ['#FF0000', '#0000FF', '#00FF00']);
  assert.deepEqual(makePercentages(colors), [60, 30, 10]);
  assert.deepEqual(extractColors(data, 5), colors);
  assert.deepEqual(extractColors(pixels([[123, 123, 123, 0], 8]), 5), []);
  assert.equal(extractColors(pixels([[45, 70, 90, 255], 8]), 12).length, 1);
});

test('percentage rounding and hand-picked colors', () => {
  const items = [color([0, 0, 0], 1/3), color([100, 100, 100], 1/3), color([255, 255, 255], 1/3), color([1, 2, 3])];
  assert.deepEqual(makePercentages(items), [34, 33, 33, null]);
});

test('Adobe ASE contains proper header, big-endian sizes and RGB values', async () => {
  const buffer = await asePalette(palette).arrayBuffer();
  const view = new DataView(buffer);
  assert.equal(view.getUint32(0), 0x41534546);
  assert.equal(view.getUint16(4), 1);
  assert.equal(view.getUint16(6), 0);
  assert.equal(view.getUint32(8), 2);
  let offset = 12;
  for (const item of palette.colors) {
    assert.equal(view.getUint16(offset), 1);
    const size = view.getUint32(offset + 2);
    const start = offset + 6;
    const nameLength = view.getUint16(start);
    const name = Array.from({ length: nameLength - 1 }, (_, index) => String.fromCharCode(view.getUint16(start + 2 + index * 2))).join('');
    assert.equal(name, rgbToHex(item.rgb));
    const model = start + 2 + nameLength * 2;
    assert.equal(String.fromCharCode(...new Uint8Array(buffer, model, 4)), 'RGB ');
    item.rgb.forEach((value, i) => assert.ok(Math.abs(view.getFloat32(model + 4 + 4 * i) - value / 255) < 1e-6));
    assert.equal(view.getUint16(model + 16), 2);
    offset += size + 6;
  }
  assert.equal(offset, buffer.byteLength);
});

test('SVG and textual exports have valid formats and escaped title', async () => {
  const svg = svgPalette(palette);
  assert.ok(svg.includes('Wald &amp; Meer &lt;3'));
  assert.ok(svg.includes('#106421'));
  const css = await exportFile(palette, 'css');
  assert.ok((await css.text()).includes('--color-1: #106421;'));
  const json = JSON.parse(await (await exportFile(palette, 'json')).text());
  assert.deepEqual(json.colors[0].rgb, [16, 100, 33]);
  assert.equal(json.colors[0].percentage, 60);
  const txt = await exportFile(palette, 'txt');
  assert.ok((await txt.text()).includes('rgb(16, 100, 33)'));
  assert.equal((await exportFile(palette, 'ase')).name.endsWith('.ase'), true);
});

test('service worker cache includes the full app shell and only explicit local assets', async () => {
  const worker = await readFile(new URL('./sw.js', import.meta.url), 'utf8');
  const paths = [...worker.matchAll(/'\.\/([^']*)'/g)].map(match => match[1]).filter(Boolean);
  for (const path of paths) await readFile(new URL(path, import.meta.url));
  assert.ok(paths.includes('app.js') && paths.includes('palette.js') && paths.includes('manifest.webmanifest'));
  for (const file of ['i18n.js', 'recolor-editor.js', 'recolor.js', 'recolor-processing.js', 'recolor-worker.js', 'recolor-png.js']) assert.ok(paths.includes(file));
  const index = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  assert.ok(index.includes("connect-src 'none'"));
});

// The recoloring engine treats each rule as a mapping from the original image.

test('recoloring is simultaneous and preserves unmatched colors and alpha', () => {
  const rgba = new Uint8ClampedArray([255,0,0,255, 0,0,255,128, 0,255,0,255, 255,0,0,0]);
  const rules = [newRule('#FF0000', '#0000FF'), newRule('#0000FF', '#FF0000')];
  const result = recolorPixels(rgba, { rules, preserve: true });
  assert.deepEqual([...result], [0,0,255,255, 255,0,0,128, 0,255,0,255, 255,0,0,0]);
  assert.equal(normalizeHex('  abc '), '#AABBCC');
  assert.equal(normalizeHex('not-a-color'), null);
});

test('recoloring retains different shades and limits edits to mask and tolerance', () => {
  const source = [255,0,0,255, 170,0,0,255, 96,0,0,255, 0,255,0,255];
  const rule = newRule('#FF0000', '#0000FF');
  const shaded = recolorPixels(new Uint8ClampedArray(source), { rules: [rule], preserve: true });
  assert.deepEqual([...shaded], [0,0,255,255, 0,0,170,255, 0,0,96,255, 0,255,0,255]);
  const flat = recolorPixels(new Uint8ClampedArray(source), { rules: [rule], preserve: false });
  assert.deepEqual([...flat.slice(0, 8)], [0,0,255,255, 0,0,255,255]);
  const masked = recolorPixels(new Uint8ClampedArray(source), { rules: [rule], preserve: true }, [new Uint8Array([255,0,128,255])]);
  assert.deepEqual([...masked.slice(0, 8)], [0,0,255,255, 170,0,0,255]);
  assert.ok(masked[8] > 0 && masked[10] > 0);
  assert.deepEqual([...masked.slice(12)], [0,255,0,255]);
  const near = new Uint8ClampedArray([244,97,64,255]);
  const strict = recolorPixels(near.slice(), { rules: [{ ...rule, tolerance: 0 }], preserve: true });
  const relaxed = recolorPixels(near.slice(), { rules: [{ ...rule, tolerance: 100 }], preserve: true });
  assert.deepEqual(strict, near);
  assert.notDeepEqual(relaxed, near);
});

async function verifyPng(blob, source, width, height) {
  const bytes = Buffer.from(await blob.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 8)], [137,80,78,71,13,10,26,10]);
  assert.equal(bytes.readUInt32BE(16), width);
  assert.equal(bytes.readUInt32BE(20), height);
  const compressed = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') compressed.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const filtered = inflateSync(Buffer.concat(compressed));
  assert.equal(filtered.length, (width * 4 + 1) * height);
  const decoded = new Uint8Array(source.length);
  for (let row = 0; row < height; row++) {
    const stride = width * 4;
    assert.equal(filtered[row * (stride + 1)], 1);
    for (let i = 0; i < stride; i++) decoded[row * stride + i] = filtered[row * (stride + 1) + i + 1] + (i >= 4 ? decoded[row * stride + i - 4] : 0);
  }
  assert.deepEqual(decoded, source);
}

test('streamed PNG encodes all strips and keeps original dimensions and transparency', async () => {
  const width = 300, height = 55;
  const source = Uint8Array.from({ length: width * height * 4 }, (_, i) => i * 19 % 256);
  const readRows = (top, rows) => source.slice(top * width * 4, (top + rows) * width * 4);
  const progress = [];
  const blob = await encodePng(width, height, readRows, { rowsPerStrip: 11, onProgress: value => progress.push(value) });
  assert.equal(progress.at(-1), 1);
  await verifyPng(blob, source, width, height);
  const compressor = globalThis.CompressionStream;
  try {
    globalThis.CompressionStream = undefined;
    const fallback = await encodePng(width, height, readRows, { rowsPerStrip: height });
    await verifyPng(fallback, source, width, height);
  } finally { globalThis.CompressionStream = compressor; }
});


test('streamed PNG export can be cancelled between image strips', async () => {
  const abort = new AbortController();
  let calls = 0;
  await assert.rejects(encodePng(5, 10, (top, rows) => {
    calls++;
    return new Uint8Array(5 * rows * 4);
  }, { rowsPerStrip: 2, signal: abort.signal, onProgress: () => abort.abort() }), { name: 'AbortError' });
  assert.equal(calls, 1);
});


test('English translation covers the static app shell and parameterized messages', async () => {
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const neutral = new Set(['Chroma', 'chroma', 'DE', 'LIVE', 'HEX', 'RGB', 'HSL']);
  const texts = [...html.matchAll(/>([^<>]+)</g)].map(match => match[1].trim()).filter(text => /[a-zäöü]/i.test(text));
  const labels = [...html.matchAll(/(?:aria-label|title)="([^"]+)"/g)].map(match => match[1]);
  for (const key of [...texts, ...labels]) {
    assert.ok(Object.hasOwn(english, key) || neutral.has(key), `Missing English translation for ${key}`);
  }
  assert.equal(translate('{count} Farben', { count: 5 }, 'en'), '5 colors');
  assert.equal(translate('{count} Farben', { count: 5 }, 'de'), '5 Farben');
  assert.equal(translate('Weitere Aktionen für {name}', { name: 'Meine Palette' }, 'en'), 'More actions for Meine Palette');
  assert.match(html, /maximum-scale=1, user-scalable=no/);
});

test('accent ranking finds small vivid colors, ignores isolated noise and preserves image shares', async () => {
  const data = pixels([[184, 184, 184, 255], 6000], [[112, 112, 112, 255], 3000],
    [[46, 46, 46, 255], 949], [[245, 20, 20, 255], 20], [[10, 70, 235, 255], 30],
    [[0, 255, 0, 255], 1], [[255, 0, 255, 0], 350]);
  const dominant = extractColors(data, 3);
  const accents = extractColors(data, 3, 'accent');
  assert.equal(centersHex(dominant)[0], '#B8B8B8');
  assert.deepEqual(centersHex(accents).slice(0, 2).sort(), ['#0A46EB', '#F51414']);
  assert.ok(!centersHex(accents).includes('#00FF00'));
  assert.deepEqual(extractColors(data, 3, 'dominant'), dominant);
  assert.deepEqual(extractColors(data, 5, 'accent').slice(0, 3), accents);
  const json = JSON.parse(await (await exportFile({ name: 'Test', colors: accents }, 'json')).text());
  assert.equal(json.colors.find(item => item.hex === '#F51414').percentage, 0.2);
  function centersHex(items) { return items.map(item => rgbToHex(item.rgb)); }
});

test('accents handle transparent, flat and grayscale images', () => {
  assert.deepEqual(extractColors(pixels([[123, 123, 123, 0], 8]), 5, 'accent'), []);
  assert.deepEqual(extractColors(pixels([[45, 70, 90, 255], 8]), 12, 'accent'), [color([45, 70, 90], 1)]);
  const mono = pixels([[230, 230, 230, 255], 990], [[15, 15, 15, 255], 10]);
  assert.deepEqual(extractColors(mono, 3, 'accent')[0].rgb, [15, 15, 15]);
});
