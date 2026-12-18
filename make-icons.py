"""Generate the Chroma icon PNGs using only the Python standard library."""
from pathlib import Path
import struct
import zlib

ROOT = Path(__file__).parent
COLORS = ((170, 121, 103), (216, 170, 109), (135, 162, 152), (64, 85, 76))
BACKGROUND = (246, 245, 242)


def inside_rounded(x, y, left, top, size, radius):
    if not (left <= x <= left + size and top <= y <= top + size):
        return False
    dx = max(left + radius - x, 0, x - (left + size - radius))
    dy = max(top + radius - y, 0, y - (top + size - radius))
    return dx * dx + dy * dy <= radius * radius


def color_at(x, y):
    # Four tiles stay within the maskable icon's central safe area.
    for i, color in enumerate(COLORS):
        left = 0.202 + (i % 2) * 0.307
        top = 0.202 + (i // 2) * 0.307
        if inside_rounded(x, y, left, top, 0.289, 0.045):
            return color
    return BACKGROUND


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


def generate(size, name):
    data = bytearray()
    offsets = (0.25, 0.75)
    for y in range(size):
        data.append(0)
        for x in range(size):
            samples = [color_at((x + dx) / size, (y + dy) / size) for dx in offsets for dy in offsets]
            data.extend(round(sum(pixel[channel] for pixel in samples) / 4) for channel in range(3))
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>2I5B', size, size, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(bytes(data), 9)) + chunk(b'IEND', b'')
    (ROOT / name).write_bytes(png)


for size, name in [(192, 'icon-192.png'), (512, 'icon-512.png'), (180, 'apple-touch-icon.png')]:
    generate(size, name)
