const toLinear = (value) => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
};

const fromLinear = (value) => Math.round(255 * Math.max(0, Math.min(1,
  value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055)));

export function rgbToLab([red, green, blue]) {
  const r = toLinear(red), g = toLinear(green), b = toLinear(blue);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

export function labToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ];
}

export function rgbToHex(rgb) {
  return '#' + rgb.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function rgbToHsl(rgb) {
  const [r, g, b] = rgb.map(value => value / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const delta = max - min, lightness = (max + min) / 2;
  if (!delta) return [0, 0, Math.round(lightness * 100)];
  let hue;
  if (max === r) hue = (g - b) / delta;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  return [Math.round((hue * 60 + 360) % 360) % 360, Math.round(saturation * 100), Math.round(lightness * 100)];
}

export function colorCode(rgb, format = 'hex') {
  if (format === 'rgb') return `rgb(${rgb.join(', ')})`;
  if (format === 'hsl') {
    const [h, s, l] = rgbToHsl(rgb);
    return `hsl(${h}, ${s}%, ${l}%)`;
  }
  return rgbToHex(rgb);
}

export function contrastText(rgb) {
  const [r, g, b] = rgb.map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#171B18' : '#FFFFFF';
}

function distance(a, b) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

// A small RGB histogram cuts the number of distance calculations without giving
// every bin the same influence. Transparency contributes only its visible weight.
function histogram(pixels) {
  const bins = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    const weight = pixels[i + 3] / 255;
    if (weight < 0.03) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let bin = bins.get(key);
    if (!bin) {
      bin = { rgb: [0, 0, 0], weight: 0 };
      bins.set(key, bin);
    }
    bin.rgb[0] += r * weight;
    bin.rgb[1] += g * weight;
    bin.rgb[2] += b * weight;
    bin.weight += weight;
  }
  return [...bins.values()].map(({ rgb, weight }) => ({
    lab: rgbToLab(rgb.map(value => value / weight)), weight,
  }));
}

function seedCenters(points, count) {
  const mostFrequent = points.reduce((best, point) => point.weight > best.weight ? point : best);
  const centers = [mostFrequent.lab.slice()];
  const distances = new Float64Array(points.length).fill(Infinity);
  while (centers.length < count) {
    let bestIndex = -1, bestScore = 0;
    const newest = centers.at(-1);
    for (let i = 0; i < points.length; i++) {
      distances[i] = Math.min(distances[i], distance(points[i].lab, newest));
      const score = distances[i] * Math.sqrt(points[i].weight);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    if (bestIndex < 0 || bestScore < 1e-12) break;
    centers.push(points[bestIndex].lab.slice());
  }
  return centers;
}

function assign(points, centers) {
  const sums = centers.map(() => ({ lab: [0, 0, 0], weight: 0 }));
  for (const point of points) {
    let closest = 0, bestDistance = Infinity;
    for (let i = 0; i < centers.length; i++) {
      const d = distance(point.lab, centers[i]);
      if (d < bestDistance) {
        bestDistance = d;
        closest = i;
      }
    }
    const sum = sums[closest];
    sum.weight += point.weight;
    for (let i = 0; i < 3; i++) sum.lab[i] += point.lab[i] * point.weight;
  }
  return sums;
}

// Contrast against the whole image makes a small, unusual color stand out.
// Discount isolated noise and favor distinct hues over near-duplicate shades.
function selectAccents(colors, count, total) {
  const minimum = Math.min(5, total * 0.0005);
  const candidates = colors.filter(color => color.fraction * total >= minimum)
    .map(color => ({ color, lab: rgbToLab(color.rgb) }));
  for (const candidate of candidates) {
    const { lab, color } = candidate;
    const contrast = candidates.reduce((sum, other) =>
      sum + other.color.fraction * Math.sqrt(distance(lab, other.lab)), 0);
    const chroma = Math.hypot(lab[1], lab[2]);
    candidate.score = (contrast + 1.5 * chroma) / (1 + 3 * color.fraction);
    candidate.separation = 1;
  }
  const selected = [];
  while (selected.length < count && candidates.length) {
    const rank = item => item.score * item.separation;
    const best = candidates.reduce((a, b) => rank(a) >= rank(b) ? a : b);
    selected.push(best.color);
    candidates.splice(candidates.indexOf(best), 1);
    for (const item of candidates) {
      item.separation = Math.min(item.separation, Math.sqrt(distance(item.lab, best.lab)) / 0.16);
    }
  }
  return selected;
}

export function extractColors(pixels, requestedCount = 5, mode = 'dominant') {
  const points = histogram(pixels);
  if (!points.length) return [];
  const count = Math.max(1, Math.min(12, Math.round(requestedCount) || 5, points.length));
  // Overcluster before ranking so the requested palette size doesn't bury accents.
  const accents = mode === 'accent';
  const centersCount = accents ? Math.min(24, points.length) : count;
  let centers = seedCenters(points, centersCount);
  for (let iteration = 0; iteration < 16; iteration++) {
    const sums = assign(points, centers);
    let largestShift = 0;
    centers = sums.map((sum, index) => {
      if (!sum.weight) return centers[index];
      const center = sum.lab.map(value => value / sum.weight);
      largestShift = Math.max(largestShift, distance(center, centers[index]));
      return center;
    });
    if (largestShift < 0.000002) break;
  }
  const sums = assign(points, centers);
  const merged = new Map();
  for (const sum of sums) {
    if (!sum.weight) continue;
    const rgb = labToRgb(sum.lab.map(value => value / sum.weight));
    const hex = rgbToHex(rgb);
    const previous = merged.get(hex);
    if (previous) previous.weight += sum.weight;
    else merged.set(hex, { rgb, weight: sum.weight });
  }
  const total = points.reduce((sum, point) => sum + point.weight, 0);
  const colors = [...merged.values()].sort((a, b) => b.weight - a.weight).map(({ rgb, weight }) => ({
    rgb, fraction: weight / total,
  }));
  return accents ? selectAccents(colors, count, total) : colors;
}

export function makePercentages(colors) {
  // Only complete palettes should be rounded to a total of 100%.
  const total = colors.reduce((sum, color) => sum + (color.fraction || 0), 0);
  if (!total) return colors.map(() => null);
  if (total < 1 - 1e-8 || colors.some(color => color.fraction > 0 && color.fraction < 0.01)) {
    return colors.map(({ fraction }) => fraction == null ? null : Number((fraction * 100).toPrecision(2)));
  }
  const exact = colors.map(color => color.fraction == null ? null : color.fraction / total * 100);
  const result = exact.map(value => value == null ? null : Math.floor(value));
  const remainder = 100 - result.reduce((sum, value) => sum + (value || 0), 0);
  const order = exact.map((value, index) => ({ index, fraction: value == null ? -1 : value - result[index] }))
    .filter(item => item.fraction >= 0).sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < remainder && i < order.length; i++) result[order[i].index]++;
  return result;
}
