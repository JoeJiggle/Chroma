import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { rgbToLab, labToRgb, rgbToHex, rgbToHsl, extractColors, makePercentages, contrastText } from './palette.js';
import { asePalette, svgPalette, exportFile } from './exports.js';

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
  const index = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  assert.ok(index.includes("connect-src 'none'"));
});
