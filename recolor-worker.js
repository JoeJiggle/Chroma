import { recolorPixels } from './recolor.js';

self.addEventListener('message', ({ data }) => {
  try {
    const pixels = recolorPixels(data.pixels, data.settings, data.masks);
    self.postMessage({ id: data.id, pixels }, [pixels.buffer]);
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message || 'Bildverarbeitung fehlgeschlagen.' });
  }
});
