# Security and verification

## Review scope

The review covers the browser application, its local server, static Vercel configuration, development dependencies, and release archive. Images, messages, and recovery keys are held in browser memory. The app uses same-origin requests for static assets and has no analytics or network processing endpoint. Copying a key or message intentionally places it on the device clipboard. **Paste key** reads the clipboard only when it is selected.

## Findings addressed

| Finding | Change |
| --- | --- |
| An earlier draft checked JPEG and WebP dimensions only after browser decoding. A small compressed file could declare an oversized image. | Added file-size caps and dimension preflight for all accepted formats. Rechecked the decoded dimensions before allocating the full canvas. |
| A caller could choose a very short recovery key. | Require at least 16 characters for manual entry. Generated recovery keys use 192 bits from the browser’s secure random generator. |
| The preview could show later frames or behave differently when a file’s declared MIME type disagreed with its signature. | Use detected image types for decoding and render a static preview from the same raster used for embedding. |
| Repeated copy clicks could leave stale button feedback, and handing off to Decode could briefly show an old result. | Reset the copy timer on each click and clear prior results when handing off a PNG. |
| WebKit did not return keyboard focus to the help button when the dialog had been opened with a pointer. | Fixed at the time. The help dialog has since been replaced by the How it works page. |
| Browser offline emulation blocked reads of local Blob objects in WebKit. | Block HTTP and HTTPS in the browser suite and separately assert that processing triggers zero network requests. Local image reads remain available during the check. |
| Returning to the built-in sample after selecting another image could trigger an unnecessary HTTP request. | Keep the downloaded sample in page memory and verify that switching back works with HTTP blocked. |
| Hosted headers could drift from the local server used for verification. | Read the Vercel response-header configuration in the local server and check the actual headers in the browser suite. |
| Decode required a 16-character key, so version 1 PNGs made by an earlier draft with a shorter key could not be opened. The minimum only matters when choosing a key. | Decode accepts any key of 1–512 characters; encode still requires 16. Added a unit test that builds a payload from the documented layout and browser checks against a short-key PNG and a real pre-pixelation export. |
| Encode and decode animations could leak the plaintext or key if drawn from them, or keep running after the user moved on. | Overlays use only cover colours and random positions. Recovered text first appears in the result field. Layers are cancelled on mode or image changes, skipped for reduced motion, and never shown after a failed decode. |
| Reading the clipboard can surface unrelated data. | Read it only when **Paste key** is selected, keep the pasted key masked, strip line breaks as a manual paste does, and fall back to manual entry when access is denied or a prompt is pending. |
| A slow clipboard read could resolve after the user had typed the key and overwrite it, announcing “Recovery key pasted.” Reproduced on the previous release. | Each Paste key click gets an identity. Typing, a newer paste, leaving Decode, or starting to decode retires older requests, and stale successes or failures change nothing. Browser tests cover the late resolution, immediate success, denial, an empty clipboard, and out-of-order completion. |
| Fonts that loaded only when first needed, such as the monospace face for a visible key, made an HTTP request after startup. | Preload every font with the page so encoding and decoding make no requests. |
| The recovery key could appear in plain text: Generate key showed it, an eye button toggled it, and a blocked copy selected it on screen. | The key field is always masked and has no reveal control, in Encode and Decode. Copy is the only way to take the key out of the page; when the clipboard is blocked, the page says so and shows nothing. Password managers are told to ignore the field. Browser tests check the field type, the absence of any reveal control, and that the key text appears nowhere on screen. |
| The typed message stayed readable in its field after encoding. | After encoding, the message is erased from the page. A masked view keeps only its size, with Write a new message to start again. Browser tests check that the field is empty and hidden. |
| The browser console showed a Content Security Policy error for `vercel.live/_next-live/feedback/feedback.js`. That is the Vercel Toolbar, which Vercel injects into deployments; it is not part of PixelCipher. | The CSP blocked it, as intended. Rather than allow a third-party script on a page that handles secrets, the Vercel Toolbar is turned off for the project in Preview and Production, so the script is no longer injected. |
| A recovered message, its key, and the PNG stayed on screen until the person left. Starting a new encode left the previous decode's image, key, and message in Decode. | After a successful decode, a 15-second countdown (extendable, as WCAG 2.2.1 requires) ends in a reload into an empty Decode, which also drops them from memory. If an encoded PNG has not been downloaded, Decode is wiped in place instead so that PNG is not lost. A new encode wipes Decode. A browser test fast-forwards the clock and checks that the image, key, and message are gone. |
| A reader could wonder whether the key or message travels over the network. | Nothing is sent: after the page loads there are no requests at all. Browser tests record the URL, headers, and body of every request in an encode session and a fresh decode session and fail if any contains the key or the message. |

## Operating boundaries

- The least significant bit format is detectable. A person who finds the payload can make offline key guesses. Use a generated key or a high-entropy phrase and share it separately.
- Masking protects against people looking at the screen. Anyone who controls the unlocked browser running the page, through developer tools or an extension, can read what the page holds. The message is erased after encoding; the key stays in a masked field and in memory so Copy key works.
- Rescaling, lossy re-encoding, or other changes to the payload-bearing pixels can make recovery impossible. Pixel changes outside the embedded payload are outside the authenticated data.
- The hosting origin, browser, operating system, and installed extensions are part of the trust boundary. The app cannot recover a lost key, protect the device clipboard, or defend against a compromised browser or host.
- Firefox opens some truncated PNGs that Chromium and WebKit reject. The missing rows are treated as transparent, so decode still fails closed.
- Browser settings that block reading canvas pixels, such as Firefox’s strictest fingerprinting protection, leave the image with zero capacity. Firefox’s canvas randomization was tested and still recovered the message.
- Browsers may offer to save the masked recovery key field in a password manager. Saving it is the user’s choice.
- Local tests run against the shipped static files on localhost. Account-level Vercel settings are outside the test scope; the deployed checks below cover one live URL at one revision.

## Verification results

- Ten core tests passed. They cover bit placement, Unicode, exact capacity, transparent pixels, malformed input, wrong or corrupted payloads, a payload built from the documented version 1 layout with a short legacy key, the decode stage order, alpha-preserving pixelation, and the latest-request gate.
- All 16 browser tests passed in Chromium 149, Firefox 151, and WebKit 26.5. In each engine they covered:
  - encoding `hello` with an actual download of a pixelated 1,536 × 1,024 PNG, then a wrong key and the correct key in a fresh session;
  - Paste key with and without clipboard access, plus every stale-request race;
  - both legacy fixtures, cross-browser PNG recovery, and multiline Unicode;
  - a cancelled animation and reduced motion;
  - keyboard order and the How it works page by link, direct URL, and reload;
  - layouts at 1,440 × 900 and 390 × 844 with the action and result visible without scrolling;
  - zero HTTP or HTTPS requests during processing.
- Tested layout widths ranged from 320 to 1,440 pixels. Automated axe checks reported zero violations in the tested Encode, Decode, and How it works states.
- The HTTP checks confirmed the configured headers on the workspace and How it works pages, the clean-URL redirect, and that requests for project files outside the public directory were rejected. `vercel.json` validated against Vercel’s published schema.
- The npm advisory audit reported zero known vulnerabilities for the pinned development package tree.

## Deployed verification

On 2026-12-03, `https://pixelcipher-sigma.vercel.app/` was checked at commit `5a70d0f`. The Vercel account used for testing could not see the deployment, so whether that URL is a Preview or the production domain was not confirmed.

- HTTP redirected to HTTPS, and HSTS was served. Every app file carried the configured Content-Security-Policy, Referrer-Policy, X-Content-Type-Options, and Permissions-Policy headers.
- The served HTML, scripts, stylesheet, fonts, and images were byte-for-byte identical to the commit. Project files outside `public/` returned 404, and POST returned 405.
- All 23 browser checks passed in Chromium 149, Firefox 151, and WebKit 26.5. They encoded `hello` with HTTP and HTTPS blocked after load, downloaded a 1,536 × 1,024 pixelated PNG, rejected a wrong key in a fresh session, recovered `hello` exactly, decoded both legacy fixtures, and recovered PNGs across all browser pairs.
- 102 requests across every session were same-origin GETs for 11 static files. None carried a key or message. Storage, cookies, IndexedDB, and CacheStorage were empty, no CSP violations occurred, and axe reported zero WCAG A/AA violations in Chromium.
- Not verified: real Safari or Brave private windows, which may perturb canvas readback.
