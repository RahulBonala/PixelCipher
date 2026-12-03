# Claude Code prompt for PixelCipher

Open Claude Code in the extracted `PixelCipher/` repository and paste the prompt below.

```text
Act as an independent release reviewer for PixelCipher. Work in the repository I opened. Review the app as a first-time user and as a maintainer preparing a Vercel release. Run the product, make targeted fixes where the evidence calls for them, and rerun the full system after the last change.

Product requirements
- PixelCipher is a static browser app that hides encrypted UTF-8 text in an image using least significant bit encoding. Decode must recover the exact message from the exported PNG with a separate recovery key in a fresh browser session.
- Keep images, plaintext, and recovery keys in the browser during image processing. The user can explicitly download the PNG and copy text or a key. The site should serve its own static assets without telemetry or third-party runtime requests.
- Preserve the polished dark interface, clear mint and error colors, legible type, and responsive layouts. Keep the brand name next to its mark. Keep the concept on one line at normal zoom across supported mobile and desktop widths. Check that zoom and keyboard access remain usable.
- Preserve compatibility with existing version 1 PXCP PNGs. Use Web Crypto and keep the format and security boundaries in README.md and SECURITY-REVIEW.md accurate.

Review and validation
1. Read README.md, SECURITY-REVIEW.md, vercel.json, package.json, the browser source, and the tests. Review any working-tree changes before editing. Deliver a concise plan covering the UI, file path, cryptography, privacy, and hosting.
2. Reproduce the baseline with npm ci, npm test, npm run test:browser, and npm audit. If the Playwright engines are missing, install the pinned package's Chromium, Firefox, and WebKit binaries. Inspect the running interface on a phone-sized viewport and on desktop.
3. Follow the complete Encode and Decode paths. Use only test images, messages, and keys. Download the PNG and recover it in a fresh browser context. Verify cross-browser recovery. Exercise uploads and drag-and-drop, the sample image, generated and manually entered keys, clipboard actions, keyboard focus, and visible feedback. Check wrong and missing keys, an untouched PNG, malformed and oversized images, changed payload bits, transparency, exact byte capacity, Unicode, and whitespace.
4. Trace every place where file bytes, message text, or keys can flow. Verify that after startup the Encode and Decode paths work with HTTP and HTTPS blocked. Inspect requests, client-side storage, and error output for test secret values. Confirm that message text is rendered as plain text, payload lengths are bounded, authenticated decryption rejects damaged data, and image formats and dimensions are checked before large pixel allocations.
5. Check vercel.json against Vercel's current configuration docs or published schema. Confirm the project root is the directory containing vercel.json, the output is public/, assets are self-hosted, and the security headers are served. Keep review and testing local unless I supply a Vercel Preview URL or authorize a preview deployment. With authorized Preview access, verify HTTPS, the real response headers and assets, a download and fresh-session decode, and the absence of secret-bearing requests. Report any Preview check you cannot run. Ask before committing, pushing, changing account settings, or deploying.
6. Record reproducible findings with severity and file references. Fix confirmed issues within scope and add a focused regression check when existing coverage would miss the issue. Repeat the entire unit, browser, privacy, and deployment-config check after the final fix. Keep dependencies and architecture changes limited to what the fix requires. Review the final diff and update the security review if behavior or risk changed.

Deliver a release recommendation of Ready for Preview, Ready for Production, or Blocked. List the exact commands and results, the issues found and how you resolved them, and any remaining risks or unverified checks. Base the recommendation on observed results. Use Ready for Production only after the deployed Preview smoke test passes.
```
