import {
  DECODE_KEY_ERROR, embedMessage, extractMessage, generateKey, KEY_LENGTH_ERROR, MAX_KEY_LENGTH, messageBytes,
  SteganographyError, validDecodeKey, validRecoveryKey,
} from './steganography.js';
import { encodedFilename, MAX_IMAGE_PIXELS, readImage, writePng } from './images.js';
import {
  cancelEffects, decodeEffect, encodeEffect, prefersReducedMotion, revealImage, revealText, tileSize, wait, yieldToPaint,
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
    image: null, key: '', keyNote: '', error: '', invalid: null, result: null, concealedBytes: 0,
    loading: false, loadingShown: false, working: false, stage: '', request: 0,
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

// The recovery key is never shown: the field is always masked and has no reveal
// control. Copy is the only way to take the key out of the page.
const COPY_BLOCKED = 'Clipboard access is unavailable, so the key was not copied. Allow clipboard access and try again.';

// The error sits under the field it is about, or under the action when it concerns the whole form.
function placeError(field) {
  const anchor = field === message ? message.parentElement
    : field === keyInput ? keyInput.parentElement
      : field === dropZone ? dropZone : action;
  if (anchor.nextElementSibling !== errorNotice) anchor.after(errorNotice);
}

function renderError() {
  const state = current();
  placeError(state.invalid);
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
  // After encoding, the message is erased and only its size remains on screen.
  const concealed = encode && Boolean(result) && state.concealedBytes > 0;
  const size = concealed ? state.concealedBytes : messageBytes(message.value);
  const overCapacity = encode && Boolean(image) && size > image.capacity;
  const count = select('byte-count');
  count.textContent = `${number.format(size)} ${size === 1 ? 'byte' : 'bytes'}`;
  count.classList.toggle('over-capacity', overCapacity);

  select('form-title').textContent = encode ? 'Hide a message' : 'Reveal a message';
  const meter = select('capacity-meter');
  meter.style.setProperty('--fill', image ? String(Math.min(1, size / Math.max(1, image.capacity))) : '0');
  meter.classList.toggle('over-capacity', overCapacity);
  select('message-field').hidden = !encode;
  message.hidden = concealed;
  select('message-mask').hidden = !concealed;
  select('copy-field-key').hidden = !encode || !keyInput.value;
  select('generate-key').hidden = !encode;
  select('paste-key').hidden = encode;
  select('use-sample').hidden = !encode || Boolean(image?.sample) || state.loading;

  select('key-help').textContent = state.keyNote || (encode
    ? 'At least 16 characters. Keep it apart from the PNG.'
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
  preview.alt = encode && result ? 'Encoded image'
    : image?.sample ? 'A lighthouse on a rocky Atlantic coast at dusk' : 'Selected image';
  select('empty-preview').hidden = Boolean(image) || state.loading;
  select('empty-title').textContent = encode ? 'No image yet' : 'No PNG yet';
  select('empty-text').textContent = encode
    ? 'Choose a photo to hide your message in, or drop it here.'
    : 'Open the PNG you received to reveal its message, or drop it here.';
  select('empty-choose').textContent = encode ? 'Choose image' : 'Choose PNG';

  const shown = encode && result && !state.working ? { ...image, name: result.name, format: 'PNG' } : image;
  // Loading text appears only after 100 ms, so fast opens never flicker.
  select('file-name').textContent = state.loadingShown ? 'Opening image…'
    : shown ? shown.name : encode ? 'Choose image' : 'Choose encoded PNG';
  select('file-info').textContent = state.loadingShown ? 'Reading pixels'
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
  state.concealedBytes = 0;
  if (state === states.decode) stopClearTimer();
}

// Recovered messages are cleared automatically. When the countdown ends the page
// reloads into an empty Decode, dropping the image, key and message from memory.
// If an encoded PNG has not been downloaded yet, Decode is wiped in place instead,
// so the reload never throws that PNG away.
const CLEAR_AFTER = 15_000;
let clearDeadline = 0;
let clearWindow = CLEAR_AFTER;
let clearTicker = 0;
let clearWarned = false;

function stopClearTimer() {
  window.clearInterval(clearTicker);
  clearTicker = 0;
  clearDeadline = 0;
}

function tickClearTimer() {
  if (!clearDeadline) return;
  const left = Math.max(0, clearDeadline - Date.now());
  const seconds = Math.ceil(left / 1000);
  select('clear-count').textContent = String(seconds);
  select('clear-meter').style.setProperty('--left', String(left / clearWindow));
  if (seconds <= 5 && !clearWarned && current() === states.decode) {
    clearWarned = true;
    liveStatus.textContent = 'Clearing in 5 seconds.';
  }
  if (!left) finishClear();
}

function startClearTimer(duration = CLEAR_AFTER) {
  window.clearInterval(clearTicker);
  clearWindow = duration;
  clearDeadline = Date.now() + duration;
  clearWarned = false;
  tickClearTimer();
  clearTicker = window.setInterval(tickClearTimer, 250);
}

// Wipes everything Decode holds: image, key, recovered text, errors, and timers.
function resetDecode() {
  const state = states.decode;
  if (state.working) return;
  stopClearTimer();
  discardResult(state);
  if (state.image && !state.image.sample) URL.revokeObjectURL(state.image.url);
  Object.assign(state, createState(), { request: state.request + 1 });
  select('decoded-message').value = '';
  if (activeMode === 'decode') {
    invalidatePaste();
    cancelEffects();
    keyInput.value = '';
    imageInput.value = '';
    render();
  }
}

function finishClear() {
  stopClearTimer();
  const unsavedPng = states.encode.result && !states.encode.result.downloaded;
  if (activeMode === 'decode' && !unsavedPng && !message.value.length) {
    history.replaceState(null, '', `${location.pathname}#decode`);
    location.reload();
    return;
  }
  const wasHere = activeMode === 'decode';
  resetDecode();
  if (wasHere) {
    liveStatus.textContent = 'Cleared. Nothing was saved.';
    dropZone.focus();
  }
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
  state.loadingShown = false;
  window.setTimeout(() => {
    if (request !== state.request || !state.loading) return;
    state.loadingShown = true;
    if (state === current()) render();
  }, 100);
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
      state.loadingShown = false;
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

// Validate a field when the person leaves it, never while they type. Moving to the
// field's own helpers (Generate key, Show key, Paste key) or to the other mode is not
// leaving it. WebKit does not focus buttons on click, so the pointer target counts too.
let pointerTarget = null;
document.addEventListener('pointerdown', (event) => { pointerTarget = event.target; }, true);
document.addEventListener('pointerup', () => window.setTimeout(() => { pointerTarget = null; }), true);
const fieldHelpers = new Set(['generate-key', 'copy-field-key', 'paste-key']);
function validateOnLeave(field, event) {
  const state = current();
  const next = event.relatedTarget ?? pointerTarget?.closest?.('button, a, [role="tab"]');
  if (state.working || state.loading || !document.hasFocus()) return;
  if (next && (fieldHelpers.has(next.id) || next.getAttribute('role') === 'tab')) return;
  if (state.error && state.invalid !== field) return;
  let text = '';
  if (field === message && isEncode()) {
    if (!message.value.length) text = 'Enter a message to hide.';
    else if (state.image && messageBytes(message.value) > state.image.capacity) {
      text = 'The message is too large for this image. Shorten it or use a larger image.';
    }
  } else if (field === keyInput && !(isEncode() ? validRecoveryKey : validDecodeKey)(keyInput.value)) {
    text = isEncode() ? KEY_LENGTH_ERROR : DECODE_KEY_ERROR;
  }
  if (text) fail(state, text, field);
}
message.addEventListener('blur', (event) => validateOnLeave(message, event));
keyInput.addEventListener('blur', (event) => validateOnLeave(keyInput, event));
keyInput.addEventListener('input', () => {
  // A manual edit wins over any clipboard read still in flight.
  invalidatePaste();
  current().key = keyInput.value;
  current().keyNote = '';
  changeInput();
});
select('generate-key').addEventListener('click', () => {
  const state = current();
  const replaced = Boolean(keyInput.value);
  state.key = generateKey();
  keyInput.value = state.key;
  changeInput();
  if (replaced && !prefersReducedMotion()) {
    // Show that the masked key changed: the field flashes and the new key slides in.
    const box = keyInput.parentElement;
    box.classList.remove('regenerated');
    void box.offsetWidth;
    box.classList.add('regenerated');
  }
  liveStatus.textContent = replaced
    ? 'A new recovery key replaced the previous one. It stays hidden; use Copy to take it.'
    : 'A new recovery key was generated. It stays hidden; use Copy to take it.';
});
keyInput.addEventListener('animationend', () => keyInput.parentElement.classList.remove('regenerated'));
select('clear-now').addEventListener('click', finishClear);
select('clear-extend').addEventListener('click', () => {
  if (!clearDeadline) return;
  startClearTimer(Math.max(0, clearDeadline - Date.now()) + CLEAR_AFTER);
  liveStatus.textContent = `Clearing in ${select('clear-count').textContent} seconds.`;
});
select('copy-field-key').addEventListener('click', (event) => {
  if (isEncode() && keyInput.value) void copyValue(keyInput.value, event.currentTarget, keyInput, true);
});
select('new-message').addEventListener('click', () => {
  // The encoded PNG stays available; typing the new message replaces it.
  states.encode.concealedBytes = 0;
  clearError(states.encode);
  render();
  message.focus();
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
  if (encode && state.result && state.concealedBytes) {
    fail(state, 'This message is already encoded. Select Write a new message to hide another one.', message);
    select('new-message').focus();
    return;
  }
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
      // Validated above; animate while encrypting, embedding and writing the PNG.
      // The cover's pixels are used as they are: only the lowest bit of each colour changes.
      const effect = encodeEffect(imageWindow, { source: preview, width: image.width, height: image.height, tile, before: stageList });
      try {
        const pixels = await embedMessage(image.data, text, key);
        const blob = await writePng(pixels, image.width, image.height);
        state.result = { blob, url: URL.createObjectURL(blob), name: encodedFilename(image.name), key };
        // Erase the typed message from the page; only its size stays on screen, masked.
        state.concealedBytes = messageBytes(text);
        message.value = '';
        // A new encode starts clean: nothing from an earlier decode is kept.
        resetDecode();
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
      if (!encode && state.result) {
        void revealText(select('decoded-message'));
        startClearTimer();
        liveStatus.textContent = 'Message recovered. This page reloads in 15 seconds and nothing is saved.';
      }
      if (state.result && (hadFocus || document.activeElement === document.body)) {
        select(encode ? 'encoded-title' : 'decoded-title').focus({ preventScroll: !encode });
      } else if (state.error && hadFocus && document.activeElement === document.body) {
        (state.invalid ?? action).focus();
      }
      // On short screens the recovered message and its countdown sit below the fold:
      // bring the whole result into view, not just its heading.
      if (!encode && state.result) select('decode-result').scrollIntoView({ block: 'nearest' });
    }
  }
});

// Copies a value to the clipboard. A secret (the recovery key) is never revealed or
// selected when the clipboard is unavailable; the person is told instead.
async function copyValue(value, button, field, secret = false) {
  const state = current();
  try {
    await navigator.clipboard.writeText(value);
    if (state === current()) liveStatus.textContent = 'Copied to clipboard.';
    button.dataset.label ??= button.textContent;
    window.clearTimeout(copyTimers.get(button));
    button.textContent = 'Copied';
    copyTimers.set(button, window.setTimeout(() => {
      button.textContent = button.dataset.label;
    }, 1600));
  } catch {
    if (state !== current()) return;
    if (secret) {
      state.keyNote = COPY_BLOCKED;
      render();
      liveStatus.textContent = COPY_BLOCKED;
      return;
    }
    field.focus();
    field.select();
    liveStatus.textContent = 'Text selected. Use your device’s copy command.';
  }
}

select('empty-choose').addEventListener('click', () => imageInput.click());
select('download-png').addEventListener('click', () => {
  if (states.encode.result) states.encode.result.downloaded = true;
});
// Warn before leaving with a typed message that is not encoded yet, or an encoded PNG
// that has not been downloaded.
window.addEventListener('beforeunload', (event) => {
  const { result } = states.encode;
  if (result ? result.downloaded : !message.value.length) return;
  event.preventDefault();
  event.returnValue = '';
});

select('copy-key').addEventListener('click', (event) => {
  const state = current();
  if (state.result) void copyValue(state.result.key, event.currentTarget, keyInput, true);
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
  switchMode('decode');
  void setImage('decode', () => new File([encoded.blob], encoded.name, { type: 'image/png' }));
  keyInput.focus();
});

// After an automatic clear the page reloads into an empty Decode.
if (location.hash === '#decode') {
  history.replaceState(null, '', location.pathname);
  switchMode('decode');
  liveStatus.textContent = 'Cleared. Nothing was saved.';
}

// The page's one unprompted motion: the sample photo resolves from coarse pixels once.
void useSample().then(async (opened) => {
  const image = states.encode.image;
  if (!opened || !image || activeMode !== 'encode' || states.encode.result) return;
  await preview.decode().catch(() => {});
  // The person may have switched mode or chosen another image while the photo decoded.
  if (activeMode !== 'encode' || states.encode.image !== image || states.encode.result) return;
  await revealImage(imageWindow, { image: preview, width: image.width, height: image.height });
});
