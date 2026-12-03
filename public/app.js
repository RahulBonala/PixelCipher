import { embedMessage, extractMessage, generateKey, KEY_LENGTH_ERROR, messageBytes, SteganographyError, validRecoveryKey } from './steganography.js';
import { encodedFilename, MAX_IMAGE_PIXELS, readImage, writePng } from './images.js';

const select = (id) => document.getElementById(id);
const tabs = [...document.querySelectorAll('[role="tab"]')];
const number = new Intl.NumberFormat('en');
const samplePath = './assets/atlantic-light.jpg';
const fileTypes = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
const panel = select('work-panel');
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
const guide = select('guide');
const copyTimers = new WeakMap();
const isEncode = () => activeMode === 'encode';
message.maxLength = Math.floor(MAX_IMAGE_PIXELS * 3 / 8);

function createState() {
  return { image: null, key: '', showKey: false, error: '', invalid: null, result: null, loading: false, working: false, request: 0 };
}

const states = { encode: createState(), decode: createState() };
let activeMode = 'encode';
let dragDepth = 0;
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

  select('form-title').textContent = encode ? 'Encode a message' : 'Decode a message';
  select('form-description').textContent = encode
    ? 'Choose an image and enter the message you want to hide.'
    : 'Open an encoded PNG and enter its recovery key.';
  select('preview-description').textContent = encode
    ? 'This is the image you’ll use to carry your message.'
    : 'Check your encoded image before revealing its message.';
  select('image-label').textContent = encode ? 'Cover image' : 'Encoded image';
  select('drop-secondary').textContent = encode ? 'PNG, JPG, or WebP · Up to 16 MB' : 'PNG only · Up to 52 MB';
  select('drop-instruction').textContent = state.loading ? 'Opening image…' : 'Drop an image or ';
  select('browse-files').hidden = state.loading;
  select('message-field').hidden = !encode;
  select('generate-key').hidden = !encode;
  select('use-sample').hidden = !encode || Boolean(image?.sample) || state.loading;

  keyInput.placeholder = encode ? 'Enter a key or generate one' : 'Paste or type the original recovery key';
  select('key-help').textContent = encode
    ? 'Use 16+ characters or generate a key. Save it separately from the PNG.'
    : 'Use the exact key entered when the message was encoded.';

  controls.disabled = state.working;
  action.disabled = state.loading || state.working;
  action.setAttribute('aria-busy', String(state.working));
  select('action-label').textContent = encode
    ? (state.working ? 'Encoding…' : 'Encode message')
    : (state.working ? 'Decoding…' : 'Decode message');
  select('action-icon').className = `icon icon-${encode ? 'lock' : 'unlock'}`;

  const imageUrl = encode && result ? result.url : image?.url;
  preview.hidden = !imageUrl;
  if (imageUrl && preview.getAttribute('src') !== imageUrl) preview.src = imageUrl;
  if (!imageUrl) preview.removeAttribute('src');
  preview.alt = image?.sample ? 'A lighthouse on a rocky Atlantic coast at dusk' : 'Selected image';
  preview.classList.toggle('sample-preview', Boolean(image?.sample));
  select('empty-preview').hidden = Boolean(image);
  select('preview-badge').hidden = !image;
  select('badge-label').textContent = encode && result
    ? 'Encoded PNG'
    : image?.sample ? 'Sample image' : encode ? 'Cover image' : 'Encoded image';
  select('preview-file').hidden = !image;
  select('capacity').hidden = !image || !encode || Boolean(result);
  if (image) {
    select('file-name').textContent = encode && result ? result.name : image.name;
    select('file-info').textContent = `${image.width} × ${image.height} px · ${encode && result ? 'PNG' : image.format}`;
    select('capacity-value').textContent = formatBytes(image.capacity);
    select('capacity-value').title = `${number.format(image.capacity)} bytes`;
  }

  select('preview-note').hidden = Boolean(result);
  select('preview-note-text').textContent = encode
    ? 'Keep the exported PNG intact. Resizing or compressing it can destroy the hidden message.'
    : 'Choose the original exported PNG. An edited or recompressed image may have lost the hidden message.';
  select('encode-result').hidden = !encode || !result;
  select('decode-result').hidden = encode || !result;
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
  activeMode = mode;
  dragDepth = 0;
  dropZone.classList.remove('dragging');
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

const guideButton = select('open-guide');
guideButton.addEventListener('click', () => {
  guideButton.focus();
  guide.showModal();
});
select('close-guide').addEventListener('click', () => guide.close());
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

dropZone.addEventListener('dragenter', (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  dragDepth++;
  if (!current().working) dropZone.classList.add('dragging');
});
dropZone.addEventListener('dragover', (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = current().working ? 'none' : 'copy';
});
dropZone.addEventListener('dragleave', (event) => {
  if (!isFileDrag(event)) return;
  dragDepth = Math.max(dragDepth - 1, 0);
  if (dragDepth === 0) dropZone.classList.remove('dragging');
});
dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  dropZone.classList.remove('dragging');
  const file = event.dataTransfer.files[0];
  if (file) void setImage(activeMode, () => file);
});
for (const event of ['dragover', 'drop']) {
  document.addEventListener(event, (dragEvent) => {
    if (isFileDrag(dragEvent)) dragEvent.preventDefault();
  });
}

message.addEventListener('input', changeInput);
keyInput.addEventListener('input', () => {
  current().key = keyInput.value;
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
  if (!image) return fail(state, encode ? 'Choose a cover image first.' : 'Choose an encoded PNG first.', dropZone, true);
  if (encode && !text.length) return fail(state, 'Enter a message to hide.', message, true);
  if (encode && messageBytes(text) > image.capacity) {
    return fail(state, 'The message is too large for this image. Shorten it or use a larger image.', message, true);
  }
  if (!validRecoveryKey(key)) {
    return fail(state, encode ? KEY_LENGTH_ERROR : 'Enter the original recovery key (16–512 characters).', keyInput, true);
  }

  discardResult(state);
  clearError(state);
  const hadFocus = form.contains(document.activeElement);
  state.working = true;
  render();
  try {
    if (encode) {
      const pixels = await embedMessage(image.data, text, key);
      const blob = await writePng(pixels, image.width, image.height);
      state.result = { blob, url: URL.createObjectURL(blob), name: encodedFilename(image.name), key };
    } else {
      state.result = { message: await extractMessage(image.data, key) };
    }
  } catch (error) {
    fail(state, error.message || 'Something went wrong while processing the image.',
      error instanceof SteganographyError && /key is incorrect/.test(error.message) ? keyInput : null);
  } finally {
    state.working = false;
    if (state === current()) {
      render();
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
