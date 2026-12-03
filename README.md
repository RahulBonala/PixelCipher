# PixelCipher

Hide text in images. Unlock with a key.

PixelCipher converts a cover image into a downloadable PNG that carries an encrypted UTF-8 message. To recover the message, open that PNG in Decode and enter the original recovery key. Image processing and cryptography run in the browser.

## Run locally

Use Node.js 22 or newer. Run `npm start` and visit [localhost:4173](http://localhost:4173). Localhost and HTTPS provide the secure context required by Web Crypto.

1. Choose **Encode**. Use the sample or add a PNG, JPEG, or WebP.
2. Enter a message. Generate a recovery key or enter your own phrase with at least 16 characters. Save the exact key separately.
3. Select **Encode message** and download the PNG. Preserve the file’s pixels when transferring it.
4. In **Decode**, open the downloaded PNG, enter the same recovery key, and select **Decode message**.

The encode form accepts cover files up to 16 MB. The decode form accepts PNGs up to 52 MB so it can also read larger lossless exports. Both modes limit images to 4,096 pixels per side and 12 megapixels. Animated covers use their first frame. Opaque pixels determine capacity. Export re-renders the image as PNG, so source metadata and animation are stripped.

## Deploy on Vercel

Extract the project and commit its files. If the project is in a subfolder of your repository, set Vercel’s **Root Directory** to that subfolder. The included `vercel.json` selects the Other framework preset, serves `public/` directly, and applies the response headers. No environment variables, server functions, install step, or build output generation are required. [Vercel build configuration](https://vercel.com/docs/builds/configure-a-build)

## Folder structure

```text
PixelCipher/
├── public/
│   ├── assets/                  Sample image, favicon, and licensed fonts
│   ├── app.js                   UI, input state, file handling, and clipboard
│   ├── images.js                Format checks, canvas, and PNG export
│   ├── index.html               Encode, Decode, preview, and help panels
│   ├── steganography.js         UTF-8, key derivation, encryption, and bit packing
│   └── styles.css               Responsive layout and visual styles
├── scripts/
│   └── browser-check.js         Browser and accessibility regression suite
├── test/
│   └── steganography.test.js    Core logic and input validation tests
├── package.json                 Local and test commands
├── package-lock.json            Pinned test tools
├── server.js                    Local file server with deployment header parity
├── vercel.json                  Static deployment and security headers
├── README.md
├── CLAUDE-CODE-PROMPT.md       Independent release-review prompt
└── SECURITY-REVIEW.md
```

## Architecture and image format

1. **Prepare the cover.** Check the file signature and declared dimensions before calling the browser image decoder. Rasterize the first frame into an sRGB canvas and count the fully opaque pixels.
2. **Encrypt the text.** Encode the message as UTF-8. Derive a 256-bit key with PBKDF2-HMAC-SHA-256, a fresh 16-byte salt, and 600,000 iterations. Encrypt with AES-256-GCM, a fresh 12-byte IV, and a 16-byte authentication tag. Authenticate the header as additional data.
3. **Embed and export.** Walk the red, green, and blue channels of opaque pixels left to right, top to bottom. Write each payload byte most-significant bit first, using one least significant bit per channel. Write a lossless PNG.
4. **Recover.** Read the header first, reject invalid versions or lengths, derive the key from the supplied recovery key and stored salt, and authenticate the encrypted payload before presenting the message.

| Offset | Bytes | Field |
| ---: | ---: | --- |
| 0 | 4 | Format marker `PXCP` |
| 4 | 1 | Format version `1` |
| 5 | 4 | Ciphertext and authentication-tag length, unsigned big-endian |
| 9 | 16 | PBKDF2 salt |
| 25 | 12 | AES-GCM IV |
| 37 | Variable | AES-GCM ciphertext and 16-byte authentication tag |

Capacity in plaintext bytes is `max(0, floor(opaque pixels × 3 / 8) − 53)`. The recovery key is supplied independently. The image contains the random salt and IV needed for decryption.

## Reproduce the checks

Run `npm test` for the core tests. To run the full browser and accessibility suite, install the development tools and browser binaries once.

```sh
npm ci
npx playwright install chromium firefox webkit
npm run test:browser
npm audit
```

Run the browser suite with `PIXELCIPHER_SCREENSHOTS` set to an existing directory to save the desktop and mobile previews. The tests use temporary files and a local server. See [the security review](./SECURITY-REVIEW.md) for findings and boundaries.

## Independent release review

Open the project in Claude Code and paste the [release review prompt](./CLAUDE-CODE-PROMPT.md) to reproduce the checks and review a Vercel Preview before promoting it.

## Sample image provenance

The built-in ImageGen tool created the bundled [Atlantic lighthouse photograph](./public/assets/atlantic-light.jpg). The final generation prompt was:

> Photorealistic natural editorial photograph for the sample image in a polished dark-green image processing utility. Landscape 3:2. A small off-white lighthouse with a subtly glowing amber lantern sits right of center on a rugged dark slate headland, surrounded by deep teal-blue North Atlantic water. Seen from a slightly elevated viewpoint across the water, the rocky headland enters from the right and recedes toward the lighthouse around 65% of the frame, with layered fog and a soft gray-green dusk sky. Waves and pale sea foam texture across the foreground, strong atmospheric depth, very restrained lighting, cinematic composition, visible coastal textures and fog, muted cool colors balanced by the tiny warm beacon. Entire frame is the actual photograph. No text, graphics, overlays, watermark or border.

The Inter and JetBrains Mono font licenses are in `public/assets/`.
