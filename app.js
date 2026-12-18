import { extractColors, rgbToHex, colorCode, contrastText, makePercentages } from './palette.js';
import { EXPORT_FORMATS, exportFile, textPalette } from './exports.js';
import { listPalettes, putPalette, deletePalette } from './storage.js';
import { initRecolorEditor } from './recolor-editor.js';
import { initializeTranslations, translate as t, language, setLanguage, setMessage, dateLocale } from './i18n.js';

initializeTranslations();

// The installed PWA should behave like an app: suppress multitouch page zoom,
// while keeping ordinary single-finger scrolling and editing gestures enabled.
for (const eventName of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(eventName, event => { if (event.cancelable) event.preventDefault(); }, { passive: false });
}
for (const eventName of ['touchstart', 'touchmove']) {
  document.addEventListener(eventName, event => {
    if (event.touches.length > 1 && event.cancelable) event.preventDefault();
  }, { passive: false });
}

const $ = id => document.getElementById(id);
const preview = $('preview');
const video = $('camera-video');
const analysisCanvas = document.createElement('canvas');
const analysisContext = analysisCanvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
const modal = $('modal');
const state = {
  source: null,
  stream: null,
  cameraRequest: 0,
  imageRequest: 0,
  liveTimer: null,
  sourceMode: 'empty',
  colors: [],
  addedColors: [],
  crop: null,
  draftCrop: null,
  tool: null,
  picked: null,
  format: 'hex',
  view: 'extract',
  library: [],
  paletteName: '',
};
let toastTimer;
let resizeTimer;
let modalGeneration = 0;
let currentUpdate;
let isReloading = false;

function preference(key, fallback) {
  try { return localStorage.getItem('chroma-' + key) || fallback; }
  catch { return fallback; }
}
function setPreference(key, value) {
  try { localStorage.setItem('chroma-' + key, value); }
  catch { /* The current session still works if browser storage is unavailable. */ }
}

const initialCount = Number(preference('count', '5'));
$('color-count').value = String(Math.max(3, Math.min(12, initialCount || 5)));
$('count-value').value = $('color-count').value;

function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name=theme-color]').content = dark ? '#181b19' : '#f6f5f2';
}
applyTheme(preference('theme', 'system'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(preference('theme', 'system')));

function el(tag, className = '', text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function button(text, className = 'small-button') {
  const element = el('button', className, t(text));
  element.type = 'button';
  return element;
}
function showToast(message) {
  setMessage($('toast'), message);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2500);
}
function sourceHint(message) { setMessage($('source-hint'), message); }
function setStatus(message, values) { setMessage($('palette-status'), message, values); }
function setColorStatus(count) { setStatus(count === 1 ? '{count} Farbe' : '{count} Farben', { count }); }

function currentColors() {
  return [...state.colors, ...state.addedColors].slice(0, 12);
}
function copyIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('aria-hidden', 'true');
  const rect = document.createElementNS(svg.namespaceURI, 'rect');
  for (const [key, value] of Object.entries({ x:8, y:8, width:12, height:13, rx:2 })) rect.setAttribute(key, value);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', 'M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3');
  svg.append(rect, path);
  return svg;
}

async function copyText(text, message = 'Kopiert') {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
    else throw new Error('Clipboard API unavailable');
  } catch {
    const area = el('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.fontSize = '16px';
    document.body.append(area);
    area.select();
    area.setSelectionRange(0, text.length);
    let copied = false;
    try { copied = document.execCommand('copy'); }
    catch { /* Some contexts restrict clipboard access. */ }
    finally { area.remove(); }
    if (!copied) {
      showToast('Kopieren ist hier nicht verfügbar.');
      return;
    }
  }
  showToast(message);
}

function renderPalette() {
  const colors = currentColors();
  $('palette-empty').hidden = colors.length > 0;
  $('palette-result').hidden = colors.length === 0;
  $('live-colors').replaceChildren();
  if (!colors.length) return;
  const percentages = makePercentages(colors);
  const display = $('palette-display');
  const list = $('color-list');
  display.replaceChildren();
  list.replaceChildren();
  colors.forEach((color, index) => {
    const hex = rgbToHex(color.rgb);
    const code = colorCode(color.rgb, state.format);
    const percent = percentages[index] == null ? '' : `${percentages[index]}%`;
    const swatch = button('', 'swatch');
    swatch.style.backgroundColor = hex;
    swatch.style.color = contrastText(color.rgb);
    swatch.setAttribute('aria-label', t('{code} kopieren', { code }));
    swatch.title = `${code}${percent ? ' · ' + percent : ''}`;
    if (colors.length <= 8 && percent) swatch.append(el('span', '', percent));
    swatch.addEventListener('click', () => copyText(code));
    display.append(swatch);
    if (state.sourceMode === 'live') {
      const liveSwatch = button('', 'live-swatch');
      liveSwatch.style.backgroundColor = hex;
      liveSwatch.setAttribute('aria-label', t('{code} kopieren', { code: hex }));
      liveSwatch.title = hex;
      liveSwatch.addEventListener('click', () => copyText(hex));
      $('live-colors').append(liveSwatch);
    }
    const row = button('', 'color-row');
    const chip = el('span', 'color-chip');
    chip.style.backgroundColor = hex;
    row.append(chip, el('span', 'color-code', code), el('span', 'percentage', percent), copyIcon());
    row.setAttribute('aria-label', t('{code} kopieren', { code: `${code}${percent ? ', ' + percent : ''}` }));
    row.addEventListener('click', () => copyText(code));
    list.append(row);
  });
  renderPickedColor();
}

function renderPickedColor() {
  const area = $('picked-color');
  area.replaceChildren();
  area.hidden = !state.picked;
  if (!state.picked) return;
  const rgb = state.picked;
  const hex = rgbToHex(rgb);
  const chip = el('span', 'color-chip');
  chip.style.backgroundColor = hex;
  const details = el('div');
  details.append(el('small', '', t('Pipette')), el('span', 'color-code', colorCode(rgb, state.format)));
  chip.addEventListener('click', () => copyText(colorCode(rgb, state.format)));
  const add = button('Hinzufügen');
  add.addEventListener('click', () => {
    if (currentColors().some(color => rgbToHex(color.rgb) === hex)) {
      showToast('Diese Farbe ist bereits in der Palette.');
      return;
    }
    if (currentColors().length >= 12) {
      showToast('Maximal 12 Farben. Reduziere zuerst die Anzahl.');
      return;
    }
    state.addedColors.push({ rgb: [...rgb], fraction: null });
    renderPalette();
    setColorStatus(currentColors().length);
    showToast('Farbe hinzugefügt');
  });
  area.append(chip, details);
  // The chosen value can be copied without adding it to the palette.
  const copy = button('Kopieren');
  copy.addEventListener('click', () => copyText(colorCode(rgb, state.format)));
  const actions = el('div');
  actions.className = 'picked-actions';
  actions.append(copy, add);
  area.append(actions);
}

function dimensions(source) {
  return { width: source.videoWidth || source.naturalWidth || source.width, height: source.videoHeight || source.naturalHeight || source.height };
}
function sampleImage(source, region, limit) {
  const { width, height } = dimensions(source);
  if (!width || !height) return null;
  const sx = Math.min(width - 1, Math.max(0, Math.floor((region?.x || 0) * width)));
  const sy = Math.min(height - 1, Math.max(0, Math.floor((region?.y || 0) * height)));
  const sw = Math.max(1, Math.min(width - sx, Math.round((region?.width || 1) * width)));
  const sh = Math.max(1, Math.min(height - sy, Math.round((region?.height || 1) * height)));
  const scale = Math.min(1, limit / Math.max(sw, sh));
  analysisCanvas.width = Math.max(1, Math.round(sw * scale));
  analysisCanvas.height = Math.max(1, Math.round(sh * scale));
  analysisContext.imageSmoothingEnabled = false;
  analysisContext.clearRect(0, 0, analysisCanvas.width, analysisCanvas.height);
  analysisContext.drawImage(source, sx, sy, sw, sh, 0, 0, analysisCanvas.width, analysisCanvas.height);
  return analysisContext.getImageData(0, 0, analysisCanvas.width, analysisCanvas.height).data;
}

function analyze(source, isLive = false) {
  try {
    const pixels = sampleImage(source, isLive ? null : state.crop, isLive ? 140 : 256);
    if (!pixels) return;
    state.colors = extractColors(pixels, Number($('color-count').value));
    state.addedColors = state.addedColors.filter(color => !state.colors.some(auto => rgbToHex(auto.rgb) === rgbToHex(color.rgb)))
      .slice(0, 12 - state.colors.length);
    renderPalette();
    if (isLive) setStatus('Live');
    else if (state.colors.length) setColorStatus(currentColors().length);
    else setStatus('Keine Farben');
    if (!state.colors.length && !isLive) sourceHint('Das Bild bzw. der Ausschnitt enthält keine sichtbaren Pixel.');
  } catch (error) {
    console.error('Bildanalyse fehlgeschlagen:', error);
    if (!isLive) sourceHint('Dieses Bild konnte nicht analysiert werden. Bitte wähle ein anderes.');
    else stopCamera(true);
  }
}

function renderSource() {
  const mode = state.sourceMode;
  const hasPhoto = mode === 'photo' && !!state.source;
  const camera = mode === 'live';
  $('image-stage').classList.toggle('empty', !hasPhoto && !camera);
  $('empty-photo').hidden = hasPhoto || camera;
  $('preview-wrap').hidden = !hasPhoto;
  video.hidden = !camera;
  $('live-label').hidden = !camera;
  $('camera-actions').hidden = !camera;
  $('live-colors').hidden = !camera;
  $('photo-tools').hidden = !hasPhoto;
  $('clear-image').hidden = !(hasPhoto || camera || currentColors().length);
  $('crop-actions').hidden = state.tool !== 'crop';
  $('full-image').hidden = !state.crop;
  $('preview-wrap').classList.toggle('interactive', !!state.tool);
  $('crop-toggle').setAttribute('aria-pressed', String(state.tool === 'crop'));
  $('pick-toggle').setAttribute('aria-pressed', String(state.tool === 'pick'));
  $('color-count').disabled = mode === 'saved';
  document.querySelector('.count-control').hidden = mode === 'saved';
  if (!hasPhoto) {
    $('crop-box').hidden = true;
    $('pick-marker').hidden = true;
  }
}

function drawPreview(source) {
  const { width, height } = dimensions(source);
  const scale = Math.min(1, 1500 / Math.max(width, height));
  preview.width = Math.max(1, Math.round(width * scale));
  preview.height = Math.max(1, Math.round(height * scale));
  const ctx = preview.getContext('2d', { colorSpace: 'srgb' });
  ctx.drawImage(source, 0, 0, preview.width, preview.height);
}

function clearPhotoMemory() {
  if (state.source instanceof HTMLImageElement) state.source.removeAttribute('src');
  if (state.source instanceof HTMLCanvasElement) state.source.width = state.source.height = 1;
  state.source = null;
  preview.width = preview.height = 1;
  analysisCanvas.width = analysisCanvas.height = 1;
}
function resetTools() {
  state.tool = null;
  state.crop = null;
  state.draftCrop = null;
  state.picked = null;
  state.addedColors = [];
  $('crop-box').hidden = true;
  $('pick-marker').hidden = true;
}

function stopCamera(keepColors = false) {
  state.cameraRequest++;
  clearInterval(state.liveTimer);
  state.liveTimer = null;
  if (state.stream) state.stream.getTracks().forEach(track => track.stop());
  state.stream = null;
  video.srcObject = null;
  if (state.sourceMode === 'live') {
    state.sourceMode = keepColors && currentColors().length ? 'saved' : 'empty';
    if (!keepColors) state.colors = [];
    if (currentColors().length) setColorStatus(currentColors().length);
    else setStatus('Bereit');
    if (state.sourceMode === 'saved') sourceHint('Kamera geschlossen. Die letzte Palette bleibt verfügbar.');
    else sourceHint('Deine Fotos bleiben auf deinem Gerät.');
    renderSource();
    renderPalette();
  }
}

function clearImage() {
  state.imageRequest++;
  stopCamera();
  clearPhotoMemory();
  resetTools();
  state.colors = [];
  state.sourceMode = 'empty';
  state.paletteName = '';
  $('native-camera').hidden = true;
  $('loading').hidden = true;
  setStatus('Bereit');
  sourceHint('Deine Fotos bleiben auf deinem Gerät.');
  renderSource();
  renderPalette();
}

function setPhoto(source) {
  clearPhotoMemory();
  resetTools();
  state.source = source;
  state.sourceMode = 'photo';
  state.paletteName = '';
  state.colors = [];
  drawPreview(source);
  $('native-camera').hidden = true;
  sourceHint('Wähle einen Ausschnitt oder entnimm einzelne Farben.');
  renderSource();
  analyze(source);
}

function decodeImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Bildformat wird nicht unterstützt.')); };
    image.src = url;
  });
}

async function loadFile(file) {
  if (!file) return;
  const request = ++state.imageRequest;
  stopCamera(true);
  $('loading').hidden = false;
  sourceHint('Bild wird lokal geöffnet …');
  try {
    const source = await decodeImage(file);
    if (request !== state.imageRequest) { source.removeAttribute('src'); return; }
    setPhoto(source);
  } catch (error) {
    if (request === state.imageRequest) sourceHint('Das Bild konnte nicht geöffnet werden. Bitte verwende JPEG, PNG oder ein unterstütztes HEIC-Bild.');
    console.error(error);
  } finally {
    if (request === state.imageRequest) $('loading').hidden = true;
  }
}

$('choose-photo').addEventListener('click', () => $('photo-input').click());
$('empty-photo').addEventListener('click', () => $('photo-input').click());
$('native-camera').addEventListener('click', () => $('camera-input').click());
for (const input of [$('photo-input'), $('camera-input')]) {
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    loadFile(file);
  });
}
$('clear-image').addEventListener('click', clearImage);

async function openCamera() {
  if (state.stream) return;
  const request = ++state.cameraRequest;
  state.imageRequest++;
  $('open-camera').disabled = true;
  $('loading').hidden = true;
  sourceHint('Kamera wird geöffnet …');
  $('native-camera').hidden = true;
  let stream;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Kamera nicht verfügbar');
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
    if (request !== state.cameraRequest || document.hidden || state.view !== 'extract') {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    state.stream = stream;
    video.srcObject = stream;
    video.hidden = false;
    await video.play();
    if (request !== state.cameraRequest) return;
    clearPhotoMemory();
    resetTools();
    state.paletteName = '';
    state.colors = [];
    state.sourceMode = 'live';
    sourceHint('Live-Palette. Tippe auf Einfrieren für einen Bildausschnitt oder die Pipette.');
    renderSource();
    analyze(video, true);
    state.liveTimer = setInterval(() => {
      if (state.sourceMode === 'live' && video.readyState >= 2 && !modal.open) analyze(video, true);
    }, 850);
    stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
      if (state.stream === stream) stopCamera(true);
    }));
  } catch (error) {
    if (stream) stream.getTracks().forEach(track => track.stop());
    if (request !== state.cameraRequest) return;
    state.stream = null;
    video.srcObject = null;
    renderSource();
    sourceHint('Live-Kamera ist nicht verfügbar. Du kannst die Systemkamera verwenden oder den Kamerazugriff erlauben.');
    $('native-camera').hidden = false;
    console.info('Kamera nicht verfügbar:', error.name);
  } finally {
    $('open-camera').disabled = false;
  }
}
$('open-camera').addEventListener('click', openCamera);
$('close-camera').addEventListener('click', () => stopCamera(true));
$('capture-photo').addEventListener('click', () => {
  if (!state.stream || !video.videoWidth) return;
  const image = document.createElement('canvas');
  image.width = video.videoWidth;
  image.height = video.videoHeight;
  image.getContext('2d', { colorSpace: 'srgb' }).drawImage(video, 0, 0);
  stopCamera();
  setPhoto(image);
  showToast('Bild eingefroren');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopCamera(true);
});
window.addEventListener('pagehide', () => stopCamera(true));

$('color-count').addEventListener('input', () => {
  $('count-value').value = $('color-count').value;
  setPreference('count', $('color-count').value);
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (state.sourceMode === 'live') analyze(video, true);
    else if (state.source) analyze(state.source);
  }, 90);
});
for (const control of document.querySelectorAll('[data-format]')) {
  control.addEventListener('click', () => {
    state.format = control.dataset.format;
    document.querySelectorAll('[data-format]').forEach(item => {
      const active = item === control;
      item.classList.toggle('selected', active);
      item.setAttribute('aria-pressed', String(active));
    });
    renderPalette();
  });
}

function showCrop(region) {
  const box = $('crop-box');
  box.hidden = !region;
  if (!region) return;
  Object.assign(box.style, { left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.width * 100}%`, height: `${region.height * 100}%` });
}
function setTool(tool) {
  state.tool = tool;
  state.draftCrop = null;
  $('pick-marker').hidden = true;
  renderSource();
  showCrop(tool === 'crop' ? state.crop : null);
  if (tool === 'crop') sourceHint('Ziehe ein Rechteck über den gewünschten Bildbereich.');
  else if (tool === 'pick') sourceHint('Tippe auf eine beliebige Stelle im Bild.');
  else sourceHint(state.crop ? 'Die Palette basiert auf deinem Ausschnitt.' : 'Wähle einen Ausschnitt oder entnimm einzelne Farben.');
}
$('crop-toggle').addEventListener('click', () => setTool(state.tool === 'crop' ? null : 'crop'));
$('pick-toggle').addEventListener('click', () => setTool(state.tool === 'pick' ? null : 'pick'));
$('crop-cancel').addEventListener('click', () => setTool(null));
$('crop-apply').addEventListener('click', () => {
  if (!state.draftCrop) { showToast('Ziehe zuerst einen Ausschnitt auf.'); return; }
  state.crop = state.draftCrop;
  setTool(null);
  analyze(state.source);
  sourceHint('Die Palette basiert auf deinem Ausschnitt.');
});
$('full-image').addEventListener('click', () => {
  state.crop = null;
  setTool(null);
  analyze(state.source);
});

function pointerPosition(event) {
  const bounds = preview.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
    y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
  };
}
let dragStart = null;
let dragPointer;
const previewWrap = $('preview-wrap');
previewWrap.addEventListener('pointerdown', event => {
  if (!state.tool || !event.isPrimary) return;
  event.preventDefault();
  const position = pointerPosition(event);
  if (state.tool === 'pick') {
    const { width, height } = dimensions(state.source);
    analysisCanvas.width = analysisCanvas.height = 1;
    const x = Math.min(width - 1, Math.floor(position.x * width));
    const y = Math.min(height - 1, Math.floor(position.y * height));
    analysisContext.clearRect(0, 0, 1, 1);
    analysisContext.drawImage(state.source, x, y, 1, 1, 0, 0, 1, 1);
    const pixel = analysisContext.getImageData(0, 0, 1, 1).data;
    if (pixel[3] < 8) { showToast('Diese Stelle ist transparent.'); return; }
    state.picked = Array.from(pixel.slice(0, 3));
    $('pick-marker').style.left = `${position.x * 100}%`;
    $('pick-marker').style.top = `${position.y * 100}%`;
    $('pick-marker').hidden = false;
    renderPickedColor();
    return;
  }
  dragStart = position;
  dragPointer = event.pointerId;
  previewWrap.setPointerCapture(event.pointerId);
  state.draftCrop = null;
  showCrop(null);
});
previewWrap.addEventListener('pointermove', event => {
  if (!dragStart || event.pointerId !== dragPointer) return;
  const end = pointerPosition(event);
  const region = { x: Math.min(dragStart.x, end.x), y: Math.min(dragStart.y, end.y), width: Math.abs(end.x - dragStart.x), height: Math.abs(end.y - dragStart.y) };
  state.draftCrop = region.width >= 0.015 && region.height >= 0.015 ? region : null;
  showCrop(state.draftCrop);
});
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  previewWrap.addEventListener(eventName, event => {
    if (event.pointerId === dragPointer) dragStart = null;
  });
}

function snapshotPalette(name = state.paletteName || t('Meine Palette')) {
  return { name, colors: currentColors().map(color => ({ rgb: [...color.rgb], fraction: color.fraction })) };
}
$('copy-palette').addEventListener('click', () => copyText(textPalette(snapshotPalette(), state.format), 'Palette kopiert'));

function openModal(title, content) {
  modalGeneration++;
  $('modal-title').textContent = title;
  $('modal-content').replaceChildren(content);
  if (!modal.open) modal.showModal();
  return modalGeneration;
}
function closeModal() {
  if (modal.open) modal.close();
}
modal.addEventListener('close', () => { modalGeneration++; });
modal.querySelector('.close-modal').addEventListener('click', closeModal);
modal.addEventListener('click', event => { if (event.target === modal) closeModal(); });

function nameDialog(title, defaultName, action) {
  const form = el('form');
  const label = el('label', 'modal-field', t('Name'));
  const input = el('input');
  input.type = 'text';
  input.maxLength = 60;
  input.required = true;
  input.value = defaultName;
  label.append(input);
  const actions = el('div', 'modal-buttons');
  const cancel = button('Abbrechen', 'button secondary');
  cancel.addEventListener('click', closeModal);
  const confirm = button('Speichern', 'button primary');
  confirm.type = 'submit';
  actions.append(cancel, confirm);
  form.append(label, actions);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    confirm.disabled = true;
    try {
      await action(name);
      closeModal();
    } catch (error) {
      console.error(error);
      showToast('Speichern fehlgeschlagen.');
      confirm.disabled = false;
    }
  });
  openModal(t(title), form);
  input.focus();
  input.select();
}

$('save-palette').addEventListener('click', () => {
  const snapshot = snapshotPalette();
  nameDialog('Palette speichern', snapshot.name, async name => {
    const now = Date.now();
    await putPalette({ ...snapshot, name, created: now, id: crypto.randomUUID?.() || `${now}-${Math.random().toString(36).slice(2)}` });
    showToast('In Sammlung gespeichert');
    await refreshLibrary();
  });
});

function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const anchor = el('a');
  anchor.href = url;
  anchor.download = file.name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function exportDialog(palette) {
  const content = el('div');
  const options = el('div', 'export-options');
  const actions = el('div', 'modal-buttons');
  const download = button('Datei sichern', 'button secondary');
  const share = button('Teilen', 'button primary');
  const error = el('p', 'error-text');
  error.hidden = true;
  actions.append(download, share);
  content.append(options, actions, error);
  const generation = openModal(t('Palette exportieren'), content);
  let preparedFile, request = 0;
  const controls = [];
  const selectFormat = async format => {
    const attempt = ++request;
    preparedFile = null;
    download.disabled = share.disabled = true;
    share.hidden = true;
    error.hidden = true;
    controls.forEach(control => {
      const active = control.dataset.export === format;
      control.classList.toggle('selected', active);
      control.setAttribute('aria-pressed', String(active));
    });
    try {
      const file = await exportFile(palette, format);
      if (attempt !== request || generation !== modalGeneration) return;
      preparedFile = file;
      download.disabled = false;
      try { share.hidden = !navigator.canShare?.({ files: [file] }); }
      catch { share.hidden = true; }
      share.disabled = false;
    } catch (exception) {
      if (attempt !== request) return;
      error.textContent = t('Datei konnte nicht erstellt werden.');
      error.hidden = false;
      console.error(exception);
    }
  };
  for (const format of EXPORT_FORMATS) {
    const control = button('', 'export-option');
    control.dataset.export = format.id;
    control.setAttribute('aria-pressed', 'false');
    control.append(el('strong', '', format.label), el('span', '', t(format.description)));
    control.addEventListener('click', () => selectFormat(format.id));
    controls.push(control);
    options.append(control);
  }
  download.addEventListener('click', () => {
    if (!preparedFile) return;
    downloadFile(preparedFile);
    closeModal();
  });
  share.addEventListener('click', async () => {
    if (!preparedFile) return;
    try {
      await navigator.share({ files: [preparedFile] });
      closeModal();
    } catch (exception) {
      if (exception.name !== 'AbortError') showToast('Teilen fehlgeschlagen. Du kannst die Datei sichern.');
    }
  });
  selectFormat('png');
}
$('export-palette').addEventListener('click', () => exportDialog(snapshotPalette()));

async function refreshLibrary() {
  try {
    state.library = await listPalettes();
    renderLibrary();
  } catch (error) {
    console.error('Sammlung nicht verfügbar:', error);
    if (state.view === 'library') showToast('Lokaler Speicher ist nicht verfügbar.');
  }
}
function renderLibrary() {
  const count = state.library.length;
  $('library-count').textContent = t(count === 1 ? '{count} Palette' : '{count} Paletten', { count });
  $('library-empty').hidden = state.library.length > 0;
  const grid = $('library-grid');
  grid.replaceChildren();
  for (const palette of state.library) {
    const card = el('article', 'library-card');
    const swatches = el('div', 'card-colors');
    palette.colors.forEach(color => {
      const swatch = el('i');
      swatch.style.backgroundColor = rgbToHex(color.rgb);
      swatches.append(swatch);
    });
    const date = new Date(palette.created).toLocaleDateString(dateLocale());
    const actions = el('div', 'card-actions');
    const open = button('Öffnen');
    const exportButton = button('Exportieren');
    const menu = button('⋯');
    menu.setAttribute('aria-label', t('Weitere Aktionen für {name}', { name: palette.name }));
    open.addEventListener('click', () => {
      clearImage();
      state.colors = palette.colors.map(color => ({ rgb: [...color.rgb], fraction: color.fraction }));
      state.paletteName = palette.name;
      state.sourceMode = 'saved';
      setColorStatus(state.colors.length);
      sourceHint('Gespeicherte Palette. Wähle ein neues Bild für eine weitere Analyse.');
      renderSource();
      renderPalette();
      setView('extract');
    });
    exportButton.addEventListener('click', () => exportDialog(palette));
    menu.addEventListener('click', () => paletteMenu(palette));
    actions.append(open, exportButton, menu);
    card.append(swatches, el('h2', 'card-title', palette.name), el('p', 'card-meta', `${t(palette.colors.length === 1 ? '{count} Farbe' : '{count} Farben', { count: palette.colors.length })} · ${date}`), actions);
    grid.append(card);
  }
}
function paletteMenu(palette) {
  const content = el('div', 'theme-options');
  const rename = button('Umbenennen', 'button secondary');
  rename.addEventListener('click', () => nameDialog('Palette umbenennen', palette.name, async name => {
    await putPalette({ ...palette, name });
    await refreshLibrary();
    showToast('Palette umbenannt');
  }));
  const remove = button('Palette löschen', 'button secondary');
  remove.addEventListener('click', () => {
    const confirmation = el('div');
    confirmation.append(el('p', '', t('«{name}» aus deiner Sammlung entfernen?', { name: palette.name })));
    const actions = el('div', 'modal-buttons');
    const cancel = button('Abbrechen', 'button secondary');
    cancel.addEventListener('click', closeModal);
    const confirm = button('Löschen', 'button primary');
    confirm.addEventListener('click', async () => {
      try {
        await deletePalette(palette.id);
        closeModal();
        await refreshLibrary();
        showToast('Palette gelöscht');
      } catch { showToast('Palette konnte nicht gelöscht werden.'); }
    });
    actions.append(cancel, confirm);
    confirmation.append(actions);
    openModal(t('Palette löschen?'), confirmation);
  });
  content.append(rename, remove);
  openModal(palette.name, content);
}
const recolorEditor = initRecolorEditor({ decodeImage, showToast, openModal, closeModal, nameDialog, downloadFile, el, button });

function setView(view) {
  if (view !== 'extract') stopCamera(true);
  if (state.view === 'recolor' && view !== 'recolor') recolorEditor.deactivate();
  state.view = view;
  $('extract-view').hidden = view !== 'extract';
  $('library-view').hidden = view !== 'library';
  $('recolor-view').hidden = view !== 'recolor';
  for (const [name, tab] of [['extract', $('extract-tab')], ['recolor', $('recolor-tab')], ['library', $('library-tab')]]) {
    tab.classList.toggle('active', name === view);
    if (name === view) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  if (view === 'library') refreshLibrary();
  if (view === 'recolor') recolorEditor.activate();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
$('extract-tab').addEventListener('click', () => setView('extract'));
$('recolor-tab').addEventListener('click', () => setView('recolor'));
$('library-tab').addEventListener('click', () => setView('library'));
$('start-exploring').addEventListener('click', () => setView('extract'));

$('theme-button').addEventListener('click', () => {
  const options = el('div', 'theme-options');
  for (const [theme, label] of [['system', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']]) {
    const control = button(label, 'button secondary');
    if (preference('theme', 'system') === theme) control.append(el('span', '', '✓'));
    control.addEventListener('click', () => {
      setPreference('theme', theme);
      applyTheme(theme);
      closeModal();
    });
    options.append(control);
  }
  openModal(t('Erscheinungsbild'), options);
});

function updateLanguageControl() {
  $('language-button').textContent = language().toUpperCase();
}
updateLanguageControl();
$('language-button').addEventListener('click', () => {
  const options = el('div', 'theme-options');
  for (const [value, label] of [['de', 'Deutsch'], ['en', 'English']]) {
    const control = button(label, 'button secondary');
    control.lang = value;
    control.setAttribute('aria-pressed', String(language() === value));
    if (language() === value) control.append(el('span', '', '✓'));
    control.addEventListener('click', () => {
      closeModal();
      setLanguage(value);
      updateLanguageControl();
      renderPalette();
      renderLibrary();
      recolorEditor.languageChanged();
      offlineStatus();
    });
    options.append(control);
  }
  openModal(t('Sprache'), options);
});

function offlineStatus() {
  setMessage($('offline-status'), !navigator.onLine ? 'Offline · lokal' : navigator.serviceWorker?.controller ? 'Offline verfügbar · lokal' : 'Bildanalyse auf dem Gerät');
}
window.addEventListener('online', offlineStatus);
window.addEventListener('offline', offlineStatus);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    offlineStatus();
    if (isReloading) location.reload();
  });
  navigator.serviceWorker.register('./sw.js').then(registration => {
    function updateAvailable() {
      if (registration.waiting && navigator.serviceWorker.controller) {
        currentUpdate = registration.waiting;
        $('update-button').hidden = false;
      }
    }
    updateAvailable();
    registration.addEventListener('updatefound', () => {
      registration.installing?.addEventListener('statechange', updateAvailable);
    });
    navigator.serviceWorker.ready.then(offlineStatus);
  }).catch(error => console.error('Offline-Installation fehlgeschlagen:', error));
}
$('update-button').addEventListener('click', () => {
  if (!currentUpdate) return;
  isReloading = true;
  currentUpdate.postMessage('SKIP_WAITING');
});
renderSource();
offlineStatus();
refreshLibrary();
