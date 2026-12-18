// A streaming RGBA PNG writer. Every IDAT is independently checksummed; the
// compressed byte stream spans the chunks, as required by the PNG file format.
const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = new Uint32Array(256);
for (let index = 0; index < 256; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  CRC_TABLE[index] = value >>> 0;
}

function uint32(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

function chunk(type, data) {
  const kind = new TextEncoder().encode(type);
  let crc = 0xffffffff;
  for (const byte of kind) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return new Blob([uint32(data.length), kind, data, uint32((crc ^ 0xffffffff) >>> 0)]);
}

function header(width, height) {
  const data = new Uint8Array(13);
  const view = new DataView(data.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  data.set([8, 6, 0, 0, 0], 8);
  return [SIGNATURE, chunk('IHDR', data), chunk('sRGB', new Uint8Array([0]))];
}

function filterRows(pixels, width, rows) {
  const stride = width * 4;
  const result = new Uint8Array((stride + 1) * rows);
  for (let row = 0; row < rows; row++) {
    const input = row * stride;
    const output = row * (stride + 1);
    result[output] = 1; // PNG Sub filter: difference from the neighboring pixel.
    for (let i = 0; i < stride; i++) result[output + i + 1] = pixels[input + i] - (i >= 4 ? pixels[input + i - 4] : 0);
  }
  return result;
}

// A valid uncompressed zlib stream is a compatibility fallback when the native
// CompressionStream interface is unavailable (e.g. older browser versions).
function storedDeflate() {
  let a = 1, b = 0;
  return {
    start: new Uint8Array([0x78, 0x01]),
    write(data) {
      const blocks = [];
      for (let offset = 0; offset < data.length; offset += 65535) {
        const bytes = data.subarray(offset, Math.min(offset + 65535, data.length));
        const length = bytes.length;
        const inverse = length ^ 0xffff;
        const block = new Uint8Array(length + 5);
        block.set([0, length & 255, length >> 8, inverse & 255, inverse >> 8]);
        block.set(bytes, 5);
        for (const byte of bytes) {
          a = (a + byte) % 65521;
          b = (b + a) % 65521;
        }
        blocks.push(block);
      }
      return blocks;
    },
    close() { return new Blob([new Uint8Array([1, 0, 0, 255, 255]), uint32(((b << 16) | a) >>> 0)]); },
  };
}

export async function encodePng(width, height, readRows, { rowsPerStrip = 64, onProgress, signal } = {}) {
  const parts = header(width, height);
  let stream;
  try { stream = new CompressionStream('deflate'); }
  catch { stream = null; }
  const writer = stream?.writable.getWriter();
  const reader = stream?.readable.getReader();
  const fallback = stream ? null : storedDeflate();
  const reading = reader ? (async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value.length) parts.push(chunk('IDAT', value));
    }
  })() : Promise.resolve();
  // Suppress transient unhandled-rejection reports if the compressor fails
  // before the writer reaches the next await. The error is propagated below.
  reading.catch(() => {});
  if (fallback) parts.push(chunk('IDAT', fallback.start));
  try {
    for (let top = 0; top < height; top += rowsPerStrip) {
      signal?.throwIfAborted();
      const rows = Math.min(rowsPerStrip, height - top);
      const pixels = await readRows(top, rows);
      signal?.throwIfAborted();
      if (pixels.length !== width * rows * 4) throw new Error('Unvollständige Bilddaten.');
      const bytes = filterRows(pixels, width, rows);
      if (writer) await writer.write(bytes);
      else for (const block of fallback.write(bytes)) parts.push(chunk('IDAT', block));
      onProgress?.((top + rows) / height);
      // Allow the DOM to update progress and process cancellation between strips.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (writer) {
      await writer.close();
      await reading;
    } else {
      parts.push(chunk('IDAT', new Uint8Array(await fallback.close().arrayBuffer())));
    }
    signal?.throwIfAborted();
    parts.push(chunk('IEND', new Uint8Array()));
    return new Blob(parts, { type: 'image/png' });
  } catch (error) {
    if (writer) {
      await writer.abort(error).catch(() => {});
      await reading.catch(() => {});
    }
    throw error;
  }
}
