import { extractColors, rgbToHex, contrastText } from './palette.js';
import { MAX_RULES, newRule, normalizeHex } from './recolor.js';
import { PixelProcessor, drawMask, rasterMasks, exportRecoloredImage } from './recolor-processing.js';
import { listVariants, putVariant, deleteVariant } from './storage.js';
import { translate as t, setMessage } from './i18n.js';

export function initRecolorEditor({ decodeImage, showToast, openModal, closeModal, nameDialog, downloadFile, el, button }) {
  const $ = id => document.getElementById(id);
  const preview = $('recolor-preview');
  const maskOverlay = $('recolor-mask-overlay');
  const wrapper = $('recolor-preview-wrap');
  const fileInput = $('recolor-input');
  const originalCanvas = document.createElement('canvas');
  const editedCanvas = document.createElement('canvas');
  const originalContext = originalCanvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  const editedContext = editedCanvas.getContext('2d', { colorSpace: 'srgb' });
  const state = {
    source: null,
    fingerprint: '',
    rules: [],
    preserve: true,
    detected: [],
    tool: null,
    brushErase: false,
    view: 'edited',
    variants: [],
    variantName: '',
    pendingVariant: null,
  };
  let loadId = 0;
  let lastDiscoveryId;
  let previewTimer, previewRevision = 0, previewBusy = false, previewPending = false, previewProcessor;
  let stroke = null, pointerId = null, overlayFrame;

  function settings() {
    return { rules: structuredClone(state.rules), preserve: state.preserve };
  }
  function updateStatus(text, values) { setMessage($('recolor-status'), text, values); }
  function hint(text) { setMessage($('recolor-image-hint'), text); }
  function hasChanges() { return state.rules.some(rule => rule.source !== rule.target); }
  function updateActions() {
    $('recolor-save-variant').disabled = !hasChanges();
    $('recolor-export').disabled = !hasChanges();
    $('recolor-reset').disabled = state.rules.length === 0;
  }

  function setView(view) {
    state.view = view;
    renderTools();
    drawDisplay();
  }

  function drawDisplay() {
    if (!state.source) return;
    const mini = $('recolor-mini-canvas');
    const miniScale = Math.min(1, 200 / editedCanvas.width, 120 / editedCanvas.height);
    mini.width = Math.max(1, Math.round(editedCanvas.width * miniScale));
    mini.height = Math.max(1, Math.round(editedCanvas.height * miniScale));
    mini.getContext('2d').drawImage(editedCanvas, 0, 0, mini.width, mini.height);
    const ctx = preview.getContext('2d', { colorSpace: 'srgb' });
    ctx.clearRect(0, 0, preview.width, preview.height);
    const view = state.tool?.type === 'pick' ? 'original' : state.tool?.type === 'mask' ? 'edited' : state.view;
    if (view === 'original') ctx.drawImage(originalCanvas, 0, 0);
    else if (view === 'edited') ctx.drawImage(editedCanvas, 0, 0);
    else {
      const split = Math.round(preview.width * Number($('recolor-split').value) / 100);
      ctx.drawImage(editedCanvas, 0, 0);
      if (split) {
        ctx.clearRect(0, 0, split, preview.height);
        ctx.drawImage(originalCanvas, 0, 0, split, preview.height, 0, 0, split, preview.height);
      }
      if (split && split < preview.width) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(split - 1, 0, Math.max(2, preview.width / 350), preview.height);
      }
    }
  }

  function drawOverlay() {
    cancelAnimationFrame(overlayFrame);
    if (state.tool?.type !== 'mask' || !state.source) { maskOverlay.hidden = true; return; }
    const ctx = maskOverlay.getContext('2d');
    const strokes = stroke ? [...state.tool.rule.mask, stroke] : state.tool.rule.mask;
    drawMask(ctx, strokes || [], preview.width, preview.height);
    ctx.save();
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#75D8FF';
    ctx.fillRect(0, 0, maskOverlay.width, maskOverlay.height);
    ctx.restore();
    maskOverlay.hidden = false;
  }

  function renderTools() {
    const tool = state.tool;
    wrapper.classList.toggle('interactive', Boolean(tool));
    $('recolor-mini-preview').hidden = Boolean(tool);
    $('recolor-mask-tools').hidden = tool?.type !== 'mask';
    $('recolor-pick-tools').hidden = tool?.type !== 'pick';
    $('recolor-split-control').hidden = Boolean(tool) || state.view !== 'split';
    $('recolor-original-label').hidden = Boolean(tool) || state.view !== 'split' || Number($('recolor-split').value) < 15;
    $('recolor-edited-label').hidden = Boolean(tool) || state.view !== 'split' || Number($('recolor-split').value) > 85;
    for (const control of document.querySelectorAll('[data-recolor-view]')) {
      const active = control.dataset.recolorView === state.view;
      control.classList.toggle('selected', active);
      control.setAttribute('aria-pressed', String(active));
      control.disabled = Boolean(tool);
    }
    $('recolor-brush').setAttribute('aria-pressed', String(!state.brushErase));
    $('recolor-eraser').setAttribute('aria-pressed', String(state.brushErase));
    $('recolor-mask-undo').disabled = !tool?.rule.mask?.length;
    $('recolor-mask-clear').disabled = !tool?.rule.mask?.length;
    drawOverlay();
  }

  function finishTool() {
    if (stroke && state.tool?.type === 'mask') state.tool.rule.mask.push(stroke);
    stroke = null;
    pointerId = null;
    state.tool = null;
    renderTools();
    drawDisplay();
  }

  function startTool(type, rule) {
    finishTool();
    state.tool = { type, rule };
    if (type === 'mask') {
      rule.mask ??= [];
      state.brushErase = false;
      schedulePreview();
    }
    renderRules();
    renderTools();
    drawDisplay();
    wrapper.scrollIntoView({ block: 'center', behavior: 'instant' });
  }

  function coordinate(event) {
    const bounds = preview.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
    };
  }

  function pickPixel(position) {
    const sample = document.createElement('canvas');
    sample.width = sample.height = 1;
    const ctx = sample.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    const x = Math.min(state.source.naturalWidth - 1, Math.floor(position.x * state.source.naturalWidth));
    const y = Math.min(state.source.naturalHeight - 1, Math.floor(position.y * state.source.naturalHeight));
    ctx.drawImage(state.source, x, y, 1, 1, 0, 0, 1, 1);
    const rgb = ctx.getImageData(0, 0, 1, 1).data;
    if (!rgb[3]) return null;
    return rgbToHex(Array.from(rgb.slice(0, 3)));
  }

  wrapper.addEventListener('pointerdown', event => {
    if (!state.tool || !event.isPrimary) return;
    const point = coordinate(event);
    event.preventDefault();
    if (state.tool.type === 'pick') {
      const rule = state.tool.rule;
      const value = pickPixel(point);
      if (!value) { showToast('Diese Stelle ist transparent.'); return; }
      const unchanged = rule.source === rule.target;
      rule.source = value;
      if (unchanged) rule.target = value;
      finishTool();
      renderRules();
      renderDetected();
      schedulePreview();
      showToast('Originalfarbe übernommen');
      return;
    }
    pointerId = event.pointerId;
    wrapper.setPointerCapture(pointerId);
    stroke = { erase: state.brushErase, size: Number($('recolor-brush-size').value) / 100, points: [point] };
    drawOverlay();
  });
  wrapper.addEventListener('pointermove', event => {
    if (!stroke || event.pointerId !== pointerId) return;
    const point = coordinate(event);
    const last = stroke.points.at(-1);
    if (Math.hypot(point.x - last.x, point.y - last.y) < 0.001) return;
    stroke.points.push(point);
    cancelAnimationFrame(overlayFrame);
    overlayFrame = requestAnimationFrame(drawOverlay);
  });
  function endStroke(event) {
    if (!stroke || event.pointerId !== pointerId || state.tool?.type !== 'mask') return;
    state.tool.rule.mask.push(stroke);
    stroke = null;
    pointerId = null;
    renderTools();
    schedulePreview();
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) wrapper.addEventListener(name, endStroke);
  $('recolor-brush').addEventListener('click', () => { state.brushErase = false; renderTools(); });
  $('recolor-eraser').addEventListener('click', () => { state.brushErase = true; renderTools(); });
  $('recolor-brush-size').addEventListener('input', () => {
    $('recolor-brush-value').value = `${$('recolor-brush-size').value} %`;
  });
  $('recolor-mask-undo').addEventListener('click', () => {
    state.tool?.rule.mask?.pop();
    renderTools();
    schedulePreview();
  });
  $('recolor-mask-clear').addEventListener('click', () => {
    if (state.tool?.type !== 'mask') return;
    state.tool.rule.mask = [];
    renderTools();
    schedulePreview();
  });
  $('recolor-mask-done').addEventListener('click', () => {
    finishTool();
    renderRules();
    schedulePreview();
  });
  $('recolor-pick-cancel').addEventListener('click', () => { finishTool(); renderRules(); });
  for (const control of document.querySelectorAll('[data-recolor-view]')) {
    control.addEventListener('click', () => setView(control.dataset.recolorView));
  }
  $('recolor-split').addEventListener('input', () => { renderTools(); drawDisplay(); });
  $('recolor-show-image').addEventListener('click', () => wrapper.scrollIntoView({ block: 'center', behavior: 'instant' }));

  function schedulePreview() {
    if (!state.source) return;
    previewRevision++;
    updateActions();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, 90);
  }

  async function renderPreview() {
    if (!state.source) return;
    if (previewBusy) { previewPending = true; return; }
    const revision = previewRevision;
    const width = originalCanvas.width, height = originalCanvas.height;
    const snapshot = settings();
    previewBusy = true;
    previewPending = false;
    updateStatus('Vorschau …');
    try {
      const process = () => {
        const pixels = originalContext.getImageData(0, 0, width, height).data;
        const masks = rasterMasks(snapshot.rules, width, height);
        previewProcessor ??= new PixelProcessor();
        return previewProcessor.process(pixels, snapshot, masks);
      };
      let result;
      try { result = await process(); }
      catch (error) {
        if (revision !== previewRevision || error.name === 'AbortError') return;
        // If a browser cannot start a background worker, its processor falls
        // back to the same local algorithm on the main thread.
        result = await process();
      }
      if (revision !== previewRevision || !state.source) return;
      editedContext.putImageData(new ImageData(result, width, height), 0, 0);
      drawDisplay();
      const applied = snapshot.rules.filter(rule => rule.source !== rule.target).length;
      if (applied) updateStatus(applied === 1 ? '{count} Farbe' : '{count} Farben', { count: applied });
      else updateStatus('Bereit');
    } catch (error) {
      if (revision === previewRevision && state.source && error.name !== 'AbortError') {
        console.error('Umfärbung fehlgeschlagen:', error);
        updateStatus('Fehler');
        hint('Vorschau konnte nicht erstellt werden. Ändere die Einstellungen, um es erneut zu versuchen.');
      }
    } finally {
      previewBusy = false;
      if (state.source && (previewPending || revision !== previewRevision)) {
        previewPending = false;
        clearTimeout(previewTimer);
        previewTimer = setTimeout(renderPreview, 0);
      }
    }
  }

  function colorField(rule, property, label, index) {
    const field = el('div', 'recolor-color-field');
    const title = el('span', '', t(label));
    const color = el('input');
    color.type = 'color';
    color.value = rule[property].toLowerCase();
    color.setAttribute('aria-label', t('{label} {number} – Farbwähler', { label: t(label), number: index + 1 }));
    color.dataset.ruleColor = property;
    const hex = el('input');
    hex.type = 'text';
    hex.maxLength = 7;
    hex.value = rule[property];
    hex.autocapitalize = 'characters';
    hex.spellcheck = false;
    hex.setAttribute('aria-label', t('{label} {number} – HEX', { label: t(label), number: index + 1 }));
    hex.dataset.ruleHex = property;
    function apply(value) {
      const normalized = normalizeHex(value);
      if (!normalized) return false;
      rule[property] = normalized;
      color.value = normalized.toLowerCase();
      renderDetected();
      schedulePreview();
      return true;
    }
    color.addEventListener('input', () => { if (apply(color.value)) hex.value = rule[property]; });
    color.addEventListener('change', () => { if (apply(color.value)) hex.value = rule[property]; });
    hex.addEventListener('input', () => {
      // A three-digit value is expanded only on commit, so typing a six-digit
      // HEX value is uninterrupted.
      if (/^#?[\da-f]{6}$/i.test(hex.value.trim())) apply(hex.value);
    });
    hex.addEventListener('change', () => {
      if (!apply(hex.value)) showToast('Bitte einen gültigen HEX-Farbcode eingeben.');
      hex.value = rule[property];
    });
    hex.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); hex.blur(); } });
    field.append(title, color, hex);
    return field;
  }

  function renderRules() {
    const list = $('recolor-rules');
    list.replaceChildren();
    state.rules.forEach((rule, index) => {
      const card = el('article', 'recolor-rule');
      card.classList.toggle('active', state.tool?.rule === rule);
      const heading = el('div', 'recolor-rule-heading');
      const remove = button('Entfernen', 'text-button');
      remove.setAttribute('aria-label', t('Farbe {number} entfernen', { number: index + 1 }));
      remove.addEventListener('click', () => {
        if (state.tool?.rule === rule) finishTool();
        state.rules.splice(index, 1);
        renderRules();
        renderDetected();
        schedulePreview();
      });
      heading.append(el('strong', '', t('Farbe {number}', { number: index + 1 })), remove);
      const fields = el('div', 'recolor-rule-colors');
      fields.append(colorField(rule, 'source', 'Original', index), el('span', 'recolor-rule-arrow', '→'), colorField(rule, 'target', 'Neu', index));
      const tolerance = el('input');
      tolerance.type = 'range';
      tolerance.min = '0';
      tolerance.max = '100';
      tolerance.value = String(rule.tolerance);
      tolerance.setAttribute('aria-label', t('Farbtoleranz {number}', { number: index + 1 }));
      const value = el('output', '', `${rule.tolerance} %`);
      const label = el('label', 'recolor-range-label', t('Farbtoleranz'));
      label.append(value);
      tolerance.id = `recolor-tolerance-${index}`;
      label.htmlFor = tolerance.id;
      tolerance.addEventListener('input', () => {
        rule.tolerance = Number(tolerance.value);
        value.value = `${rule.tolerance} %`;
        schedulePreview();
      });
      const actions = el('div', 'recolor-rule-actions');
      const pick = button('Pipette');
      pick.setAttribute('aria-label', t('Originalfarbe {number} aus dem Bild wählen', { number: index + 1 }));
      pick.addEventListener('click', () => startTool('pick', rule));
      const mask = button(rule.mask === null ? 'Bereich markieren' : 'Bereich bearbeiten');
      mask.addEventListener('click', () => startTool('mask', rule));
      actions.append(pick, mask);
      if (rule.mask !== null) {
        const full = button('Ganzes Bild');
        full.addEventListener('click', () => {
          if (state.tool?.rule === rule) finishTool();
          rule.mask = null;
          renderRules();
          schedulePreview();
        });
        actions.append(full);
      }
      card.append(heading, fields, label, tolerance, actions);
      list.append(card);
    });
    $('recolor-no-rules').hidden = state.rules.length > 0;
    $('recolor-add-custom').disabled = state.rules.length >= MAX_RULES;
    $('recolor-preserve').checked = state.preserve;
    updateActions();
  }

  function addRule(hex) {
    if (state.rules.length >= MAX_RULES) { showToast('Maximal 12 Farbaustausche möglich.'); return; }
    const rule = newRule(hex);
    state.rules.push(rule);
    renderRules();
    renderDetected();
    schedulePreview();
    return rule;
  }

  function renderDetected() {
    const area = $('recolor-detected');
    area.replaceChildren();
    area.hidden = !state.detected.length;
    for (const rgb of state.detected) {
      const hex = rgbToHex(rgb);
      const active = state.rules.some(rule => rule.source === hex);
      const control = button(active ? '✓' : '+', 'recolor-detected-color');
      control.title = t(active ? '{hex} bearbeiten' : '{hex} ersetzen', { hex });
      control.setAttribute('aria-label', control.title);
      control.style.backgroundColor = hex;
      control.style.color = contrastText(rgb);
      control.addEventListener('click', () => {
        const index = state.rules.findIndex(rule => rule.source === hex);
        if (index >= 0) {
          listRule(index)?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
          return;
        }
        addRule(hex);
      });
      area.append(control);
    }
  }
  function listRule(index) { return $('recolor-rules').children[index]; }
  $('recolor-add-custom').addEventListener('click', () => {
    const used = new Set(state.rules.map(rule => rule.source));
    const hex = state.detected.map(rgbToHex).find(color => !used.has(color)) || '#808080';
    const rule = addRule(hex);
    if (rule) startTool('pick', rule);
  });
  $('recolor-preserve').addEventListener('change', () => {
    state.preserve = $('recolor-preserve').checked;
    schedulePreview();
  });
  $('recolor-reset').addEventListener('click', () => {
    finishTool();
    state.rules = [];
    state.preserve = true;
    state.variantName = '';
    renderRules();
    renderDetected();
    schedulePreview();
  });

  function releaseImage() {
    previewRevision++;
    clearTimeout(previewTimer);
    previewProcessor?.dispose();
    previewProcessor = undefined;
    finishTool();
    // Drop our reference; Discover may still use the same original image.
    state.source = null;
    state.fingerprint = '';
    state.rules = [];
    state.preserve = true;
    state.variantName = '';
    state.detected = [];
    for (const canvas of [preview, maskOverlay, originalCanvas, editedCanvas, $('recolor-mini-canvas')]) canvas.width = canvas.height = 1;
  }
  function renderSource() {
    const hasSource = Boolean(state.source);
    $('recolor-empty-photo').hidden = hasSource;
    $('recolor-empty-hint').hidden = hasSource;
    $('recolor-clear').hidden = !hasSource;
    $('recolor-reset').hidden = !hasSource;
    $('recolor-stage').classList.toggle('empty', !hasSource);
    wrapper.hidden = !hasSource;
    $('recolor-image-tools').hidden = !hasSource;
    $('recolor-settings-empty').hidden = hasSource;
    $('recolor-settings').hidden = !hasSource;
    if (hasSource) $('recolor-resolution').textContent = `${state.source.naturalWidth} × ${state.source.naturalHeight} px`;
    renderRules();
    renderDetected();
    renderTools();
    renderVariants();
  }
  function clearImage() {
    loadId++;
    releaseImage();
    $('recolor-loading').hidden = true;
    setMessage($('recolor-empty-hint'), 'Das Original bleibt unverändert auf deinem Gerät.');
    updateStatus('Bereit');
    renderSource();
  }
  $('recolor-clear').addEventListener('click', clearImage);

  function sampleSource(source, maxSize) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, maxSize / Math.max(source.naturalWidth, source.naturalHeight));
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    canvas.width = canvas.height = 1;
    return pixels;
  }

  async function fingerprint(source, pixels) {
    const dimensions = `${source.naturalWidth}x${source.naturalHeight}`;
    if (crypto.subtle) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
      return dimensions + '-' + [...digest].map(value => value.toString(16).padStart(2, '0')).join('');
    }
    let hash = 2166136261;
    for (const value of pixels) hash = Math.imul(hash ^ value, 16777619);
    return dimensions + '-' + (hash >>> 0).toString(16);
  }

  async function loadImage(file, sharedSource = null) {
    if (!file && !sharedSource) return;
    const id = ++loadId;
    const requestedVariant = state.pendingVariant;
    state.pendingVariant = null;
    $('recolor-loading').hidden = false;
    try {
      const source = sharedSource || await decodeImage(file);
      if (id !== loadId) { if (!sharedSource) source.removeAttribute('src'); return; }
      const pixels = sampleSource(source, 256);
      const identity = await fingerprint(source, pixels);
      if (id !== loadId) { if (!sharedSource) source.removeAttribute('src'); return; }
      if (sharedSource && state.source && identity === state.fingerprint) return;
      releaseImage();
      state.source = source;
      state.fingerprint = identity;
      state.detected = extractColors(pixels, 6).map(color => color.rgb);
      state.view = 'edited';
      const scale = Math.min(1, 900 / Math.max(source.naturalWidth, source.naturalHeight));
      const width = Math.max(1, Math.round(source.naturalWidth * scale));
      const height = Math.max(1, Math.round(source.naturalHeight * scale));
      for (const canvas of [preview, originalCanvas, editedCanvas, maskOverlay]) { canvas.width = width; canvas.height = height; }
      originalContext.drawImage(source, 0, 0, width, height);
      editedContext.drawImage(originalCanvas, 0, 0);
      hint('Wähle die Originalfarbe und passe die Zielfarbe an.');
      updateStatus('Bereit');
      renderSource();
      drawDisplay();
      if (requestedVariant) applyVariant(requestedVariant);
    } catch (error) {
      if (id === loadId) {
        console.error('Bild konnte nicht geöffnet werden:', error);
        if (state.source) hint('Das neue Bild konnte nicht geöffnet werden.');
        else setMessage($('recolor-empty-hint'), 'Das Bild konnte nicht geöffnet werden. Bitte wähle ein unterstütztes Bildformat.');
      }
    } finally {
      if (id === loadId) $('recolor-loading').hidden = true;
    }
  }
  function chooseFile() { state.pendingVariant = null; fileInput.click(); }
  $('recolor-choose').addEventListener('click', chooseFile);
  $('recolor-empty-photo').addEventListener('click', chooseFile);
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    loadImage(file);
  });

  function variantSnapshot(name) {
    return {
      id: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name, created: Date.now(), fingerprint: state.fingerprint,
      width: state.source.naturalWidth, height: state.source.naturalHeight,
      settings: settings(),
    };
  }
  $('recolor-save-variant').addEventListener('click', () => {
    if (!state.source || !hasChanges()) return;
    finishTool();
    renderRules();
    const variant = variantSnapshot(state.variantName ? t('{name} Kopie', { name: state.variantName }).slice(0, 60) : t('Meine Variante'));
    nameDialog('Variante speichern', variant.name, async name => {
      await putVariant({ ...variant, name });
      if (state.fingerprint === variant.fingerprint) state.variantName = name;
      await refreshVariants();
      showToast('Variante gespeichert');
    });
  });

  function useVariant(variant) {
    finishTool();
    state.rules = structuredClone(variant.settings.rules);
    state.preserve = variant.settings.preserve;
    state.variantName = variant.name;
    setView('edited');
    renderRules();
    renderDetected();
    schedulePreview();
    $('recolor-heading').scrollIntoView({ block: 'start', behavior: 'instant' });
    showToast('Variante geladen');
  }
  function applyVariant(variant) {
    if (!state.source) {
      state.pendingVariant = variant;
      showToast('Wähle das passende Originalbild.');
      fileInput.click();
      return;
    }
    if (variant.fingerprint === state.fingerprint) { useVariant(variant); return; }
    const content = el('div');
    content.append(el('p', '', t('Diese Variante gehört zu einem anderen Originalbild. Möchtest du ihre Farbeinstellungen auf das aktuelle Bild anwenden?')));
    const actions = el('div', 'modal-buttons');
    const replace = button('Original wählen', 'button secondary');
    replace.addEventListener('click', () => {
      closeModal();
      state.pendingVariant = variant;
      fileInput.click();
    });
    const apply = button('Anwenden', 'button primary');
    apply.addEventListener('click', () => { closeModal(); useVariant(variant); });
    actions.append(replace, apply);
    content.append(actions);
    openModal(variant.name, content);
  }

  function variantMenu(variant) {
    const content = el('div', 'theme-options');
    const rename = button('Umbenennen', 'button secondary');
    rename.addEventListener('click', () => nameDialog('Variante umbenennen', variant.name, async name => {
      await putVariant({ ...variant, name });
      await refreshVariants();
      showToast('Variante umbenannt');
    }));
    const remove = button('Löschen', 'button secondary');
    remove.addEventListener('click', () => {
      const confirmation = el('div');
      confirmation.append(el('p', '', t('«{name}» aus den gespeicherten Varianten entfernen?', { name: variant.name })));
      const actions = el('div', 'modal-buttons');
      const cancel = button('Abbrechen', 'button secondary');
      cancel.addEventListener('click', closeModal);
      const confirm = button('Löschen', 'button primary');
      confirm.addEventListener('click', async () => {
        try {
          await deleteVariant(variant.id);
          closeModal();
          await refreshVariants();
          showToast('Variante gelöscht');
        } catch { showToast('Variante konnte nicht gelöscht werden.'); }
      });
      actions.append(cancel, confirm);
      confirmation.append(actions);
      openModal(t('Variante löschen?'), confirmation);
    });
    content.append(rename, remove);
    openModal(variant.name, content);
  }

  function renderVariants() {
    const grid = $('recolor-variant-grid');
    grid.replaceChildren();
    $('recolor-variants-empty').hidden = state.variants.length > 0;
    $('recolor-variant-count').textContent = String(state.variants.length);
    for (const variant of state.variants) {
      const card = el('article', 'library-card recolor-variant-card');
      const colors = el('div', 'recolor-variant-colors');
      for (const property of ['source', 'target']) {
        const row = el('div');
        for (const rule of variant.settings.rules) {
          const color = el('i');
          color.style.backgroundColor = rule[property];
          row.append(color);
        }
        colors.append(row);
      }
      const count = variant.settings.rules.filter(rule => rule.source !== rule.target).length;
      const meta = `${count === 1 ? t('Ein Farbwechsel') : t('{count} Farbwechsel', { count })} · ${variant.width} × ${variant.height}`;
      const actions = el('div', 'card-actions');
      const apply = button(state.source ? 'Anwenden' : 'Original wählen');
      apply.addEventListener('click', () => applyVariant(variant));
      const menu = button('⋯');
      menu.setAttribute('aria-label', t('Weitere Aktionen für {name}', { name: variant.name }));
      menu.addEventListener('click', () => variantMenu(variant));
      actions.append(apply, menu);
      card.append(colors, el('h3', 'card-title', variant.name), el('p', 'card-meta', meta), actions);
      grid.append(card);
    }
  }
  async function refreshVariants() {
    try { state.variants = await listVariants(); renderVariants(); }
    catch (error) { console.error('Varianten konnten nicht geladen werden:', error); }
  }

  $('recolor-export').addEventListener('click', async () => {
    if (!state.source || !hasChanges()) return;
    finishTool();
    renderRules();
    const snapshot = settings();
    const source = state.source;
    const name = state.variantName || t('Chroma-Variante');
    const content = el('div');
    const description = el('p', '', t('Das umgefärbte Bild wird als PNG in Originalauflösung erstellt.'));
    const meta = el('p', 'recolor-export-details', t('{width} × {height} Pixel · PNG', { width: source.naturalWidth, height: source.naturalHeight }));
    const progress = el('progress', 'recolor-export-progress');
    progress.max = 1;
    progress.value = 0;
    progress.setAttribute('aria-label', t('Bildexport'));
    const status = el('p', 'recolor-export-details', t('Bild wird lokal verarbeitet …'));
    const actions = el('div', 'modal-buttons');
    const cancel = button('Abbrechen', 'button secondary');
    const download = button('Datei sichern', 'button secondary');
    const share = button('Teilen', 'button primary');
    download.hidden = share.hidden = true;
    actions.append(cancel, download, share);
    content.append(description, meta, progress, status, actions);
    const abort = new AbortController();
    const modal = $('modal');
    const stop = () => {
      if (modal.open && content.isConnected) return;
      abort.abort();
      content.replaceChildren();
      modal.removeEventListener('close', stop);
    };
    modal.addEventListener('close', stop);
    cancel.addEventListener('click', () => { abort.abort(); closeModal(); });
    openModal(t('Bild exportieren'), content);
    try {
      const file = await exportRecoloredImage(source, snapshot, name, fraction => {
        progress.value = fraction;
        status.textContent = t('Bild wird lokal verarbeitet … {percent} %', { percent: Math.round(fraction * 100) });
      }, abort.signal);
      if (abort.signal.aborted || !content.isConnected) return;
      progress.value = 1;
      status.textContent = t('{size} MB · Bereit', { size: (file.size / 1024 / 1024).toFixed(1) });
      cancel.hidden = true;
      download.hidden = false;
      try { share.hidden = !navigator.canShare?.({ files: [file] }); }
      catch { share.hidden = true; }
      download.addEventListener('click', () => { downloadFile(file); closeModal(); });
      share.addEventListener('click', async () => {
        try { await navigator.share({ files: [file] }); closeModal(); }
        catch (error) { if (error.name !== 'AbortError') showToast('Teilen fehlgeschlagen. Du kannst die Datei sichern.'); }
      });
    } catch (error) {
      if (!abort.signal.aborted && content.isConnected) {
        console.error('Bildexport fehlgeschlagen:', error);
        status.textContent = t('Der Export konnte nicht abgeschlossen werden. Bitte versuche es erneut.');
        status.classList.add('error-text');
        cancel.textContent = t('Schliessen');
      }
    }
  });

  renderSource();
  return {
    activate() { refreshVariants(); },
    syncDiscovery(source, discoveryId) {
      if (lastDiscoveryId === discoveryId) return;
      lastDiscoveryId = discoveryId;
      if (state.source === source) return;
      state.pendingVariant = null;
      loadImage(null, source);
    },
    languageChanged() { renderRules(); renderDetected(); renderVariants(); },
    deactivate() {
      finishTool();
      renderRules();
      schedulePreview();
    },
  };
}
