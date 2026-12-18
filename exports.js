import { rgbToHex, colorCode, contrastText, makePercentages } from './palette.js';

export const EXPORT_FORMATS = [
  { id: 'png', label: 'PNG', description: 'Palettenbild' },
  { id: 'ase', label: 'ASE', description: 'Adobe-Farbfelder' },
  { id: 'svg', label: 'SVG', description: 'Vektorbild' },
  { id: 'css', label: 'CSS', description: 'CSS-Variablen' },
  { id: 'json', label: 'JSON', description: 'Palettendaten' },
  { id: 'txt', label: 'TXT', description: 'HEX, RGB und HSL' },
];

export function textPalette(palette, format = 'hex') {
  return palette.colors.map(color => colorCode(color.rgb, format)).join('\n');
}

const escapeXml = (text) => String(text).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[char]);

function graphicLayout(palette) {
  const colors = palette.colors;
  const columns = Math.min(6, colors.length);
  const rows = Math.ceil(colors.length / columns);
  const cellWidth = 160, cellHeight = 178, offset = 36;
  return {
    width: columns * cellWidth + 2 * offset,
    height: rows * cellHeight + 136,
    offset, cellWidth, cellHeight, columns,
    percentages: makePercentages(colors),
  };
}

export function svgPalette(palette) {
  const layout = graphicLayout(palette);
  const { width, height, offset, cellWidth, cellHeight, columns, percentages } = layout;
  const title = escapeXml(palette.name);
  const blocks = palette.colors.map((color, i) => {
    const x = offset + i % columns * cellWidth;
    const y = 90 + Math.floor(i / columns) * cellHeight;
    const hex = rgbToHex(color.rgb);
    const percent = percentages[i] == null ? '' : `${percentages[i]}%`;
    return `<rect x="${x}" y="${y}" width="${cellWidth - 8}" height="122" rx="8" fill="${hex}"/>\n<text x="${x + 9}" y="${y + 111}" font-size="14" fill="${contrastText(color.rgb)}">${percent}</text>\n<text x="${x + 2}" y="${y + 145}" font-size="17" fill="#252722" font-family="monospace">${hex}</text>`;
  }).join('\n');
  const size = Math.min(30, Math.floor((width - 72) / Math.max(1, [...palette.name].length) * 1.65));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}">\n<rect width="100%" height="100%" fill="#F6F5F2"/>\n<g font-family="system-ui, sans-serif"><text x="36" y="56" font-size="${Math.max(11, size)}" font-weight="600" fill="#252722">${title}</text>\n${blocks}\n<text x="36" y="${height - 20}" font-size="12" fill="#777A71">chroma.</text></g></svg>`;
}

async function pngPalette(palette) {
  const { width, height, offset, cellWidth, cellHeight, columns, percentages } = graphicLayout(palette);
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.fillStyle = '#F6F5F2';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#252722';
  ctx.font = '600 30px system-ui, sans-serif';
  ctx.fillText(palette.name, offset, 56, width - 2 * offset);
  palette.colors.forEach((color, index) => {
    const x = offset + index % columns * cellWidth;
    const y = 90 + Math.floor(index / columns) * cellHeight;
    const hex = rgbToHex(color.rgb);
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.roundRect(x, y, cellWidth - 8, 122, 8);
    ctx.fill();
    if (percentages[index] != null) {
      ctx.fillStyle = contrastText(color.rgb);
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillText(`${percentages[index]}%`, x + 9, y + 111);
    }
    ctx.fillStyle = '#252722';
    ctx.font = '17px monospace';
    ctx.fillText(hex, x + 2, y + 145);
  });
  ctx.fillStyle = '#777A71';
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillText('chroma.', offset, height - 20);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG konnte nicht erstellt werden.')), 'image/png'));
}

export function asePalette(palette) {
  // Adobe Swatch Exchange: ASEF, version 1.0, one RGB color-entry block per swatch.
  const chunks = palette.colors.map(color => {
    const name = rgbToHex(color.rgb);
    const length = 2 + (name.length + 1) * 2 + 4 + 12 + 2;
    const buffer = new ArrayBuffer(6 + length);
    const view = new DataView(buffer);
    view.setUint16(0, 0x0001);
    view.setUint32(2, length);
    view.setUint16(6, name.length + 1);
    let offset = 8;
    for (const character of name) {
      view.setUint16(offset, character.charCodeAt(0));
      offset += 2;
    }
    view.setUint16(offset, 0);
    offset += 2;
    for (const character of 'RGB ') view.setUint8(offset++, character.charCodeAt(0));
    color.rgb.forEach(channel => {
      view.setFloat32(offset, channel / 255);
      offset += 4;
    });
    view.setUint16(offset, 2);
    return buffer;
  });
  const header = new ArrayBuffer(12);
  const view = new DataView(header);
  view.setUint32(0, 0x41534546);
  view.setUint16(4, 1);
  view.setUint16(6, 0);
  view.setUint32(8, chunks.length);
  return new Blob([header, ...chunks], { type: 'application/octet-stream' });
}

export async function exportFile(palette, format) {
  let blob;
  switch (format) {
    case 'png': blob = await pngPalette(palette); break;
    case 'ase': blob = asePalette(palette); break;
    case 'svg': blob = new Blob([svgPalette(palette)], { type: 'image/svg+xml' }); break;
    case 'css': {
      const variables = palette.colors.map((color, i) => `  --color-${i + 1}: ${rgbToHex(color.rgb)};`).join('\n');
      blob = new Blob([`:root {\n${variables}\n}\n`], { type: 'text/css' });
      break;
    }
    case 'json': {
      const percentages = makePercentages(palette.colors);
      const data = { name: palette.name, colors: palette.colors.map((color, i) => ({
        hex: rgbToHex(color.rgb), rgb: color.rgb, hsl: colorCode(color.rgb, 'hsl'), percentage: percentages[i],
      })) };
      blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      break;
    }
    case 'txt': {
      const lines = palette.colors.map(color => ['hex', 'rgb', 'hsl'].map(kind => colorCode(color.rgb, kind)).join('  '));
      blob = new Blob([`${palette.name}\n\n${lines.join('\n')}\n`], { type: 'text/plain' });
      break;
    }
    default: throw new Error('Unbekanntes Format.');
  }
  const name = palette.name.trim().replace(/[^\p{L}\p{N}\- _]/gu, '').replace(/\s+/g, '-').slice(0, 60) || 'chroma';
  return new File([blob], `${name}.${format}`, { type: blob.type });
}
