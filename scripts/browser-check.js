import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import axe from 'axe-core';
import { chromium, firefox, webkit } from 'playwright';

const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
const expectedPaths = new Set([
  '/', '/how-it-works', '/app.js', '/steganography.js', '/images.js', '/effects.js', '/requests.js',
  '/styles.css', '/assets/mark.svg', '/assets/mark.png', '/assets/mark-180.png', '/favicon.ico', '/assets/atlantic-light.jpg', '/assets/atkinson-next.woff2',
  '/assets/atkinson-next-ext.woff2', '/assets/atkinson-mono.woff2',
]);
const checks = { chromium, firefox, webkit };
const screenshots = process.env.PIXELCIPHER_SCREENSHOTS;
const sampleFile = new URL('../public/assets/atlantic-light.jpg', import.meta.url);
const scratch = await mkdtemp(join(tmpdir(), 'pixelcipher-check-'));
const server = spawn(process.execPath, ['server.js'], {
  cwd: new URL('../', import.meta.url),
  env: { ...process.env, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const stopped = once(server, 'exit');
const origin = await Promise.race([
  once(server.stdout, 'data').then(([buffer]) => buffer.toString().match(/http:\/\/localhost:\d+/)?.[0]),
  stopped.then(([code]) => { throw new Error(`Local server exited with code ${code}`); }),
]);
assert.ok(origin, 'The local server must identify its URL.');

const originalMessage = '  नमस्ते, 世界 🌊\n<em>Literal markup</em>\t ';
const customKey = 'a private phrase for browser testing';
const wrongKey = 'an entirely different recovery key';
const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

async function openPage(context) {
  const page = await context.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => document.querySelector('#capacity-value').textContent.endsWith('kB') &&
    !document.body.getAnimations().length);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

// Records effect layers and decode stages. (openingEnded stays null: there is no CSS page-open animation.)
const watchEffects = () => {
  window.__fx = { layers: [], stages: [], openingEnded: null };
  document.addEventListener('animationend', (event) => {
    if (event.target === document.body && event.animationName === 'page-open') window.__fx.openingEnded = performance.now();
  });
  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.classList?.contains('fx-layer')) window.__fx.layers.push({ kind: node.className, at: performance.now() });
        }
        const stage = record.target.dataset?.stage;
        if (record.attributeName === 'data-state' && record.target.dataset.state === 'active' && window.__fx.stages.at(-1) !== stage) {
          window.__fx.stages.push(stage);
        }
      }
    }).observe(document.documentElement, { attributes: true, childList: true, subtree: true, attributeFilter: ['data-state', 'class'] });
  });
};

// Checks that a downloaded PNG is the cover itself: decoded with the app's own reader,
// every pixel keeps its alpha and differs from the cover by at most the lowest bit
// in each colour channel. Any blur, pixelation, or recompression would fail this.
async function fidelity(page, pngBytes, coverBytes) {
  return page.evaluate(async ({ png, cover }) => {
    const { readImage } = await import('/images.js');
    const original = await readImage(new File([new Uint8Array(cover)], 'cover.jpg', { type: 'image/jpeg' }), 'encode', false);
    const encoded = await readImage(new File([new Uint8Array(png)], 'encoded.png', { type: 'image/png' }), 'decode', false);
    let worst = 0;
    let alphaChanged = 0;
    for (let i = 0; i < original.data.length; i += 4) {
      if (original.data[i + 3] !== encoded.data[i + 3]) alphaChanged++;
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(original.data[i + c] - encoded.data[i + c]));
    }
    return { size: [encoded.width, encoded.height], coverSize: [original.width, original.height], worst, alphaChanged };
  }, { png: Array.from(pngBytes), cover: Array.from(coverBytes) });
}

function filePayload(name, buffer, mimeType = 'image/png') {
  return { name, mimeType, buffer };
}

async function status(page, selector, expected) {
  try {
    await page.waitForFunction(([target, match]) => {
      const element = document.querySelector(target);
      return Boolean(element?.getClientRects().length && element.textContent.includes(match));
    }, [selector, expected], { timeout: 8000 });
  } catch (error) {
    const actual = await page.locator(selector).textContent();
    const formError = await page.locator('#form-error').textContent();
    throw new Error(`${selector} expected "${expected}", saw "${actual}". Form error: "${formError}".`, { cause: error });
  }
}

async function upload(page, payload) {
  await page.locator('#image-input').setInputFiles(payload);
}

async function savePng(page, engineName) {
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PNG' }).click();
  const download = await pending;
  assert.match(download.suggestedFilename(), /-pixelcipher\.png$/);
  const path = join(scratch, `${engineName}.png`);
  await download.saveAs(path);
  const bytes = await readFile(path);
  assert.deepEqual(bytes.subarray(0, 8), pngMagic);
  return bytes;
}

async function createFixture(page, type, small = false) {
  const dataUrl = await page.evaluate(({ type, small }) => {
    const canvas = document.createElement('canvas');
    canvas.width = small ? 8 : 128;
    canvas.height = small ? 8 : 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#665941';
    ctx.fillRect(0, 0, small ? 8 : 92, canvas.height);
    ctx.fillStyle = 'rgba(80, 120, 180, 0.5)';
    ctx.fillRect(92, 0, 20, canvas.height);
    return canvas.toDataURL(type, .9);
  }, { type, small });
  assert.ok(dataUrl.startsWith(`data:${type};`), `${type} fixture should be valid`);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

async function accessibility(page, name) {
  const results = await page.evaluate((source) => {
    window.eval(source);
    return window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] });
  }, axe.source);
  assert.deepEqual(results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [], name);
}

async function assertLayout(page, width) {
  await page.setViewportSize({ width, height: 920 });
  const layout = await page.evaluate(() => {
    const mark = document.querySelector('.mark').getBoundingClientRect();
    const wordmark = document.querySelector('.wordmark').getBoundingClientRect();
    const links = [...document.querySelectorAll('.nav-links a, [role="tab"]')].map((el) => el.getBoundingClientRect());
    return {
      documentWidth: document.documentElement.scrollWidth,
      sameBrandRow: mark.bottom <= wordmark.bottom + 1 && mark.top >= wordmark.top - 1,
      navVisible: links.every((box) => box.width > 0 && box.right <= innerWidth + 0.5),
    };
  });
  assert.ok(layout.documentWidth <= width, `No horizontal overflow at ${width}px`);
  assert.ok(layout.sameBrandRow, `The mark and name share the header row at ${width}px`);
  assert.ok(layout.navVisible, `Tabs and navigation links fit at ${width}px`);
}

// The controls, action, and result must fit in the first viewport, keyboard closed.
async function assertFits(page, viewport, selector) {
  await page.setViewportSize(viewport);
  const box = await page.evaluate((target) => ({
    bottom: Math.ceil(document.querySelector(target).getBoundingClientRect().bottom + scrollY),
    action: Math.ceil(document.querySelector('#run-action').getBoundingClientRect().bottom + scrollY),
    width: document.documentElement.scrollWidth,
  }), selector);
  assert.ok(box.action <= viewport.height, `Action visible without scrolling at ${viewport.width}×${viewport.height}`);
  assert.ok(box.bottom <= viewport.height, `${selector} ends at ${box.bottom}px within ${viewport.width}×${viewport.height}`);
  assert.ok(box.width <= viewport.width, `No horizontal overflow at ${viewport.width}px`);
}

// After decoding, the recovered message and its countdown must be on screen.
async function resultInView(page, size) {
  await page.waitForFunction(() => !document.querySelector('.fx-layer'));
  const box = await page.evaluate(() => {
    const result = document.querySelector('#decode-result').getBoundingClientRect();
    const timer = document.querySelector('#clear-bar').getBoundingClientRect();
    return { top: result.top, bottom: Math.max(result.bottom, timer.bottom), height: innerHeight };
  });
  assert.ok(box.top >= 0 && box.bottom <= box.height + 1, `Recovered message and countdown in view at ${size}: ${JSON.stringify(box)}`);
}

// Replaces navigator.clipboard.readText with requests the test resolves by hand.
const controllableClipboard = () => {
  window.__clip = [];
  Object.defineProperty(navigator.clipboard, 'readText', {
    configurable: true,
    value: () => new Promise((resolve, reject) => window.__clip.push({ resolve, reject })),
  });
};
const settleClip = (page, index, outcome, value) => page.evaluate(([i, how, v]) => {
  if (how === 'resolve') window.__clip[i].resolve(v);
  else window.__clip[i].reject(new DOMException('Denied', 'NotAllowedError'));
}, [index, outcome, value]);

// Records the URL, headers and body of every request so a test can prove that no
// secret ever leaves the page.
function recordTraffic(context) {
  const traffic = [];
  context.on('request', (request) => {
    traffic.push([request.url(), JSON.stringify(request.headers()), request.postData() ?? ''].join('\n'));
  });
  return traffic;
}

function trackRequests(context, errors) {
  const requests = [];
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (!['http:', 'https:'].includes(url.protocol)) return;
    requests.push(request.url());
    if (url.origin !== origin || !expectedPaths.has(url.pathname) || url.search ||
      request.method() !== 'GET' || request.postData()) errors.push(`Unexpected request: ${request.url()}`);
  });
  return requests;
}

async function decode(page, payload, key) {
  await upload(page, payload);
  await status(page, '#file-name', payload.name);
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Decode message' }).click();
}

const exported = new Map();
const playback = {};
const fixture = (name) => readFile(new URL(`../test/fixtures/${name}`, import.meta.url));
let webp;
try {
  await test('Static deployment config, headers, and public-file boundary', async () => {
    assert.equal(config.framework, null);
    assert.equal(config.outputDirectory, 'public');
    assert.equal(config.cleanUrls, true);
    const page = await fetch(new URL('/how-it-works', origin));
    assert.equal(page.status, 200);
    assert.match(await page.text(), /How PixelCipher works/);
    for (const { key, value } of config.headers[0].headers) assert.equal(page.headers.get(key), value);
    const legacy = await fetch(new URL('/how-it-works.html', origin), { redirect: 'manual' });
    assert.equal(legacy.status, 308);
    assert.equal(legacy.headers.get('location'), '/how-it-works');
    // One logo everywhere: the tab icon and the header mark are the same file.
    for (const path of ['/', '/how-it-works']) {
      const html = await (await fetch(new URL(path, origin))).text();
      assert.match(html, /<link rel="icon" href="\/assets\/mark\.svg" type="image\/svg\+xml">/, `${path} tab icon`);
      assert.match(html, /<img class="mark" src="\/assets\/mark\.svg" alt="" width="24" height="24">/, `${path} header mark`);
    }
    for (const [path, type] of [['/assets/mark.svg', 'image/svg+xml'], ['/assets/mark.png', 'image/png'], ['/assets/mark-180.png', 'image/png'], ['/favicon.ico', 'image/vnd.microsoft.icon']]) {
      const icon = await fetch(new URL(path, origin));
      assert.equal(icon.status, 200, path);
      assert.equal(icon.headers.get('content-type'), type, path);
    }
    const response = await fetch(origin, { method: 'HEAD' });
    assert.equal(response.status, 200);
    for (const { key, value } of config.headers[0].headers) assert.equal(response.headers.get(key), value);
    assert.equal(response.headers.has('set-cookie'), false);
    for (const path of ['/server.js', '/package.json', '/vercel.json', '/.git/config', '/..%2fpackage-lock.json']) {
      assert.equal((await fetch(new URL(path, origin))).status, 404, path);
    }
    assert.equal((await fetch(origin, { method: 'POST', body: 'test' })).status, 405);
  });

  for (const [name, engine] of Object.entries(checks)) {
    await test(`${name}: full encode, offline operation, download and fresh-session decode`, async () => {
      const browser = await engine.launch();
      const failures = [];
      const context = await browser.newContext({ acceptDownloads: true });
      const onlyStatic = trackRequests(context, failures);
      try {
        const page = await openPage(context);
        page.on('pageerror', (error) => failures.push(error.message));
        assert.match(await page.title(), /PixelCipher/);
        for (const width of [1440, 1021, 768, 440, 390, 320]) await assertLayout(page, width);
        await page.setViewportSize({ width: 1440, height: 950 });
        if (name === 'chromium') {
          await accessibility(page, 'Encode accessibility');
          if (screenshots) await page.screenshot({ path: join(screenshots, 'pixelcipher-desktop.png'), fullPage: true });
          await page.setViewportSize({ width: 390, height: 840 });
          if (screenshots) await page.screenshot({ path: join(screenshots, 'pixelcipher-mobile.png'), fullPage: true });
          await page.setViewportSize({ width: 1440, height: 950 });
        }

        // Keyboard order follows the visual order of the workspace.
        await page.locator('body').focus();
        const order = [];
        const expected = ['skip-link', 'wordmark', 'Workspace', 'How it works', 'tab-encode', 'drop-zone', 'message', 'generate-key', 'recovery-key', 'run-action'];
        const links = ['skip-link', 'wordmark', 'Workspace', 'How it works'];
        const controls = expected.filter((id) => !links.includes(id));
        for (let i = 0; i < expected.length; i++) {
          await page.keyboard.press('Tab');
          order.push(await page.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.textContent.trim()));
        }
        if (name !== 'webkit') assert.deepEqual(order, expected, 'Tab order');
        else assert.deepEqual(order.filter((id) => !links.includes(id)).slice(0, controls.length), controls, 'Tab order (WebKit skips links by default)');

        await page.getByRole('tab', { name: 'Encode' }).focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(await page.getByRole('tab', { name: 'Decode' }).getAttribute('aria-selected'), 'true');
        await page.getByRole('button', { name: 'Decode message' }).click();
        await status(page, '#form-error', 'Choose an encoded PNG');
        await page.getByRole('tab', { name: 'Encode' }).click();
        await page.getByRole('button', { name: 'Encode message' }).click();
        await status(page, '#form-error', 'Enter a message');
        if (name === 'chromium') webp = await createFixture(page, 'image/webp');
        assert.ok(webp?.length);
        const count = onlyStatic.length;
        // Block internet traffic without also disabling WebKit's local Blob loader.
        const httpOnly = /^https?:\/\//;
        const rejectNetwork = (route) => route.abort('internetdisconnected');
        await context.route(httpOnly, rejectNetwork);

        const tinyPng = await createFixture(page, 'image/png', true);
        await upload(page, filePayload('tiny.png', tinyPng));
        await status(page, '#file-name', 'tiny.png');
        await page.getByLabel('Secret message').fill(originalMessage);
        await page.getByRole('button', { name: 'Encode message' }).click();
        await status(page, '#form-error', 'too large');
        await page.getByRole('button', { name: 'Use sample image' }).click();
        await status(page, '#file-name', 'atlantic-light.jpg');
        await upload(page, filePayload('tiny.png', tinyPng));
        await status(page, '#file-name', 'tiny.png');

        const invalid = filePayload('not-image.png', Buffer.from('<em>Invalid file contents</em>'));
        await upload(page, invalid);
        await status(page, '#form-error', 'Choose a PNG, JPEG, or WebP');
        assert.equal(await page.locator('#file-name').textContent(), 'tiny.png');
        const incorrectMime = filePayload('coast.webp', webp, 'application/octet-stream');
        await upload(page, incorrectMime);
        await status(page, '#file-name', 'coast.webp');
        await status(page, '#file-info', 'WebP');

        const key = page.getByLabel('Recovery key', { exact: true });
        await key.fill('too short');
        await page.getByRole('button', { name: 'Encode message' }).click();
        await status(page, '#form-error', '16–512');
        await page.getByRole('button', { name: 'Generate key' }).click();
        const generated = await key.inputValue();
        assert.match(generated, /^[A-Za-z0-9_-]{32}$/);
        // The key is never shown: the field stays masked and there is no reveal control.
        assert.equal(await key.getAttribute('type'), 'password', 'Generated key stays masked');
        assert.equal(await page.getByRole('button', { name: /show key|hide key|reveal/i }).count(), 0, 'No reveal control');
        assert.ok(await page.getByRole('button', { name: 'Copy recovery key' }).isVisible(), 'Copy is the only key action');

        if (name === 'chromium') {
          await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        }
        await page.getByRole('button', { name: 'Encode message' }).click();
        await status(page, '#encode-result', 'Message encoded');
        const png = await savePng(page, name);
        exported.set(name, { bytes: png, key: generated });
        if (name === 'chromium') {
          const copy = page.locator('#copy-key');
          await copy.click();
          await copy.click();
          assert.equal(await page.evaluate(() => navigator.clipboard.readText()), generated);
          await page.waitForFunction(() => document.querySelector('#copy-key').textContent === 'Copy key');
        } else {
          // Without clipboard access the key is never revealed or selected; the person is told.
          await page.locator('#copy-key').click();
          await page.waitForFunction(() => document.querySelector('#copy-key').textContent === 'Copied' ||
            /key was not copied/.test(document.querySelector('#key-help').textContent));
          assert.equal(await key.getAttribute('type'), 'password');
          assert.notEqual(await page.evaluate(() => document.activeElement.id), 'recovery-key');
        }

        await page.getByRole('button', { name: 'Open in Decode' }).click();
        await status(page, '#file-name', 'coast-pixelcipher.png');
        assert.equal(await key.inputValue(), '');
        assert.equal(await page.getByRole('tab', { name: 'Decode' }).getAttribute('aria-selected'), 'true');
        assert.equal(onlyStatic.length, count, 'Processing requires zero HTTP requests');
        assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]), [0, 0, '']);
        await context.unroute(httpOnly, rejectNetwork);

        const freshContext = await browser.newContext();
        try {
          trackRequests(freshContext, failures);
          const fresh = await openPage(freshContext);
          fresh.on('pageerror', (error) => failures.push(error.message));
          await fresh.getByRole('tab', { name: 'Decode' }).click();
          if (name === 'chromium') await accessibility(fresh, 'Decode accessibility');

          const jpeg = await readFile(sampleFile);
          await upload(fresh, filePayload('original.jpg', jpeg, 'image/jpeg'));
          await status(fresh, '#form-error', 'Choose the original encoded PNG');
          const separateIndex = name === 'chromium' ? name : 'chromium';
          const original = exported.get(separateIndex);
          const encoded = filePayload('separate-session.png', original.bytes);
          await decode(fresh, encoded, wrongKey);
          await status(fresh, '#form-error', 'incorrect or the image was altered');
          assert.ok(await fresh.locator('#decode-result').isHidden());
          await fresh.getByLabel('Recovery key', { exact: true }).fill(original.key);
          await fresh.getByRole('button', { name: 'Decode message' }).click();
          await status(fresh, '#decode-result', 'Message recovered');
          assert.equal(await fresh.getByRole('textbox', { name: 'Message recovered' }).inputValue(), originalMessage);
          if (name === 'chromium') {
            await freshContext.grantPermissions(['clipboard-read', 'clipboard-write']);
            await fresh.getByRole('button', { name: 'Copy message' }).click();
            assert.equal(await fresh.evaluate(() => navigator.clipboard.readText()), originalMessage);
          }

          const badPng = filePayload('incomplete.png', pngMagic);
          await upload(fresh, badPng);
          await status(fresh, '#form-error', 'could not be opened');

          await fresh.getByRole('tab', { name: 'Encode' }).click();
          const transfer = await fresh.evaluateHandle((bytes) => {
            const transfer = new DataTransfer();
            transfer.items.add(new File([new Uint8Array(bytes)], 'drop-cover.png', { type: 'image/png' }));
            return transfer;
          }, Array.from(tinyPng));
          await fresh.locator('#drop-zone').dispatchEvent('drop', { dataTransfer: transfer });
          await transfer.dispose();
          await status(fresh, '#file-name', 'drop-cover.png');
          await fresh.getByRole('button', { name: 'Use sample image' }).click();
          await status(fresh, '#file-name', 'atlantic-light.jpg');
          await fresh.getByLabel('Secret message').fill(originalMessage);
          await fresh.getByLabel('Recovery key', { exact: true }).fill(customKey);
          await fresh.getByRole('button', { name: 'Encode message' }).click();
          await status(fresh, '#encode-result', 'Message encoded');
          const sampleOutput = await savePng(fresh, `${name}-sample`);
          await fresh.getByRole('tab', { name: 'Decode' }).click();
          await decode(fresh, filePayload('sample-export.png', sampleOutput), customKey);
          await status(fresh, '#decode-result', 'Message recovered');
          assert.equal(await fresh.getByRole('textbox', { name: 'Message recovered' }).inputValue(), originalMessage);
        } finally {
          await freshContext.close();
        }
        assert.deepEqual(failures, []);
        console.log(`${name} ${browser.version()}`);
      } finally {
        await browser.close();
      }
    });

    await test(`${name}: "hello" animation flow, lossless export, paste fallback, legacy PNGs`, async () => {
      const browser = await engine.launch();
      const failures = [];
      const metrics = {};
      const context = await browser.newContext({ acceptDownloads: true });
      await context.addInitScript(watchEffects);
      const requests = trackRequests(context, failures);
      const traffic = recordTraffic(context);
      try {
        const page = await openPage(context);
        page.on('pageerror', (error) => failures.push(error.message));
        metrics.openingMs = Math.round(await page.evaluate(() => window.__fx.openingEnded));
        const before = requests.length;
        const httpOnly = /^https?:\/\//;
        await context.route(httpOnly, (route) => route.abort('internetdisconnected'));

        await page.getByLabel('Secret message').fill('hello');
        await page.getByRole('button', { name: 'Generate key' }).click();
        const key = await page.getByLabel('Recovery key', { exact: true }).inputValue();
        let started = Date.now();
        await page.getByRole('button', { name: 'Encode message' }).click();
        assert.ok(await page.locator('#encode-result').isHidden(), 'Download waits for the animation to settle');
        await status(page, '#encode-result', 'Message encoded');
        metrics.encodeMs = Date.now() - started;
        assert.equal(await page.locator('.fx-layer').count(), 0, 'Encode overlay removed after settling');
        assert.match(await page.locator('#file-name').textContent(), /-pixelcipher\.png$/);
        await assertFits(page, { width: 1440, height: 900 }, '#encode-result');
        await assertFits(page, { width: 390, height: 844 }, '#encode-result');
        await page.setViewportSize({ width: 1280, height: 720 });
        // The result appears above the image, in view without scrolling.
        const band = await page.evaluate(() => ({
          above: document.querySelector('#encode-result').getBoundingClientRect().bottom <= document.querySelector('#preview-image').getBoundingClientRect().top + 0.5,
          bottom: document.querySelector('#encode-result').getBoundingClientRect().bottom + scrollY,
        }));
        assert.ok(band.above, 'Encode result sits above the image');
        assert.ok(band.bottom <= 720, `Encode result is in view at 1280 × 720 (ends at ${band.bottom}px)`);
        // After encoding, the message is erased from the page and only a masked view remains.
        assert.ok(await page.locator('#message').isHidden(), 'Typed message is no longer shown');
        assert.equal(await page.locator('#message').inputValue(), '', 'Typed message is erased from the page');
        assert.ok(await page.locator('#message-mask').isVisible());
        assert.doesNotMatch(await page.locator('#message-field').innerText(), /hello/, 'No trace of the message on screen');
        assert.equal(await page.getByLabel('Recovery key', { exact: true }).getAttribute('type'), 'password', 'Key stays masked after encoding');
        assert.equal(await page.evaluate(() => document.body.innerText.includes(document.querySelector('#recovery-key').value)), false, 'Key text appears nowhere on screen');
        await page.getByRole('button', { name: 'Encode message' }).click();
        await status(page, '#form-error', 'already encoded');
        const png = await savePng(page, `${name}-hello`);
        const look = await fidelity(page, png, await readFile(sampleFile));
        assert.deepEqual(look.size, [1536, 1024], 'Export keeps the cover dimensions');
        assert.deepEqual(look.size, look.coverSize);
        assert.equal(look.alphaChanged, 0, 'Export keeps every alpha value');
        assert.ok(look.worst <= 1, `Export keeps every pixel of the cover except the lowest bit (max difference ${look.worst})`);

        // Changing modes mid-animation cancels the overlay; the encode still finishes.
        await page.getByRole('button', { name: 'Write a new message' }).click();
        assert.equal(await page.evaluate(() => document.activeElement.id), 'message');
        await page.getByLabel('Secret message').fill('hello');
        await page.getByRole('button', { name: 'Encode message' }).click();
        await page.waitForFunction(() => document.querySelector('.fx-layer'));
        await page.getByRole('tab', { name: 'Decode' }).click();
        assert.equal(await page.locator('.fx-layer').count(), 0, 'Switching modes cancels the animation');
        await page.getByRole('tab', { name: 'Encode' }).click();
        await status(page, '#encode-result', 'Message encoded');
        const encodeLayers = await page.evaluate(() => window.__fx.layers.length);
        assert.ok(encodeLayers >= 2, 'Each encode drew an overlay');
        assert.equal(requests.length, before, 'Encoding made zero HTTP requests');
        await context.unroute(httpOnly);

        const fresh = await browser.newContext();
        await fresh.addInitScript(watchEffects);
        const freshRequests = trackRequests(fresh, failures);
        const freshTraffic = recordTraffic(fresh);
        try {
          const page2 = await openPage(fresh);
          page2.on('pageerror', (error) => failures.push(error.message));
          const freshBefore = freshRequests.length;
          await fresh.route(httpOnly, (route) => route.abort('internetdisconnected'));
          await page2.getByRole('tab', { name: 'Decode' }).click();
          await upload(page2, filePayload('hello-pixelcipher.png', png));
          await status(page2, '#file-name', 'hello-pixelcipher.png');

          // Clipboard reading is not granted here: the button falls back to manual entry.
          await page2.getByRole('button', { name: 'Paste key' }).click();
          await status(page2, '#key-help', 'Clipboard access is unavailable');
          assert.equal(await page2.evaluate(() => document.activeElement.id), 'recovery-key');

          await page2.getByLabel('Recovery key', { exact: true }).fill(wrongKey);
          await page2.getByRole('button', { name: 'Decode message' }).click();
          await status(page2, '#form-error', 'incorrect or the image was altered');
          assert.ok(await page2.locator('#decode-result').isHidden(), 'Wrong key reveals no text');
          assert.equal(await page2.locator('#decoded-message').inputValue(), '');
          assert.ok(await page2.locator('#preview-image').isVisible(), 'Uploaded image stays visible');
          assert.equal(await page2.locator('.fx-layer').count(), 0);
          await page2.evaluate(() => { window.__fx.stages.length = 0; window.__fx.layers.length = 0; });

          if (name === 'chromium') {
            await fresh.grantPermissions(['clipboard-read', 'clipboard-write']);
            await page2.evaluate((value) => navigator.clipboard.writeText(value), key);
            await page2.getByRole('button', { name: 'Paste key' }).click();
            await page2.waitForFunction((value) => document.querySelector('#recovery-key').value === value, key);
            assert.equal(await page2.locator('#recovery-key').getAttribute('type'), 'password', 'Pasted key stays masked');
          } else {
            await page2.getByLabel('Recovery key', { exact: true }).fill(key);
          }
          started = Date.now();
          await page2.getByRole('button', { name: 'Decode message' }).click();
          await status(page2, '#decode-result', 'Message recovered');
          metrics.decodeMs = Date.now() - started;
          assert.equal(await page2.getByRole('textbox', { name: 'Message recovered' }).inputValue(), 'hello');
          await assertFits(page2, { width: 1440, height: 900 }, '#decode-result');
          await assertFits(page2, { width: 390, height: 844 }, '#decode-result');
          await page2.setViewportSize({ width: 1280, height: 720 });
          const fx = await page2.evaluate(() => window.__fx);
          metrics.stages = fx.stages.join('>');
          assert.deepEqual(fx.stages, ['read', 'derive', 'decrypt'], `Stages follow the real decode: ${fx.stages}`);
          assert.deepEqual(fx.layers.map(({ kind }) => kind), ['fx-layer', 'fx-layer fx-text'], 'Depixelate then text reveal');
          await page2.waitForFunction(() => !document.querySelector('.fx-layer'));
          assert.ok(await page2.locator('#decode-stages').isHidden());
          if (name === 'chromium') {
            await page2.getByRole('button', { name: 'Copy message' }).click();
            assert.equal(await page2.evaluate(() => navigator.clipboard.readText()), 'hello');
          }
          assert.equal(await page2.locator('#decoded-message').evaluate((field) => {
            field.focus();
            field.select();
            return field.value.slice(field.selectionStart, field.selectionEnd);
          }), 'hello', 'Recovered text is selectable');

          // Older exports: a real pre-animation export and a short-key v1 payload.
          await decode(page2, filePayload('legacy-v1-export.png', await fixture('legacy-v1-export.png')), 'legacy fixture recovery key 01');
          await status(page2, '#decode-result', 'Message recovered');
          assert.equal(await page2.getByRole('textbox', { name: 'Message recovered' }).inputValue(), 'Legacy export ✓ hello');
          await decode(page2, filePayload('legacy-v1-short-key.png', await fixture('legacy-v1-short-key.png')), 'short-k3y');
          await status(page2, '#decode-result', 'Message recovered');
          assert.equal(await page2.getByRole('textbox', { name: 'Message recovered' }).inputValue(), 'short legacy key');

          // Nothing secret ever reaches the network: no request in either session carries
          // the key or the message in its URL, headers or body.
          const everything = [...traffic, ...freshTraffic];
          assert.ok(everything.length > 0, 'Page loads were recorded');
          for (const secret of [key, 'hello', wrongKey]) {
            assert.equal(everything.filter((entry) => entry.includes(secret)).length, 0, `No request contains ${secret === key ? 'the recovery key' : JSON.stringify(secret)}`);
          }
          assert.equal(freshRequests.length, freshBefore, 'Decoding made zero HTTP requests');
        } finally {
          await fresh.close();
        }
        assert.deepEqual(failures, []);
        playback[name] = metrics;
      } finally {
        await browser.close();
      }
    });

    await test(`${name}: Paste key applies only the latest clipboard request`, async () => {
      const browser = await engine.launch();
      const context = await browser.newContext();
      try {
        const page = await openPage(context);
        await page.evaluate(controllableClipboard);
        await page.getByRole('tab', { name: 'Decode' }).click();
        const paste = page.getByRole('button', { name: 'Paste key' });
        const key = page.getByLabel('Recovery key', { exact: true });
        const help = page.locator('#key-help');
        const live = page.locator('#live-status');

        // Immediate success.
        await paste.click();
        await settleClip(page, 0, 'resolve', 'pasted key one\r\n');
        await page.waitForFunction(() => document.querySelector('#recovery-key').value === 'pasted key one');
        assert.equal(await live.textContent(), 'Recovery key pasted.');

        // Denial and an empty clipboard fall back to manual entry.
        await paste.click();
        await settleClip(page, 1, 'reject');
        await status(page, '#key-help', 'Clipboard access is unavailable');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'recovery-key');
        await paste.click();
        await settleClip(page, 2, 'resolve', '');
        await status(page, '#key-help', 'The clipboard is empty');
        assert.equal(await key.inputValue(), 'pasted key one', 'Failures leave the field alone');

        // The reported bug: a slow request resolves after the user has typed the key.
        await key.fill('');
        await paste.click();
        await status(page, '#key-help', 'Clipboard access is unavailable');
        await key.pressSequentially('typed by hand 123');
        await settleClip(page, 3, 'resolve', 'stale clipboard value');
        await page.waitForTimeout(100);
        assert.equal(await key.inputValue(), 'typed by hand 123', 'Typed key survives a late clipboard result');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'recovery-key');
        assert.notEqual(await live.textContent(), 'Recovery key pasted.');
        assert.doesNotMatch(await help.textContent(), /Clipboard|clipboard/);
        // A late failure is discarded too.
        await paste.click();
        await key.press('End');
        await key.pressSequentially('!');
        await settleClip(page, 4, 'reject');
        await page.waitForTimeout(100);
        assert.equal(await key.inputValue(), 'typed by hand 123!');
        assert.doesNotMatch(await help.textContent(), /Clipboard|clipboard/);

        // Two requests completing out of order: only the newer one applies.
        await paste.click();
        await paste.click();
        await settleClip(page, 6, 'resolve', 'newer request');
        await settleClip(page, 5, 'resolve', 'older request');
        await page.waitForTimeout(100);
        assert.equal(await key.inputValue(), 'newer request');
        await paste.click();
        await paste.click();
        await settleClip(page, 7, 'resolve', 'older first');
        await page.waitForTimeout(100);
        assert.equal(await key.inputValue(), 'newer request', 'An older request finishing first is ignored');
        await settleClip(page, 8, 'resolve', 'newest wins');
        await page.waitForFunction(() => document.querySelector('#recovery-key').value === 'newest wins');

        // Leaving Decode invalidates a pending request.
        await paste.click();
        await page.getByRole('tab', { name: 'Encode' }).click();
        await settleClip(page, 9, 'resolve', 'arrived after leaving');
        await page.getByRole('tab', { name: 'Decode' }).click();
        assert.equal(await key.inputValue(), 'newest wins');

        // Starting Decode invalidates a pending request.
        await upload(page, filePayload('legacy-v1-short-key.png', await fixture('legacy-v1-short-key.png')));
        await status(page, '#file-name', 'legacy-v1-short-key.png');
        await key.fill('short-k3y');
        await paste.click();
        await page.getByRole('button', { name: 'Decode message' }).click();
        await settleClip(page, 10, 'resolve', 'arrived after starting');
        await status(page, '#decode-result', 'Message recovered');
        assert.equal(await key.inputValue(), 'short-k3y');
        assert.equal(await page.getByRole('textbox', { name: 'Message recovered' }).inputValue(), 'short legacy key');
      } finally {
        await browser.close();
      }
    });

    await test(`${name}: How it works page by link, direct URL, and reload`, async () => {
      const browser = await engine.launch();
      const context = await browser.newContext();
      const failures = [];
      trackRequests(context, failures);
      try {
        const page = await openPage(context);
        await page.getByRole('link', { name: 'How it works' }).click();
        await page.waitForURL(`${origin}/how-it-works`);
        assert.equal(await page.getByRole('heading', { level: 1 }).textContent(), 'How PixelCipher works');
        assert.equal(await page.getByRole('link', { name: 'How it works' }).getAttribute('aria-current'), 'page');
        await page.reload();
        assert.equal(await page.getByRole('heading', { level: 1 }).textContent(), 'How PixelCipher works');
        const direct = await context.newPage();
        const response = await direct.goto(`${origin}/how-it-works`);
        assert.equal(response.status(), 200);
        assert.ok(await direct.getByText('180').first().isVisible(), 'LSB example is shown');
        if (name === 'chromium') await accessibility(direct, 'How it works accessibility');
        await direct.getByRole('link', { name: 'Workspace', exact: true }).click();
        await direct.waitForURL(`${origin}/`);
        await direct.waitForFunction(() => document.querySelector('#capacity-value').textContent.endsWith('kB'));
        assert.deepEqual(failures, []);
      } finally {
        await browser.close();
      }
    });

    await test(`${name}: auto-clear after decode, clean decode after a new encode, regenerated key`, async () => {
      const browser = await engine.launch();
      const context = await browser.newContext({ acceptDownloads: true });
      try {
        const page = await context.newPage();
        await page.clock.install();
        await page.goto(origin);
        await page.waitForFunction(() => document.querySelector('#capacity-value').textContent.endsWith('kB'));

        // Generate key twice: the masked field animates to show the key changed.
        await page.getByRole('button', { name: 'Generate key' }).click();
        const first = await page.getByLabel('Recovery key', { exact: true }).inputValue();
        await page.getByRole('button', { name: 'Generate key' }).click();
        const second = await page.getByLabel('Recovery key', { exact: true }).inputValue();
        assert.notEqual(first, second);
        assert.match(await page.locator('#live-status').textContent(), /replaced the previous one/);
        assert.equal(await page.locator('.key-field.regenerated').count(), 1, 'Key field animates on regenerate');
        assert.equal(await page.getByLabel('Recovery key', { exact: true }).getAttribute('type'), 'password');

        // Encode, decode, then encode again: the second encode leaves nothing from the first decode.
        await page.getByLabel('Secret message').fill('first secret');
        await page.getByRole('button', { name: 'Encode message' }).click();
        await status(page, '#encode-result', 'Message encoded');
        await page.getByRole('button', { name: 'Open in Decode' }).click();
        await status(page, '#file-name', 'pixelcipher.png');
        await page.getByLabel('Recovery key', { exact: true }).fill(second);
        await page.setViewportSize({ width: 375, height: 667 });
        await page.getByRole('button', { name: 'Decode message' }).click();
        await status(page, '#decode-result', 'Message recovered');
        await resultInView(page, '375×667');
        await page.setViewportSize({ width: 1280, height: 720 });
        const stages = await page.locator('#decode-stages').evaluate((list) => list.getBoundingClientRect().width);
        assert.ok(stages <= 1, 'Decode progress is never drawn over the image');
        await page.getByRole('tab', { name: 'Encode' }).click();
        await page.getByRole('button', { name: 'Write a new message' }).click();
        await page.getByLabel('Secret message').fill('second secret');
        await page.getByRole('button', { name: 'Encode message' }).click();
        await status(page, '#encode-result', 'Message encoded');
        await page.getByRole('tab', { name: 'Decode' }).click();
        assert.ok(await page.locator('#decode-result').isHidden(), 'No earlier result in Decode');
        assert.equal(await page.locator('#decoded-message').inputValue(), '');
        assert.equal(await page.getByLabel('Recovery key', { exact: true }).inputValue(), '');
        assert.ok(await page.locator('#empty-preview').isVisible(), 'No earlier image in Decode');

        // Decode, see the countdown, extend it, then let it run out: the page reloads empty.
        await page.getByRole('tab', { name: 'Encode' }).click();
        const pending = page.waitForEvent('download');
        await page.getByRole('link', { name: 'Download PNG' }).click();
        await (await pending).path();
        await page.getByRole('button', { name: 'Open in Decode' }).click();
        await status(page, '#file-name', 'pixelcipher.png');
        await page.getByLabel('Recovery key', { exact: true }).fill(second);
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.getByRole('button', { name: 'Decode message' }).click();
        await status(page, '#decode-result', 'Message recovered');
        await resultInView(page, '1024×768');
        assert.match(await page.locator('#clear-note').textContent(), /This page reloads in 15 s .* Nothing is saved\./);
        assert.equal(await page.getByRole('textbox', { name: 'Message recovered' }).inputValue(), 'second secret');
        assert.equal(await page.locator('#clear-count').textContent(), '15');
        await page.getByRole('button', { name: 'Keep 15 s longer' }).click();
        assert.ok(Number(await page.locator('#clear-count').textContent()) > 15, 'Countdown can be extended');
        const reloaded = page.waitForEvent('load');
        await page.clock.fastForward(31_000);
        await reloaded;
        await page.waitForFunction(() => document.querySelector('#tab-decode').getAttribute('aria-selected') === 'true');
        assert.equal(new URL(page.url()).hash, '', 'Reload leaves no marker in the address');
        assert.ok(await page.locator('#decode-result').isHidden());
        assert.ok(await page.locator('#empty-preview').isVisible(), 'Image is gone after the clear');
        assert.equal(await page.getByLabel('Recovery key', { exact: true }).inputValue(), '', 'Key is gone after the clear');
        assert.equal(await page.locator('#decoded-message').inputValue(), '', 'Message is gone after the clear');
      } finally {
        await browser.close();
      }
    });

    await test(`${name}: reduced motion skips every animation`, async () => {
      const browser = await engine.launch();
      const context = await browser.newContext({ reducedMotion: 'reduce' });
      await context.addInitScript(watchEffects);
      try {
        const page = await openPage(context);
        assert.deepEqual(await page.evaluate(() => [document.body.getAnimations().length, getComputedStyle(document.body).filter]), [0, 'none'],
          'No pixelated opening with reduced motion');
        await page.getByLabel('Secret message').fill('hello');
        await page.getByLabel('Recovery key', { exact: true }).fill(customKey);
        await page.getByRole('button', { name: 'Encode message' }).click();
        await status(page, '#encode-result', 'Message encoded');
        await page.getByRole('button', { name: 'Open in Decode' }).click();
        await status(page, '#file-name', 'pixelcipher.png');
        await page.getByLabel('Recovery key', { exact: true }).fill(customKey);
        await page.getByRole('button', { name: 'Decode message' }).click();
        await status(page, '#decode-result', 'Message recovered');
        assert.equal(await page.getByRole('textbox', { name: 'Message recovered' }).inputValue(), 'hello');
        const fx = await page.evaluate(() => window.__fx);
        assert.deepEqual(fx.layers, [], 'No animation layers with reduced motion');
        assert.deepEqual(fx.stages, ['read', 'derive', 'decrypt'], `Stages still report progress: ${fx.stages}`);
      } finally {
        await browser.close();
      }
    });
  }
  console.log('Playback', JSON.stringify(playback));
} finally {
  server.kill();
  await stopped;
  await rm(scratch, { recursive: true, force: true });
}
