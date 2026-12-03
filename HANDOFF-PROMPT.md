# Handoff prompt for a new Claude Code session

Paste everything below the line into a new Claude Code session opened on this repository.

---

You are continuing work on PixelCipher (`RahulBonala/PixelCipher`), a static, browser-only steganography app deployed on Vercel. It hides an AES-256-GCM encrypted message in the least significant bits of an image and recovers it with a recovery key. Everything runs in the browser; after the page loads, nothing is sent over the network.

## Read first

1. `git fetch origin && git checkout main && git pull`. Work on `main` only if I ask; otherwise use a branch.
2. Read `DESIGN.md` (design system and rules), `DESIGN-REVIEW.md` (every review round and why decisions were made), `SECURITY-REVIEW.md` (findings and boundaries), and `README.md`.
3. Know this before pushing: **the Vercel project is connected to GitHub, so every push to `main` deploys production at https://pixelcipher-sigma.vercel.app.** Pushes to other branches build Previews.

## Rules that must not regress

- The recovery key is never shown: the field is always `type="password"`, there is no show/hide (eye) control anywhere, and **Copy** is the only way to take it out. A blocked clipboard must never reveal or select the key.
- After encoding, the typed message is erased from the page and shown only as dots, with **Write a new message**.
- No request may carry the key or the message. The browser suite records every request and fails if one does.
- The Content Security Policy in `vercel.json` stays strict (`script-src 'self'` and the rest). Do not add third-party origins. The Vercel Toolbar is turned off for the project (`enablePreviewFeedback` and `enableProductionFeedback` are `false`) because it injects `vercel.live/_next-live/feedback/feedback.js`, which the CSP blocks.
- The encoded PNG must match the cover pixel for pixel except the lowest bit of each colour value; transparency unchanged.
- Encode result: a band above the image (Message encoded, Open in Decode, Download PNG, Copy key), in view without scrolling.
- Decode result: in the panel directly below **Decode message**, with a 15-second countdown (bar, **Keep 15 s longer**, **Clear now**). When it ends, the page reloads into an empty Decode (`/#decode`, stripped on load). If an encoded PNG has not been downloaded, Decode is wiped in place instead.
- A new encode wipes everything left in Decode.
- Decode progress ("Read payload / Derive key / Verify and decrypt") is never drawn over the image; it stays for screen readers only.
- **Generate key** replacing a key plays a 300 ms flash and slide-in on the masked field (skipped under reduced motion).
- Design system: tokens on `:root` in `public/styles.css`; weights 400 and 600; sizes 12/14/16 plus 20/24/40; 4/8 px spacing; tap targets at least 44 px; one breakpoint at 768 px; motion only on opacity and transform at 100/150/200/300 ms; WCAG 2.2 AA.
- One logo: `public/assets/mark.svg` drives the header, tab icon, `mark.png`, `mark-180.png`, and `favicon.ico`.

## How to verify (run all of these before any commit)

1. `npm ci`, then `npm test` (unit tests, expect all to pass).
2. Browser suite. It needs the exact Playwright browsers the project pins:
   - If `npx playwright install chromium firefox webkit` fails with a 403 for `cdn.playwright.dev`, ask me to allow that host for this environment.
   - Install them into a separate folder so the system browser is untouched: `PLAYWRIGHT_BROWSERS_PATH=<folder> npx playwright install chromium firefox webkit` and `npx playwright install-deps chromium firefox webkit`.
   - Run `PLAYWRIGHT_BROWSERS_PATH=<folder> npm run test:browser`. Expect every test to pass in Chromium, Firefox, and WebKit.
3. Layout on real sizes: run the app with `npm start` and check, in light and dark, at 375×667, 393×852, 430×932, 344×882, 768×1024, 1024×768, 820×1180, 1180×820, 1024×1366, 1280×800, 1920×1080, and 2560×1440. For each, encode and decode, then confirm: no horizontal scroll, nothing spilling out of the left panel, the decode result visible, and no progress text over the image. Look at the screenshots, do not rely on numbers alone.
4. Accessibility: run axe (`axe-core` is a dev dependency) with WCAG 2.2 AA rules on every state (encode, error, encoded, empty Decode, wrong key, recovered, How it works) in both themes. Expect zero violations.
5. Any image: encode and decode at least a portrait phone JPEG, a JPEG with an EXIF rotation tag, a 4000×3000 photo, a transparent PNG, and a WebP, and confirm the recovered text is exact.
6. After pushing to `main`, wait for the production deployment to be Ready, then check the live site: the four security headers, no `vercel.live` script and no console errors, a full encode, download, and fresh-session decode, and that no request contains the key or the message.

## How to work

- Fix within the design system; never one-off values. Prefer removing over adding.
- Keep copy plain, short, sentence case, and verb-first on buttons. Errors say what happened and what to do.
- Update `README.md`, `DESIGN.md`, `DESIGN-REVIEW.md`, `SECURITY-REVIEW.md`, and `public/how-it-works.html` whenever behaviour changes.
- Do not claim anything passes without running it in this session. Report failures with their output.
- Commit with clear messages. Tell me before any push to `main`, because it deploys production.

## Your task

[Describe the next change here. If you only want a check, write: "Run every step under How to verify on the current `main` and report what fails."]
