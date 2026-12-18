import { rgbToLab, labToRgb } from './palette.js';

export const MAX_RULES = 12;
export const DEFAULT_TOLERANCE = 35;

export function normalizeHex(value) {
  const hex = String(value).trim().replace(/^#/, '');
  if (/^[\da-f]{3}$/i.test(hex)) return ('#' + [...hex].map(char => char + char).join('')).toUpperCase();
  return /^[\da-f]{6}$/i.test(hex) ? ('#' + hex).toUpperCase() : null;
}

export function hexToRgb(hex) {
  const normalized = normalizeHex(hex);
  if (!normalized) throw new Error('Ungültiger Farbcode.');
  return [1, 3, 5].map(index => parseInt(normalized.slice(index, index + 2), 16));
}

export function newRule(source, target = source) {
  return { source, target, tolerance: DEFAULT_TOLERANCE, mask: null };
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function prepareRules(rules, masks) {
  return rules.flatMap((rule, index) => {
    const sourceHex = normalizeHex(rule.source);
    const targetHex = normalizeHex(rule.target);
    if (!sourceHex || !targetHex || sourceHex === targetHex) return [];
    const source = rgbToLab(hexToRgb(sourceHex));
    const target = rgbToLab(hexToRgb(targetHex));
    const chroma = Math.hypot(source[1], source[2]);
    const chromaWeight = clamp(chroma / 0.09, 0, 1);
    const rotation = Math.atan2(target[2], target[1]) - Math.atan2(source[2], source[1]);
    const tolerance = 0.022 + clamp(Number(rule.tolerance) || 0, 0, 100) / 100 * 0.29;
    const mask = masks[index] || null;
    return [{
      source, target, toleranceSquared: tolerance ** 2, mask,
      chromaWeight, lightWeight: 0.65 - 0.48 * chromaWeight,
      cos: Math.cos(rotation), sin: Math.sin(rotation),
    }];
  });
}

function matchDistance(lab, rule) {
  const [lightness, a, b] = lab;
  const [sourceL, sourceA, sourceB] = rule.source;
  // Chromaticity is compared with partial lightness normalization so saturated
  // colors retain their shadows and highlights. Neutrals depend more on lightness.
  const scale = 1 + rule.chromaWeight * (sourceL / Math.max(0.08, lightness) - 1);
  const dl = (lightness - sourceL) * rule.lightWeight;
  const da = a * scale - sourceA;
  const db = b * scale - sourceB;
  return (dl * dl + da * da + db * db) / rule.toleranceSquared;
}

function transformedLab(lab, rule, preserve) {
  if (!preserve) return rule.target;
  const [lightness, a, b] = lab;
  const [sourceL, sourceA, sourceB] = rule.source;
  const [targetL, targetA, targetB] = rule.target;
  // Map shadows and highlights monotonically around the reference color. The
  // reference itself maps exactly to the chosen target, even with texturing on.
  const sameLightness = Math.abs(lightness - sourceL) < 1e-9;
  const darker = lightness < sourceL;
  const mappedL = sameLightness ? targetL : darker
    ? targetL * lightness / Math.max(sourceL, 1e-9)
    : targetL + (1 - targetL) * (lightness - sourceL) / Math.max(1 - sourceL, 1e-9);
  const sourceScale = sameLightness ? 1 : darker
    ? lightness / Math.max(sourceL, 1e-9)
    : (1 - lightness) / Math.max(1 - sourceL, 1e-9);
  const targetScale = sourceScale;
  const residualA = a - sourceA * sourceScale;
  const residualB = b - sourceB * sourceScale;
  return [
    clamp(mappedL, 0, 1),
    targetA * targetScale + 0.55 * (residualA * rule.cos - residualB * rule.sin),
    targetB * targetScale + 0.55 * (residualA * rule.sin + residualB * rule.cos),
  ];
}

function mapPixel(rgb, index, rules, preserve) {
  const lab = rgbToLab(rgb);
  let total = 0, strongest = 0, l = 0, a = 0, b = 0;
  for (const rule of rules) {
    const selected = rule.mask ? rule.mask[index] / 255 : 1;
    if (!selected) continue;
    const ratio = matchDistance(lab, rule);
    if (ratio >= 1) continue;
    const distance = Math.sqrt(ratio);
    const fade = clamp((distance - 0.55) / 0.45, 0, 1);
    const weight = selected * (1 - fade * fade * (3 - 2 * fade));
    // Overlapping color ranges blend smoothly, with the closest color receiving
    // the most weight. Every rule always reads the original pixel.
    const score = weight / (ratio + 0.0001);
    const mapped = transformedLab(lab, rule, preserve);
    strongest = Math.max(strongest, weight);
    total += score;
    l += mapped[0] * score;
    a += mapped[1] * score;
    b += mapped[2] * score;
  }
  if (!total) return rgb;
  return labToRgb([
    lab[0] + (l / total - lab[0]) * strongest,
    lab[1] + (a / total - lab[1]) * strongest,
    lab[2] + (b / total - lab[2]) * strongest,
  ]);
}

// The alpha channel is never changed. For unmasked rules, repeated RGB values
// can reuse the same result. A bounded cache keeps large photographs predictable.
export function recolorPixels(pixels, settings, masks = []) {
  const rules = prepareRules(settings.rules, masks);
  if (!rules.length) return pixels;
  const cache = rules.some(rule => rule.mask) ? null : new Map();
  for (let offset = 0, index = 0; offset < pixels.length; offset += 4, index++) {
    if (!pixels[offset + 3]) continue;
    const red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
    const key = (red << 16) | (green << 8) | blue;
    let packed = cache?.get(key);
    if (packed === undefined) {
      const mapped = mapPixel([red, green, blue], index, rules, settings.preserve);
      packed = (mapped[0] << 16) | (mapped[1] << 8) | mapped[2];
      if (cache && cache.size < 32768) cache.set(key, packed);
    }
    pixels[offset] = packed >> 16;
    pixels[offset + 1] = (packed >> 8) & 255;
    pixels[offset + 2] = packed & 255;
  }
  return pixels;
}
