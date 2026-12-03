# Security and verification

## Review scope

The review covers the browser application, its local server, static Vercel configuration, development dependencies, and release archive. Images, messages, and recovery keys are held in browser memory. The app uses same-origin requests for static assets and has no analytics or network processing endpoint. Copying a key or message intentionally places it on the device clipboard.

## Findings addressed

| Finding | Change |
| --- | --- |
| An earlier draft checked JPEG and WebP dimensions only after browser decoding. A small compressed file could declare an oversized image. | Added file-size caps and dimension preflight for all accepted formats. Rechecked the decoded dimensions before allocating the full canvas. |
| A caller could choose a very short recovery key. | Require at least 16 characters for manual entry. Generated recovery keys use 192 bits from the browser’s secure random generator. |
| The preview could show later frames or behave differently when a file’s declared MIME type disagreed with its signature. | Use detected image types for decoding and render a static preview from the same raster used for embedding. |
| Repeated copy clicks could leave stale button feedback, and handing off to Decode could briefly show an old result. | Reset the copy timer on each click and clear prior results when handing off a PNG. |
| WebKit did not return keyboard focus to the help button when the dialog had been opened with a pointer. | Focus the help button before opening the dialog so the browser can restore the correct focus target. |
| Browser offline emulation blocked reads of local Blob objects in WebKit. | Block HTTP and HTTPS in the browser suite and separately assert that processing triggers zero network requests. Local image reads remain available during the check. |
| Returning to the built-in sample after selecting another image could trigger an unnecessary HTTP request. | Keep the downloaded sample in page memory and verify that switching back works with HTTP blocked. |
| Hosted headers could drift from the local server used for verification. | Read the Vercel response-header configuration in the local server and check the actual headers in the browser suite. |

## Operating boundaries

- The least significant bit format is detectable. A person who finds the payload can make offline key guesses. Use a generated key or a high-entropy phrase and share it separately.
- Rescaling, lossy re-encoding, or other changes to the payload-bearing pixels can make recovery impossible. Pixel changes outside the embedded payload are outside the authenticated data.
- The hosting origin, browser, operating system, and installed extensions are part of the trust boundary. The app cannot recover a lost key, protect the device clipboard, or defend against a compromised browser or host.
- Tests run against the shipped static files on localhost. Account-level Vercel settings and the final deployed URL are outside that test scope.

## Verification results

- Six core tests passed, covering bit placement, Unicode, exact capacity, transparent pixels, malformed input, and wrong or corrupted payloads.
- The full browser suite passed in Chromium 149, Firefox 151, and WebKit 26.5. It covered live input validation, encoding, actual download, recovery in a fresh session, cross-browser PNG recovery, keyboard navigation, clipboard handling, and blocked HTTP and HTTPS during processing.
- Tested layout widths ranged from 320 to 1,440 pixels. Automated axe checks reported zero violations in the tested Encode and Decode states.
- The HTTP checks confirmed the configured headers and that requests for project files outside the public directory were rejected.
- The npm advisory audit reported zero known vulnerabilities for the pinned development package tree.
