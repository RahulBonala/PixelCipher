import {
  DECODE_KEY_ERROR, embedMessage, extractMessage, generateKey, KEY_LENGTH_ERROR, MAX_KEY_LENGTH, messageBytes,
  SteganographyError, validDecodeKey, validRecoveryKey,
} from './steganography.js';
import { encodedFilename, MAX_IMAGE_PIXELS, readImage, writePng } from './images.js';
import { pixelateInSlices, tileSize } from './pixelate.js';
import {
  cancelEffects, decodeEffect, encodeEffect, prefersReducedMotion, revealText, wait, yieldTask, yieldToPaint,
} from './effects.js';
import { createLatestGate } from './requests.js';

const select = (id) => document.getElementById(id);
const tabs = [...document.querySelectorAll('[role="tab"]')];
const number = new Intl.NumberFormat('en');
const samplePath = '/assets/atlantic-light.jpg';
const fileTypes = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
const panel = select('work-panel');
const workspace = select('workspace');
const form = select('work-form');
const controls = select('form-controls');
const message = select('message');
const keyInput = select('recovery-key');
const imageInput = select('image-input');
const dropZone = select('drop-zone');
const preview = select('preview-image');
const action = select('run-action');
const errorNotice = select('form-error');
const liveStatus = select('live-status');
const stage = select('stage');
const imageWindow = select('image-window');
const stageList = select('decode-stages');
const stageItems = [...document.querySelectorAll('#decode-stages li')];
const STAGES = ['read', 'derive', 'decrypt', 'done'];
const PASTE_FALLBACK = 'Clipboard access is unavailable. Paste into the key field with Ctrl+V or ⌘V, or type the key.';
const PASTE_EMPTY = 'The clipboard is empty. Copy the recovery key, then paste or type it here.';
// Each Paste key click is a request; only the latest may touch the field, focus, or feedback.
const pasteRequests = createLatestGate();
let pasteTimer = 0;
function invalidatePaste() {
  pasteRequests.invalidate();
  window.clearTimeout(pasteTimer);
}
const copyTimers = new WeakMap();
const isEncode = () => activeMode === 'encode';
message.maxLength = Math.floor(MAX_IMAGE_PIXELS * 3 / 8);

function createState() {
  return {
    image: null, key: '', showKey: false, keyNote: '', error: '', invalid: null, result: null,
    loading: false, working: false, stage: '', request: 0,
  };
}

const states = { encode: createState(), decode: createState() };
let activeMode = 'encode';
let dragDepth = 0;
const dropTargets = [dropZone, stage];
let sampleFile;
let sampleUrl;
const current = () => states[activeMode];

function formatBytes(bytes) {
  if (bytes < 1000) return `${number.format(bytes)} ${bytes === 1 ? 'byte' : 'bytes'}`;
  return `${number.format(Math.floor(bytes / 100) / 10)} kB`;
}

function renderKey() {
  const state = current();
  keyInput.type = state.showKey ? 'text' : 'password';
  select('toggle-key').setAttribute('aria-label', state.showKey ? 'Hide key' : 'Show key');
  select('toggle-key').classList.toggle('key-visible', state.showKey);
}

function renderError() {
  const state = current();
  errorNotice.hidden = !state.error;
  errorNotice.textContent = state.error;
  for (const input of [dropZone, message, keyInput]) {
    if (input === state.invalid) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-errormessage', 'form-error');
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-errormessage');
    }
  }
}

function render() {
  const encode = isEncode();
  const state = current();
  const { image, result } = state;
  const size = messageBytes(message.value);
  const overCapacity = encode && Boolean(image) && size > image.capacity;
  const count = select('byte-count');
  count.textContent = `${number.format(size)} ${size === 1 ? 'byte' : 'bytes'}`;
  count.classList.toggle('over-capacity', overCapacity);

  select('form-title').textContent = encode ? 'Hide a message' : 'Reveal a message';
  select('panel-intro').textContent = encode
    ? 'Encrypted with your key. Nothing leaves this browser.'
    : 'Open the PNG you received and enter its key.';
  const meter = select('capacity-meter');
  meter.style.setProperty('--fill', image ? String(Math.min(1, size / Math.max(1, image.capacity))) : '0');
  meter.classList.toggle('over-capacity', overCapacity);
  select('message-field').hidden = !encode;
  select('generate-key').hidden = !encode;
  select('paste-key').hidden = encode;
  select('use-sample').hidden = !encode || Boolean(image?.sample) || state.loading;

  keyInput.placeholder = encode ? 'Enter a key or generate one' : 'Paste or type the original key';
  select('key-help').textContent = state.keyNote || (encode
    ? 'At least 16 characters. Share it separately from the PNG.'
    : 'Use the exact key that encoded this PNG.');
  select('key-help').classList.toggle('attention', Boolean(state.keyNote));

  controls.disabled = state.working;
  action.disabled = state.loading || state.working;
  action.setAttribute('aria-busy', String(state.working));
  select('action-label').textContent = encode
    ? (state.working ? 'Encoding…' : 'Encode message')
    : (state.working ? 'Decoding…' : 'Decode message');

  const imageUrl = encode && result ? result.url : image?.url;
  // While an image is opening, keep whatever is already shown instead of flashing the empty state.
  preview.hidden = !imageUrl && !state.loading;
  if (imageUrl && preview.getAttribute('src') !== imageUrl) preview.src = imageUrl;
  if (!imageUrl && !state.loading) preview.removeAttribute('src');
  preview.alt = encode && result ? 'Encoded, pixelated image'
    : image?.sample ? 'A lighthouse on a rocky Atlantic coast at dusk' : 'Selected image';
  select('empty-preview').hidden = Boolean(image) || state.loading;
  select('empty-preview').textContent = encode ? 'Drop an image here or choose one' : 'Drop an encoded PNG here or choose one';

  const shown = encode && result && !state.working ? { ...image, name: result.name, format: 'PNG' } : image;
  select('file-name').textContent = state.loading ? 'Opening image…'
    : shown ? shown.name : encode ? 'Choose image' : 'Choose encoded PNG';
  select('file-info').textContent = state.loading ? 'Reading pixels'
    : shown ? `${shown.width} × ${shown.height} px, ${shown.format}`
      : encode ? 'PNG, JPEG, or WebP up to 16 MB' : 'PNG up to 52 MB';
  select('file-action').textContent = image ? 'Change' : 'Browse';
  select('capacity-value').textContent = image ? formatBytes(image.capacity) : '—';
  select('capacity-value').title = image ? `${number.format(image.capacity)} bytes` : '';

  select('encode-result').hidden = !encode || !result || state.working;
  // Once the PNG exists, downloading it is the next step, so the encode button steps back.
  workspace.dataset.done = String(Boolean(encode && result && !state.working));
  // The image frame takes the picture's own proportions, so the label and shadow sit on the image.
  imageWindow.style.setProperty('--ar', image ? String(image.width / image.height) : '1.5');
  const tag = select('stage-tag');
  tag.hidden = !encode || !image || state.loading || state.working;
  tag.textContent = result ? 'Encoded PNG' : 'Original';
  select('decode-result').hidden = encode || !result;
  select('decode-stages').hidden = encode || !state.stage;
  const reached = STAGES.indexOf(state.stage);
  for (const item of stageItems) {
    const index = STAGES.indexOf(item.dataset.stage);
    item.dataset.state = index < reached ? 'done' : index === reached ? 'active' : 'pending';
  }
  const download = select('download-png');
  if (encode && result) {
    download.href = result.url;
    download.download = result.name;
  } else {
    download.removeAttribute('href');
    download.removeAttribute('download');
  }
  select('decoded-message').value = encode ? '' : (result?.message ?? '');
  renderKey();
  renderError();
}

function switchMode(mode) {
  cancelEffects();
  invalidatePaste();
  activeMode = mode;
  dragDepth = 0;
  for (const target of dropTargets) target.classList.remove('dragging');
  keyInput.value = current().key;
  imageInput.value = '';
  imageInput.accept = isEncode() ? fileTypes : 'image/png,.png';
  for (const tab of tabs) {
    const selected = tab.id === `tab-${mode}`;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  panel.setAttribute('aria-labelledby', `tab-${mode}`);
  liveStatus.textContent = '';
  render();
}

function discardResult(state) {
  if (state.result?.url) URL.revokeObjectURL(state.result.url);
  state.result = null;
}

function clearError(state) {
  state.error = '';
  state.invalid = null;
}

function changeInput() {
  const state = current();
  clearError(state);
  discardResult(state);
  render();
}

function fail(state, text, field = null, focus = false) {
  state.error = text;
  state.invalid = field;
  if (state === current()) {
    render();
    if (focus) field?.focus();
  }
}

async function setImage(mode, getFile, sample = false) {
  const state = states[mode];
  if (state.working) return false;
  const request = ++state.request;
  if (state === current()) cancelEffects();
  clearError(state);
  state.loading = true;
  if (state === current()) render();

  try {
    const file = await getFile();
    const { preview: previewBlob, ...info } = await readImage(file, mode, !sample);
    if (request !== state.request) return false;
    if (sample && !sampleUrl) sampleUrl = URL.createObjectURL(file);
    const url = sample ? sampleUrl : URL.createObjectURL(previewBlob);
    const previous = state.image;
    state.image = { ...info, name: file.name, sample, url };
    if (previous && !previous.sample) URL.revokeObjectURL(previous.url);
    discardResult(state);
    if (state === current()) liveStatus.textContent = `${file.name} ready.`;
    return true;
  } catch (error) {
    if (request === state.request) fail(state, error.message, dropZone);
    return false;
  } finally {
    if (request === state.request) {
      state.loading = false;
      if (state === current()) render();
    }
  }
}

function useSample() {
  return setImage('encode', async () => {
    if (sampleFile) return sampleFile;
    const response = await fetch(samplePath);
    if (!response.ok) throw new Error('The sample image is unavailable. Choose a file instead.');
    sampleFile = new File([await response.blob()], 'atlantic-light.jpg', { type: 'image/jpeg' });
    return sampleFile;
  }, true);
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => switchMode(tab.id.slice(4)));
  tab.addEventListener('keydown', (event) => {
    const next = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (!Number.isInteger(next)) return;
    event.preventDefault();
    tabs[next].click();
    tabs[next].focus();
  });
}

select('use-sample').addEventListener('click', useSample);

dropZone.addEventListener('click', () => imageInput.click());
imageInput.addEventListener('change', () => {
  const file = imageInput.files[0];
  imageInput.value = '';
  if (file) void setImage(activeMode, () => file);
});

function isFileDrag(event) {
  return event.dataTransfer.types.includes('Files');
}

// The file button and the whole image stage accept dropped files.
for (const target of dropTargets) {
  target.addEventListener('dragenter', (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepth++;
    if (!current().working) target.classList.add('dragging');
  });
  target.addEventListener('dragover', (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = current().working ? 'none' : 'copy';
  });
  target.addEventListener('dragleave', (event) => {
    if (!isFileDrag(event)) return;
    dragDepth = Math.max(dragDepth - 1, 0);
    if (dragDepth === 0) target.classList.remove('dragging');
  });
  target.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    target.classList.remove('dragging');
    const file = event.dataTransfer.files[0];
    if (file) void setImage(activeMode, () => file);
  });
}
for (const event of ['dragover', 'drop']) {
  document.addEventListener(event, (dragEvent) => {
    if (isFileDrag(dragEvent)) dragEvent.preventDefault();
  });
}

message.addEventListener('input', changeInput);
keyInput.addEventListener('input', () => {
  // A manual edit wins over any clipboard read still in flight.
  invalidatePaste();
  current().key = keyInput.value;
  current().keyNote = '';
  changeInput();
});
select('toggle-key').addEventListener('click', () => {
  current().showKey = !current().showKey;
  renderKey();
});
select('generate-key').addEventListener('click', () => {
  const state = current();
  state.key = generateKey();
  state.showKey = true;
  keyInput.value = state.key;
  changeInput();
  liveStatus.textContent = 'A new recovery key was generated.';
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const encode = isEncode();
  const state = current();
  const { image } = state;
  const key = keyInput.value;
  state.key = key;
  const text = message.value;
  if (state.loading || state.working) return;
  // Starting work makes any pending paste stale.
  invalidatePaste();
  if (!image) return fail(state, encode ? 'Choose a cover image first.' : 'Choose an encoded PNG first.', dropZone, true);
  if (encode && !text.length) return fail(state, 'Enter a message to hide.', message, true);
  if (encode && messageBytes(text) > image.capacity) {
    return fail(state, 'The message is too large for this image. Shorten it or use a larger image.', message, true);
  }
  if (!(encode ? validRecoveryKey : validDecodeKey)(key)) {
    return fail(state, encode ? KEY_LENGTH_ERROR : DECODE_KEY_ERROR, keyInput, true);
  }

  discardResult(state);
  clearError(state);
  cancelEffects();
  const hadFocus = form.contains(document.activeElement);
  const tile = tileSize(image.width, image.height);
  state.working = true;
  state.stage = '';
  render();
  liveStatus.textContent = encode ? 'Encoding…' : 'Decoding…';
  try {
    if (encode) {
      // Validated above; animate while pixelating, encrypting, embedding and writing the PNG.
      const effect = encodeEffect(imageWindow, { source: preview, width: image.width, height: image.height, tile, before: stageList });
      try {
        const cover = await pixelateInSlices(image.data, image.width, image.height, tile, yieldTask);
        const pixels = await embedMessage(cover, text, key);
        const blob = await writePng(pixels, image.width, image.height);
        state.result = { blob, url: URL.createObjectURL(blob), name: encodedFilename(image.name), key };
        if (state === current()) {
          render();
          await preview.decode().catch(() => {});
        }
        await effect.settle();
      } catch (error) {
        effect.cancel();
        throw error;
      }
    } else {
      const effect = decodeEffect(imageWindow, { image: preview, width: image.width, height: image.height, tile, before: stageList });
      try {
        const message = await extractMessage(image.data, key, async (stage) => {
          state.stage = stage;
          if (state === current()) render();
          await yieldToPaint();
        });
        state.stage = 'done';
        if (state === current()) render();
        await wait(prefersReducedMotion() ? 0 : 220);
        await effect.success();
        state.result = { message };
      } catch (error) {
        effect.cancel();
        throw error;
      }
    }
  } catch (error) {
    fail(state, error.message || 'Something went wrong while processing the image.',
      error instanceof SteganographyError && /key is incorrect/.test(error.message) ? keyInput : null);
  } finally {
    state.working = false;
    state.stage = '';
    if (state === current()) {
      render();
      liveStatus.textContent = state.result ? (encode ? 'Message encoded.' : 'Message recovered.') : '';
      if (!encode && state.result) void revealText(select('decoded-message'));
      if (state.result && (hadFocus || document.activeElement === document.body)) {
        select(encode ? 'encoded-title' : 'decoded-title').focus();
      } else if (state.error && hadFocus && document.activeElement === document.body) {
        (state.invalid ?? action).focus();
      }
    }
  }
});

async function copyValue(value, button, field) {
  const state = current();
  try {
    await navigator.clipboard.writeText(value);
    if (state === current()) liveStatus.textContent = 'Copied to clipboard.';
    const original = button.id === 'copy-key' ? 'Copy key' : 'Copy message';
    window.clearTimeout(copyTimers.get(button));
    button.textContent = 'Copied';
    copyTimers.set(button, window.setTimeout(() => {
      button.textContent = original;
    }, 1600));
  } catch {
    if (state !== current()) return;
    if (field === keyInput) {
      state.showKey = true;
      renderKey();
    }
    field.focus();
    field.select();
    liveStatus.textContent = 'Text selected. Use your device’s copy command.';
  }
}

select('copy-key').addEventListener('click', (event) => {
  const state = current();
  if (state.result) void copyValue(state.result.key, event.currentTarget, keyInput);
});
select('copy-message').addEventListener('click', (event) => {
  const state = current();
  if (state.result) void copyValue(state.result.message, event.currentTarget, select('decoded-message'));
});
select('paste-key').addEventListener('click', async () => {
  const state = states.decode;
  if (activeMode !== 'decode' || state.working) return;
  window.clearTimeout(pasteTimer);
  const id = pasteRequests.begin();
  const isCurrent = () => pasteRequests.isCurrent(id) && activeMode === 'decode' && !state.working;
  const showFallback = (note) => {
    if (!isCurrent()) return;
    state.keyNote = note;
    render();
    keyInput.focus();
    liveStatus.textContent = note;
  };
  // Some browsers wait for the user to confirm a paste prompt: offer manual entry meanwhile.
  // The request stays current, so a later confirmation still fills the field unless the
  // user has typed, pasted again, left Decode, or started decoding.
  pasteTimer = window.setTimeout(() => showFallback(PASTE_FALLBACK), 1500);
  let text;
  try {
    if (!navigator.clipboard?.readText) throw new Error('Clipboard reading is unavailable.');
    text = await navigator.clipboard.readText();
  } catch {
    if (!isCurrent()) return;
    window.clearTimeout(pasteTimer);
    showFallback(PASTE_FALLBACK);
    return;
  }
  if (!isCurrent()) return;
  window.clearTimeout(pasteTimer);
  // Match a manual paste into a single-line field: drop line breaks, respect maxlength.
  text = text.replace(/[\r\n]+/g, '').slice(0, MAX_KEY_LENGTH);
  if (!text) {
    showFallback(PASTE_EMPTY);
    return;
  }
  pasteRequests.invalidate();
  state.key = text;
  keyInput.value = text;
  state.keyNote = '';
  changeInput();
  liveStatus.textContent = 'Recovery key pasted.';
});

select('try-decode').addEventListener('click', () => {
  const encoded = states.encode.result;
  if (!encoded || states.decode.working) return;
  discardResult(states.decode);
  clearError(states.decode);
  states.decode.key = '';
  states.decode.showKey = false;
  switchMode('decode');
  void setImage('decode', () => new File([encoded.blob], encoded.name, { type: 'image/png' }));
  keyInput.focus();
});

void useSample();
