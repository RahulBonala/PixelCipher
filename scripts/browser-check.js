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
  '/', '/app.js', '/steganography.js', '/images.js', '/styles.css', '/assets/mark.png',
  '/assets/atlantic-light.jpg', '/assets/inter.woff2', '/assets/jetbrains-mono.woff2',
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
  await page.waitForFunction(() => document.querySelector('#capacity-value').textContent.endsWith('kB'));
  await page.evaluate(() => document.fonts.ready);
  return page;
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
    const hero = document.querySelector('#page-heading');
    const headline = document.createRange();
    headline.selectNodeContents(hero);
    const mark = document.querySelector('.brand-mark').getBoundingClientRect();
    const wordmark = document.querySelector('.wordmark').getBoundingClientRect();
    return {
      documentWidth: document.documentElement.scrollWidth,
      headlineRight: headline.getBoundingClientRect().right,
      heroRight: document.querySelector('.hero').getBoundingClientRect().right,
      sameBrandRow: mark.bottom <= wordmark.bottom + 1 && mark.top >= wordmark.top - 1,
    };
  });
  assert.ok(layout.documentWidth <= width, `No horizontal overflow at ${width}px`);
  assert.ok(layout.headlineRight <= layout.heroRight + 1, `The one-line headline fits at ${width}px`);
  assert.ok(layout.sameBrandRow, `The mark and name share the header row at ${width}px`);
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
let webp;
try {
  await test('Static deployment config, headers, and public-file boundary', async () => {
    assert.equal(config.framework, null);
    assert.equal(config.outputDirectory, 'public');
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

        const guideButton = page.getByRole('button', { name: 'How it works' });
        await guideButton.click();
        assert.ok(await page.getByRole('dialog').isVisible());
        await page.keyboard.press('Escape');
        assert.ok(await guideButton.evaluate((node) => node === document.activeElement));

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
        await page.getByRole('button', { name: 'Hide key' }).click();
        assert.equal(await key.getAttribute('type'), 'password');
        await page.getByRole('button', { name: 'Show key' }).click();
        assert.equal(await key.getAttribute('type'), 'text');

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
          await page.locator('#copy-key').click();
          await page.waitForFunction(() => document.querySelector('#copy-key').textContent === 'Copied' ||
            (document.activeElement.id === 'recovery-key' && document.activeElement.selectionEnd === 32));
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
          assert.equal(await fresh.getByLabel('Recovered message').inputValue(), originalMessage);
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
          assert.equal(await fresh.getByLabel('Recovered message').inputValue(), originalMessage);
        } finally {
          await freshContext.close();
        }
        assert.deepEqual(failures, []);
        console.log(`${name} ${browser.version()}`);
      } finally {
        await browser.close();
      }
    });
  }
} finally {
  server.kill();
  await stopped;
  await rm(scratch, { recursive: true, force: true });
}
